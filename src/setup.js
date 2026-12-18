// The three demo investigations, created as the app so the panel shows real data the first time
// a work item is opened. Each one is a real 2025 or 2026 outbreak with its real NCBI cluster:
//   hero     the 60 days between the NCBI match and the first outbreak report;
//   live     a cluster that still gains isolates most weeks, so judges see live changes;
//   closed   an investigation that was closed and whose cluster grew again a year later.
// Every figure comes from [[NCBI demo data, verified 7 Dec 2026]]; index isolates are confirmed
// against the live cluster before a watch is saved, so a retired accession never becomes a watch.

import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { loadCluster, saveWatch } from './panel/data.js';

export const DEMOS = [
  {
    id: 'hero',
    summary: 'Salmonella Bovismorbificans ST377, sprouted seeds, 2026',
    description: 'Multi-country outbreak linked to alfalfa sprouted seeds traded from Italy. EpiPulse event 2026-FWD-00040. Patient details stay in the case system; this work item tracks the NCBI cluster and the actions it raises.',
    pds: 'PDS000253857',
    group: 'Salmonella',
    indexRuns: ['SRR36996647', 'SRR37043188'],
    n: 2,
    // Watching starts the day before the Irish isolates matched the UK cluster.
    from: '2026-02-14',
    // Public milestones, from the ECDC-EFSA rapid outbreak assessment of 25 June 2026.
    events: [
      { date: '2026-04-16', label: 'Ireland reports three cases to EpiPulse (event 2026-FWD-00040)', source: 'ECDC-EFSA rapid outbreak assessment, 25 June 2026' },
      { date: '2026-06-25', label: 'ECDC and EFSA publish their joint rapid outbreak assessment', source: 'ECDC-EFSA rapid outbreak assessment, 25 June 2026' },
    ],
  },
  {
    id: 'live',
    summary: 'Salmonella Strathcona ST2559, Sicilian tomatoes, 2023 to now',
    description: 'Long-running multi-country outbreak linked to small tomatoes from Sicily. EpiPulse event 2023-FWD-00090. This cluster still gains isolates most weeks, so Cluster Watch raises new tasks here while you watch.',
    pds: 'PDS000031160',
    group: 'Salmonella',
    indexRuns: ['SRR35741503', 'SRR35412366'],
    pickIndex: 'clinical-earliest',
    n: 5,
    // Live: watching starts six weeks before the button is pressed, so the catch-up shows
    // isolates that really did arrive in the last six weeks, whenever a judge presses it.
    fromDaysAgo: 45,
    events: [
      { date: '2025-10-23', label: 'ECDC and EFSA publish their rapid outbreak assessment', source: 'ECDC-EFSA rapid outbreak assessment, 23 October 2025' },
      { date: '2026-11-25', label: 'ECDC updates the event page: 270 confirmed cases in 2026', source: 'ECDC event page 2023-FWD-00090, 25 November 2026' },
    ],
  },
  {
    id: 'closed',
    summary: 'Salmonella Oranienburg, sprouts, United States 2025 (closed)',
    description: 'FDA investigation into Salmonella Oranienburg in sprouts, closed in 2025 after five cases in two states. Its NCBI cluster also holds FDA environmental isolates from alfalfa sprouts and irrigation water. Cluster Watch keeps watching after an investigation closes.',
    pds: 'PDS000032257',
    group: 'Salmonella',
    pickIndex: 'clinical-earliest',
    n: 5,
    // The day before a seventh clinical isolate joined, more than a year after the investigation closed.
    from: '2026-10-27',
    // The investigation is set to Done before the check, so the change raises "decide whether to reopen".
    close: true,
    events: [
      { date: '2025-08-01', label: "FDA's Signal Detection and Bioinformatics Branch flags the NCBI cluster (CARA 1328)", source: 'FDA CARA table, outbreak 1328' },
      { date: '2025-11-20', label: 'FDA reports five cases in two states; the investigation closes', source: 'FDA CARA table, outbreak 1328' },
    ],
  },
];

// The first demo stays the default, so the hero case's marker key and callers are unchanged.
export const DEMO = DEMOS[0];
export const demoById = (id) => DEMOS.find((d) => d.id === id) || DEMO;

const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const isClinical = (m) => String(m.y || '').toLowerCase() === 'clinical';

// The day watching starts for this case: a fixed date for the historical ones, or a rolling
// window for the live one, so the catch-up is real whenever the button is pressed.
export function watchFrom(demo, today = new Date()) {
  if (demo.from) return demo.from;
  if (!demo.fromDaysAgo) return null;
  const d = new Date(today);
  d.setUTCDate(d.getUTCDate() - demo.fromDaysAgo);
  return d.toISOString().slice(0, 10);
}

// The index isolates: the case's named representative runs when they are still members of the
// cluster, otherwise the earliest clinical isolates it holds. NCBI retires accessions, so a
// hard-coded run can disappear; this keeps every demo working without inventing an accession.
export function pickIndexRuns(demo, cluster) {
  const runs = new Set(cluster.members.map((m) => m.r).filter(Boolean));
  const named = (demo.indexRuns || []).filter((r) => runs.has(r));
  if (named.length) return named;
  const pool = demo.pickIndex === 'clinical-earliest' ? cluster.members.filter(isClinical) : cluster.members;
  return (pool.length ? pool : cluster.members)
    .filter((m) => m.r)
    .sort((a, b) => String(a.ad || '').localeCompare(String(b.ad || '')))
    .slice(0, 2)
    .map((m) => m.r);
}

export async function seedInvestigation(projectKey, demo = DEMO) {
  const marker = `seed:${projectKey}:${demo.pds}`;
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
      body: JSON.stringify({ fields: { project: { key: projectKey }, issuetype: { id: type.id }, summary: demo.summary, description: adf(demo.description) } }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`create HTTP ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
    key = body.key;
    await kvs.set(marker, key);
  }
  const cluster = await loadCluster(demo.pds, { group: demo.group });
  const indexRuns = pickIndexRuns(demo, cluster);
  const watch = await saveWatch(key, { group: demo.group, pds: demo.pds, indexRuns, n: demo.n, events: demo.events });
  return { key, watch, cluster };
}

// Moves an investigation to its space's "done" status, so the demo can show what Cluster Watch
// does after a team has closed a case. Returns the status name, or null if the space has none.
export async function closeInvestigation(issueKey) {
  const got = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=status`);
  if (got.ok && (await got.json()).fields.status.statusCategory.key === 'done') return 'already closed';
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`);
  if (!res.ok) return null;
  const to = ((await res.json()).transitions || []).find((t) => t.to && t.to.statusCategory && t.to.statusCategory.key === 'done');
  if (!to) return null;
  const done = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ transition: { id: to.id } }),
  });
  return done.ok ? to.to.name : null;
}
