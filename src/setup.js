// Demo setup: creates an investigation work item as the app and saves its watch, so the panel
// shows real data the first time the work item is opened. Run once per demo site through the
// web trigger with ?action=seed&project=OI. Safe to run again: it reuses the work item it made.

import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { saveWatch } from './panel/data.js';

export const DEMO = {
  summary: 'Salmonella Bovismorbificans ST377, sprouted seeds, 2026',
  description: 'Multi-country outbreak linked to alfalfa sprouted seeds traded from Italy. EpiPulse event 2026-FWD-00040. Patient details stay in the case system; this work item tracks the NCBI cluster and the actions it raises.',
  pds: 'PDS000253857',
  indexRuns: ['SRR36996647', 'SRR37043188'],
  n: 2,
  // Public milestones, from the ECDC-EFSA rapid outbreak assessment of 25 June 2026.
  events: [
    { date: '2026-04-16', label: 'Ireland reports three cases to EpiPulse (event 2026-FWD-00040)' },
    { date: '2026-06-25', label: 'ECDC and EFSA publish their joint rapid outbreak assessment' },
  ],
};

const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

export async function seedInvestigation(projectKey) {
  const marker = `seed:${projectKey}:${DEMO.pds}`;
  let key = await kvs.get(marker);
  if (key) {
    const check = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=summary`);
    if (!check.ok) key = null;
  }
  if (!key) {
    const types = await api.asApp().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
    if (!types.ok) throw new Error(`createmeta HTTP ${types.status}`);
    const list = (await types.json()).issueTypes || [];
    const type = list.find((t) => t.name === 'Task') || list.find((t) => !t.subtask);
    const res = await api.asApp().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ fields: { project: { key: projectKey }, issuetype: { id: type.id }, summary: DEMO.summary, description: adf(DEMO.description) } }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`create HTTP ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
    key = body.key;
    await kvs.set(marker, key);
  }
  const watch = await saveWatch(key, { pds: DEMO.pds, indexRuns: DEMO.indexRuns, n: DEMO.n, events: DEMO.events });
  return { key, watch };
}
