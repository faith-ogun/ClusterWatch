// The judges' path: one button on the settings page loads three real outbreaks as Jira
// investigations. The page runs the steps one after another, each well inside the 25-second
// limit on a resolver call, and shows each as it finishes:
//   1. the Jira space "Outbreak investigations" (key OI), made if the site has none;
//   2. the investigation and its watch on NCBI cluster PDS000253857, owned by whoever pressed the button;
//   3. watching rewound to 14 Feb 2026, the day before the Irish isolates matched the UK cluster,
//      then one check, so every change since becomes a task, as the hourly check would have raised it;
//   4. the Confluence brief for the week the Irish isolates joined (9 to 15 Feb 2026);
//   5. a live investigation (Sicilian tomatoes) rewound three weeks, so its tasks are this month's;
//   6. a closed investigation (US sprouts) whose cluster grew again a year later, which raises
//      "decide whether to reopen" on a work item that is already Done.
// Safe to press again: it reuses the space and the investigations, and never raises tasks twice.

import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { DEMO, DEMOS, closeInvestigation, demoById, seedInvestigation, watchFrom } from './setup.js';
import { getWatch, groupOf, historyKey, loadCluster, seenKey, setBaseline, watchKey } from './panel/data.js';
import { checkInvestigation } from './watch/check.js';
import { syncWatch } from './graph.js';
import { getSettings, ROLES, saveSettings, tasksOf } from './settings.js';
import { writeBrief } from './brief/publish.js';

export const DEMO_SPACE = { key: 'OI', name: 'Outbreak investigations' };
export const WATCH_FROM = DEMO.from;
export const BRIEF_WEEK_END = '2026-02-15';
const SPACE_KEY_RE = /^[A-Z][A-Z0-9]{1,9}$/;
const stateKey = (spaceKey) => `demo:${spaceKey}`;
const markerOf = (spaceKey, demo = DEMO) => `seed:${spaceKey}:${demo.pds}`;
const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

function spaceKeyOf(input) {
  const k = String(input || DEMO_SPACE.key).toUpperCase();
  if (!SPACE_KEY_RE.test(k)) throw new Error(`${k} is not a Jira space key.`);
  return k;
}

export async function getDemoState(spaceKey) {
  return (await kvs.get(stateKey(spaceKeyOf(spaceKey)))) || null;
}

async function saveState(spaceKey, patch) {
  const prev = (await kvs.get(stateKey(spaceKey))) || {};
  const next = { ...prev, ...patch, at: new Date().toISOString() };
  await kvs.set(stateKey(spaceKey), next);
  return next;
}

// 1. The space with this key if the site has one; otherwise a new company-managed Kanban space,
// led by the person who pressed the button. Made as the app, or as that person if Jira refuses the app.
export async function demoSpace({ accountId, spaceKey }) {
  const key = spaceKeyOf(spaceKey);
  const got = await api.asApp().requestJira(route`/rest/api/3/project/${key}`);
  if (got.ok) {
    const p = await got.json();
    await saveState(key, { space: { key: p.key, name: p.name } });
    return { key: p.key, name: p.name, created: false };
  }
  if (!accountId) throw new Error('Open this page as a signed-in Jira admin to make the space.');
  const name = key === DEMO_SPACE.key ? DEMO_SPACE.name : `${DEMO_SPACE.name} (${key})`;
  const init = {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      key, name, leadAccountId: accountId, assigneeType: 'UNASSIGNED',
      projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic',
      description: 'Outbreak investigations tracked with Cluster Watch: one work item per investigation, with the NCBI clusters it watches and the tasks their changes raise.',
    }),
  };
  let res;
  try {
    res = await api.asApp().requestJira(route`/rest/api/3/project`, init);
  } catch (e) {
    res = { status: 401, text: async () => `threw ${String(e.message || e)}` };
  }
  let as = 'app';
  if (res.status === 401 || res.status === 403) {
    const appRefused = `as the app: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`;
    console.log(JSON.stringify({ demo: 'space refused', appRefused }));
    try {
      res = await api.asUser().requestJira(route`/rest/api/3/project`, init);
      as = 'user';
    } catch (e) {
      throw new Error(`Jira did not make the space ${key} (${appRefused}; as you: ${String(e.message || e).slice(0, 120)})`);
    }
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const why = Object.values(body.errors || {}).concat(body.errorMessages || []).join(' ') || `HTTP ${res.status}`;
    throw new Error(`Jira did not make the space ${key}: ${why}`);
  }
  console.log(JSON.stringify({ demo: 'space created', key, as }));
  await saveState(key, { space: { key, name } });
  return { key, name, created: true, as };
}

// 2. The investigation and its watch. It is assigned to the person who pressed the button and,
// if nobody owns any kind of task yet, they own every kind for now (the settings below change it).
export async function demoInvestigation({ accountId, spaceKey, panelKey }) {
  const space = spaceKeyOf(spaceKey);
  const { key, watch } = await seedInvestigation(space, DEMO);
  if (watch && watch.ok === false) throw new Error(watch.error);
  const panel = panelKey ? await openPanel(key, panelKey) : null;
  let owners = 'kept';
  if (accountId) {
    await api.asApp().requestJira(route`/rest/api/3/issue/${key}/assignee`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ accountId }) });
    const settings = await getSettings();
    if (!Object.keys(settings.roles).length) {
      const u = await api.asApp().requestJira(route`/rest/api/3/user?accountId=${accountId}`);
      const name = u.ok ? (await u.json()).displayName : '';
      const roles = Object.fromEntries(ROLES.map((r) => [r.key, { id: accountId, name }]));
      const saved = await saveSettings({ roles, n: settings.n });
      if (saved.ok) owners = name || 'you';
    }
  }
  await saveState(space, { key });
  return { key, owners, panel };
}

