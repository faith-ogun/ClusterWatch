// Resolver functions for the Jira panel. The work item comes from Forge's own context, never from
// the browser, so a panel can only read or change the watch on the work item it is shown on.
// makeResolver is a named export: @forge/resolver is CommonJS, and its default export does not
// survive an ES-module import.

import { makeResolver } from '@forge/resolver';
import { getPanel, organismGroups, saveWatch } from './panel/data.js';
import { checkInvestigation } from './watch/check.js';
import { getSettings, ROLES, saveSettings, tasksOf } from './settings.js';
import { getBriefState, writeBrief } from './brief/publish.js';
import { connectionId, graphStatus, memory, summary, syncAll, syncState, syncWatch } from './graph.js';
import { allWatches } from './panel/data.js';
import { demoBrief, demoCheck, demoClosed, demoInvestigation, demoLive, demoSpace, getDemoState } from './demo.js';

const SETTINGS_MODULE = 'cluster-watch-settings';

const issueKeyOf = (req) => req.context.extension.issue.key;
// A resolver call has 25 seconds; the graph sync that ends a call stops in time to answer.
const soon = () => Date.now() + 18000;

// The settings page's address, from this module's own id: ari:cloud:ecosystem::extension/<app>/<env>/static/<module>.
const settingsPathOf = (req) => {
  const m = /extension\/([0-9a-f-]+)\/([0-9a-f-]+)\//.exec(req.context.localId || '');
  return m ? `/jira/settings/apps/${m[1]}/${m[2]}` : null;
};

// The panel module's id in this environment, from the settings page's own id: Jira keys the
// "panel opened" property on a work item by it.
const panelKeyOf = (req) => {
  const m = /^(ari:cloud:ecosystem::extension\/[0-9a-f-]+\/[0-9a-f-]+\/static\/)/.exec(req.context.localId || '');
  return m ? `${m[1]}cluster-watch-panel` : null;
};

export const handler = makeResolver({
  getPanel: async (req) => {
    const key = issueKeyOf(req);
    const [panel, tasks, settings, brief] = await Promise.all([getPanel(key), tasksOf(key).catch(() => []), getSettings(), getBriefState(key).catch(() => null)]);
    return { ...panel, tasks, brief, defaultN: settings.n, settingsPath: settingsPathOf(req) };
  },

  // Asked for after the panel has drawn, so a slow graph never holds the panel up.
  graphStatus: async (req) => graphStatus(issueKeyOf(req)),
  // The organism groups NCBI publishes, for the watch form. Read from NCBI once a day.
  organismGroups: async () => organismGroups(),
  memory: async (req) => memory(issueKeyOf(req)),

  saveWatch: async (req) => {
    const deadline = soon();
    const saved = await saveWatch(issueKeyOf(req), req.payload || {});
    return saved.ok ? { ...saved, graph: await syncWatch(issueKeyOf(req), { deadline }) } : saved;
  },
  writeBrief: async (req) => {
    try { return { ok: true, ...(await writeBrief(issueKeyOf(req), { end: (req.payload || {}).end })) }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
  },
  checkNow: async (req) => {
    try {
      return { ok: true, ...(await checkInvestigation(issueKeyOf(req), { deadline: soon() })) };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  },
});

// The settings page is a Jira admin page, so only Jira admins can open it; the module check stops
// the settings being changed from anywhere else.
export const settingsHandler = makeResolver({
  getSettings: async () => ({ ...(await getSettings()), roleList: ROLES, demo: await getDemoState().catch(() => null), graph: await graphSummary() }),
  // Publishes whatever any watched cluster has not yet published, retrying refused objects.
  syncGraph: async (req) => {
    if (req.context.moduleKey !== SETTINGS_MODULE) return { ok: false, error: 'Sync from the Cluster Watch settings page.' };
    try { return { ok: true, ...(await syncAll({ deadline: soon(), retry: true })) }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
  },
  // The demo loader's steps, run one at a time by the page. Only the OI space is used here.
  demoStep: async (req) => {
    if (req.context.moduleKey !== SETTINGS_MODULE) return { ok: false, error: 'The demo can only be loaded from the Cluster Watch settings page.' };
    const steps = { space: demoSpace, investigation: demoInvestigation, check: demoCheck, brief: demoBrief, live: demoLive, closed: demoClosed };
    const step = steps[(req.payload || {}).step];
    if (!step) return { ok: false, error: 'Unknown step.' };
    try {
      return { ok: true, ...(await step({ accountId: req.context.accountId, panelKey: panelKeyOf(req), deadline: soon() })) };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  },
  saveSettings: async (req) => {
    if (req.context.moduleKey !== SETTINGS_MODULE) return { ok: false, error: 'Settings can only be changed on the Cluster Watch settings page.' };
    return saveSettings(req.payload || {});
  },
});

// Where each watched cluster stands in the graph, for the Settings page, without writing anything.
async function graphSummary() {
  if (!(await connectionId())) return { connected: false, clusters: [] };
  const pds = [...new Set((await allWatches()).map((w) => w.watch.pds))];
  const states = await Promise.all(pds.map(syncState));
  return { connected: true, clusters: pds.map((p, i) => (states[i] ? summary(states[i]) : { version: p, synced: false })) };
}
