// Resolver functions for the Jira panel. The work item comes from Forge's own context, never from
// the browser, so a panel can only read or change the watch on the work item it is shown on.
// makeResolver is a named export: @forge/resolver is CommonJS, and its default export does not
// survive an ES-module import.

import { makeResolver } from '@forge/resolver';
import { getPanel, saveWatch } from './panel/data.js';
import { checkInvestigation } from './watch/check.js';
import { getSettings, ROLES, saveSettings, tasksOf } from './settings.js';
import { getBriefState, writeBrief } from './brief/publish.js';

const SETTINGS_MODULE = 'cluster-watch-settings';

const issueKeyOf = (req) => req.context.extension.issue.key;

// The settings page's address, from this module's own id: ari:cloud:ecosystem::extension/<app>/<env>/static/<module>.
const settingsPathOf = (req) => {
  const m = /extension\/([0-9a-f-]+)\/([0-9a-f-]+)\//.exec(req.context.localId || '');
  return m ? `/jira/settings/apps/${m[1]}/${m[2]}` : null;
};

export const handler = makeResolver({
  getPanel: async (req) => {
    const key = issueKeyOf(req);
    const [panel, tasks, settings, brief] = await Promise.all([getPanel(key), tasksOf(key).catch(() => []), getSettings(), getBriefState(key).catch(() => null)]);
    return { ...panel, tasks, brief, defaultN: settings.n, settingsPath: settingsPathOf(req) };
  },

  saveWatch: async (req) => saveWatch(issueKeyOf(req), req.payload || {}),
  writeBrief: async (req) => {
    try { return { ok: true, ...(await writeBrief(issueKeyOf(req), { end: (req.payload || {}).end })) }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
  },
  checkNow: async (req) => {
    try {
      return { ok: true, ...(await checkInvestigation(issueKeyOf(req))) };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  },
});

// The settings page is a Jira admin page, so only Jira admins can open it; the module check stops
// the settings being changed from anywhere else.
export const settingsHandler = makeResolver({
  getSettings: async () => ({ ...(await getSettings()), roleList: ROLES }),
  saveSettings: async (req) => {
    if (req.context.moduleKey !== SETTINGS_MODULE) return { ok: false, error: 'Settings can only be changed on the Cluster Watch settings page.' };
    return saveSettings(req.payload || {});
  },
});