// Jira shows an app's panel on a work item only after someone opens it from the Apps button, and
// records that as a work item property keyed by the panel module's id. Setting the property opens
// the panel for everyone, so a judge sees Cluster Watch on the demo investigation straight away.
// panelKey: ari:cloud:ecosystem::extension/<app>/<environment>/static/cluster-watch-panel
async function openPanel(issueKey, panelKey) {
  if (!/^ari:cloud:ecosystem::extension\/[0-9a-f-]+\/[0-9a-f-]+\/static\/cluster-watch-panel$/.test(panelKey)) return 'bad key';
  // The key holds slashes, so it is encoded here; the route helper refuses a raw slash in a path part.
  const value = [{ added: Date.now(), id: Math.random().toString(16).slice(2, 10).padEnd(8, '0'), collapsed: false }];
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/properties/${encodeURIComponent(panelKey)}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(value) });
  return res.ok ? 'open' : `HTTP ${res.status}`;
}

// Rewinds an investigation to the day its case starts and runs one check, so the changes since
// become tasks exactly as the hourly check would have raised them. If it already has Cluster
// Watch tasks, no task is raised again: only the Teamwork Graph is brought up to date, which
// repairs a demo loaded before the connector was connected.
export async function rewindAndCheck(issueKey, demo, { deadline } = {}) {
  const existing = await tasksOf(issueKey);
  if (existing.length) return { key: issueKey, skipped: true, tasks: existing.map((t) => t.key), graph: await syncWatch(issueKey, { deadline }) };
  const watch = await getWatch(issueKey);
  const from = watchFrom(demo);
  await kvs.delete(historyKey(issueKey));
  const baseline = await setBaseline(issueKey, await loadCluster(watch.pds, { group: groupOf(watch) }), { asOf: from });
  const r = await checkInvestigation(issueKey, { deadline });
  return {
    key: issueKey, from, before: baseline.members, added: r.added, version: r.version,
    tasks: (r.raised || []).map((t) => t.key), graph: r.graph || null,
  };
}

// 3. The hero case: watching rewound to 14 Feb 2026, then one check.
export async function demoCheck({ spaceKey, deadline }) {
  const space = spaceKeyOf(spaceKey);
  const key = await kvs.get(markerOf(space));
  if (!key) throw new Error('Load the investigation first.');
  const out = await rewindAndCheck(key, DEMO, { deadline });
  await saveState(space, { tasks: out.tasks });
  return out;
}

// 4. The brief for the week the Irish isolates joined. Needs Confluence on the site.
export async function demoBrief({ spaceKey }) {
  const space = spaceKeyOf(spaceKey);
  const key = await kvs.get(markerOf(space));
  if (!key) throw new Error('Load the investigation first.');
  const b = await writeBrief(key, { end: BRIEF_WEEK_END });
  await saveState(space, { brief: { title: b.title, url: b.url } });
  return { key, title: b.title, url: b.url, added: b.summary.added, newCountries: b.summary.newCountries };
}

// 5 and 6. The other two investigations: one still growing, one closed and grown again.
// Each is seeded, its panel opened, closed first where the case calls for it, then checked.
async function loadCase(id, { accountId, spaceKey, panelKey, deadline }) {
  const demo = demoById(id);
  const space = spaceKeyOf(spaceKey);
  const { key, watch } = await seedInvestigation(space, demo);
  if (watch && watch.ok === false) throw new Error(watch.error);
  if (panelKey) await openPanel(key, panelKey);
  if (accountId) await api.asApp().requestJira(route`/rest/api/3/issue/${key}/assignee`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ accountId }) });
  const closedAs = demo.close ? await closeInvestigation(key) : null;
  const out = { ...(await rewindAndCheck(key, demo, { deadline })), pds: demo.pds, closedAs, indexRuns: (watch && watch.watch && watch.watch.indexRuns) || [] };
  await saveState(space, { [id]: { key, tasks: out.tasks, pds: demo.pds } });
  return out;
}

export const demoLive = (args) => loadCase('live', args);
export const demoClosed = (args) => loadCase('closed', args);

// For tests on Faith's site only (web trigger): removes a test space's demo, its brief pages (to the
// Confluence trash) and its stored state. The Jira space itself is trashed by hand.
export async function removeDemo({ spaceKey }) {
  const space = spaceKeyOf(spaceKey);
  if (space === DEMO_SPACE.key) throw new Error('The OI demo is kept; remove only test spaces.');
  const out = { space, keys: [], pages: [] };
  for (const demo of DEMOS) {
    const key = await kvs.get(markerOf(space, demo));
    if (!key) continue;
    out.keys.push(key);
    const brief = await kvs.get(`brief:${key}`);
    const pageId = brief && brief.last && (/\/pages\/(\d+)/.exec(brief.last.url) || [])[1];
    const parentId = await kvs.get(`briefParent:${key}`);
    for (const id of [pageId, parentId].filter(Boolean)) {
      const r = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${id}`, { method: 'DELETE' });
      out.pages.push({ id, status: r.status });
    }
    for (const k of [watchKey(key), seenKey(key), historyKey(key), `open:${key}:growth`, `open:${key}:metadata`, `open:${key}:reopened`, `brief:${key}`, `briefParent:${key}`, markerOf(space, demo)]) await kvs.delete(k);
  }
  await kvs.delete(stateKey(space));
  out.note = `${space} is left in Jira: move it to the trash from its space settings (the app holds no delete permission).`;
  return out;
}
