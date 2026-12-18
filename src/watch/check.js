// The check: compares a watched cluster's current version with what the investigation has already
// been told about, and turns each change into a Jira subtask on the investigation, with a suggested
// owner role and a due date, plus one comment summarising the change. Growth and missing-data
// tasks are rolled up: while one is still open, later changes are added to it as comments.

import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { annotate, countryName, diffVersions, tasksFor } from './diff.js';
import { getWatch, groupOf, loadCluster, loadClusterAt, recordHistory, seenKey, setBaseline } from '../panel/data.js';
import { getSettings } from '../settings.js';
import { expand } from '../panel/shape.js';
import { syncWatch } from '../graph.js';

const ROLE = { epi: 'epidemiologist', liaison: 'international liaison', food: 'food safety lead', lab: 'lab liaison', lead: 'outbreak lead' };
const DUE_WORKING_DAYS = { reopened: 1, 'new-country': 1, 'first-non-clinical': 1, growth: 3, metadata: 5 };
const ROLLED_UP = new Set(['growth', 'metadata']);
// A task's priority follows how soon it is due, so a board of Cluster Watch tasks sorts itself.
// The names are matched against what the space actually allows; an unmatched name is left off.
const PRIORITY = { reopened: 'High', 'new-country': 'High', 'first-non-clinical': 'High', growth: 'Medium', metadata: 'Low' };
const openKey = (issueKey, kind) => `open:${issueKey}:${kind}`;
// What a check is part way through, so a run interrupted after Jira created a task but before the
// seen state was saved does not raise that task again when the check is retried.
const pendingKey = (issueKey) => `pending:${issueKey}`;
const taskId = (task) => `${task.kind}${task.country ? `:${task.country}` : ''}`;
const releaseNumber = (pdg) => (pdg ? Number(String(pdg).split('.')[1]) : null);


const text = (t, marks) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const link = (t, href) => text(t, [{ type: 'link', attrs: { href } }]);
const para = (...content) => ({ type: 'paragraph', content });
const bullets = (items) => ({ type: 'bulletList', content: items.map((c) => ({ type: 'listItem', content: [para(...c)] })) });
const doc = (...content) => ({ type: 'doc', version: 1, content });
const runUrl = (run) => `https://www.ncbi.nlm.nih.gov/sra/${run}`;
const browserUrl = (version) => `https://www.ncbi.nlm.nih.gov/pathogens/isolates/#erd_group:${version}`;

function addWorkingDays(from, n) {
  const d = new Date(from);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d.toISOString().slice(0, 10);
}

async function jira(path, init) {
  const res = await api.asApp().requestJira(path, init ? { headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, ...init } : undefined);
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error(`Jira HTTP ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

// The priorities this space allows for subtasks, from Jira's own create screen, cached per space.
async function priorityIds(projectId, typeId) {
  const key = `priorities:${projectId}:${typeId}`;
  const cached = await kvs.get(key);
  // An empty map means an earlier lookup failed; it is never treated as the answer.
  if (cached && Object.keys(cached).length) return cached;
  let map = {};
  const add = (list) => { for (const v of list || []) if (v && v.name && v.id) map[String(v.name).toLowerCase()] = v.id; };
  try {
    const meta = await jira(route`/rest/api/3/issue/createmeta/${projectId}/issuetypes/${typeId}`);
    add(((meta.fields || []).find((f) => f.fieldId === 'priority') || {}).allowedValues);
  } catch (e) {
    console.log(JSON.stringify({ priorities: 'createmeta failed', projectId, error: String(e.message || e).slice(0, 200) }));
  }
  // Some spaces do not return the field on the create screen; the site's own priority list is
  // the fallback. An empty map is never cached, so a passing call later still takes effect.
  if (!Object.keys(map).length) {
    try { add(await jira(route`/rest/api/3/priority`)); } catch (e) { /* the space has no priorities */ }
  }
  if (Object.keys(map).length) await kvs.set(key, map);
  return map;
}

async function subtaskTypeId(projectId) {
  const key = `subtaskType:${projectId}`;
  const cached = await kvs.get(key);
  // An empty map means an earlier lookup failed; it is never treated as the answer.
  if (cached && Object.keys(cached).length) return cached;
  const meta = await jira(route`/rest/api/3/issue/createmeta/${projectId}/issuetypes`);
  const type = (meta.issueTypes || []).find((t) => t.subtask);
  if (!type) throw new Error('This space has no subtask work type');
  await kvs.set(key, type.id);
  return type.id;
}

// The isolates each kind of task is about.
function isolatesFor(task, d, n) {
  if (task.kind === 'new-country') return d.isolates.filter((i) => i.country === task.country);
  if (task.kind === 'first-non-clinical') { const runs = new Set(d.firstNonClinical.map((f) => f.run)); return d.isolates.filter((i) => runs.has(i.run)); }
  if (task.kind === 'growth') return d.isolates.filter((i) => i.snpsToIndex != null && i.snpsToIndex <= n);
  if (task.kind === 'metadata') { const runs = new Set(d.missingMetadata.filter((m) => m.noDate).map((m) => m.run)); return d.isolates.filter((i) => runs.has(i.run)); }
  return d.isolates;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longDate = (iso) => {
  if (!iso) return 'date not stated';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return d ? `${d} ${MONTHS[m - 1]} ${y}` : m ? `${MONTHS[m - 1]} ${y}` : String(y);
};

const isolateLine = (i) => [
  link(i.run || i.target, runUrl(i.run || i.target)),
  text(`, ${i.country || 'country not stated'}, added to NCBI ${longDate(i.added)}, ${i.snpsToIndex == null ? 'distance not available' : `${i.snpsToIndex} SNP${i.snpsToIndex === 1 ? '' : 's'} from the nearest index isolate`}${i.source ? `, ${i.source}` : ''}`),
];

async function raiseTask({ issue, task, d, watch, cluster, roles }) {
  const isolates = isolatesFor(task, d, watch.n);
  const owner = roles[task.role] || null;
  const desc = doc(
    para(text(`Raised by Cluster Watch when NCBI cluster `), link(cluster.version, browserUrl(cluster.version)), text(` changed (release ${cluster.release}).`)),
    para(text(`Suggested owner: the ${ROLE[task.role] || task.role}.`)),
    para(text(`${isolates.length} isolate${isolates.length === 1 ? '' : 's'}:`)),
    bullets(isolates.slice(0, 50).map(isolateLine)),
    ...(isolates.length > 50 ? [para(text(`and ${isolates.length - 50} more, listed in the Cluster Watch panel.`))] : []),
  );
  if (ROLLED_UP.has(task.kind)) {
    const open = await kvs.get(openKey(issue.key, task.kind));
    if (open) {
      const cur = await api.asApp().requestJira(route`/rest/api/3/issue/${open}?fields=status`);
      const body = cur.ok ? await cur.json() : null;
      if (body && body.fields.status.statusCategory.key !== 'done') {
        await jira(route`/rest/api/3/issue/${open}/comment`, { method: 'POST', body: JSON.stringify({ body: doc(para(text(task.summary)), ...desc.content.slice(2)) }) });
        return { key: open, kind: task.kind, updated: true };
      }
    }
  }
  const typeId = await subtaskTypeId(issue.fields.project.id);
  const priorities = await priorityIds(issue.fields.project.id, typeId);
  const priorityId = priorities[String(PRIORITY[task.kind] || '').toLowerCase()];
  const fields = {
    project: { id: issue.fields.project.id },
    parent: { key: issue.key },
    issuetype: { id: typeId },
    ...(priorityId ? { priority: { id: priorityId } } : {}),
    summary: task.summary.slice(0, 250),
    description: desc,
    duedate: addWorkingDays(new Date(), DUE_WORKING_DAYS[task.kind] || 3),
    labels: ['cluster-watch', `cw-${task.kind}`],
    ...(owner ? { assignee: { accountId: owner } } : {}),
  };
  const created = await jira(route`/rest/api/3/issue`, { method: 'POST', body: JSON.stringify({ fields }) });
  if (ROLLED_UP.has(task.kind)) await kvs.set(openKey(issue.key, task.kind), created.key);
  return { key: created.key, kind: task.kind, created: true };
}

// NCBI merges clusters into larger ones and retires accessions, so a watch can outlive its
// cluster. The team is told once, on the investigation, rather than the check failing silently
// every hour. The task is guarded like the rolled-up ones, so it is raised only once.
async function raiseRetired(issueKey, watch, why) {
  const open = await kvs.get(openKey(issueKey, 'retired'));
  if (open) {
    const cur = await api.asApp().requestJira(route`/rest/api/3/issue/${open}?fields=status`);
    const body = cur.ok ? await cur.json() : null;
    if (body && body.fields.status.statusCategory.key !== 'done') return { key: open, kind: 'retired', updated: true };
  }
  const issue = await jira(route`/rest/api/3/issue/${issueKey}?fields=status,project`);
  const typeId = await subtaskTypeId(issue.fields.project.id);
  const priorities = await priorityIds(issue.fields.project.id, typeId);
  const priorityId = priorities.high;
  const created = await jira(route`/rest/api/3/issue`, {
    method: 'POST',
    body: JSON.stringify({ fields: {
      project: { id: issue.fields.project.id },
      parent: { key: issueKey },
      issuetype: { id: typeId },
      ...(priorityId ? { priority: { id: priorityId } } : {}),
      summary: `NCBI no longer publishes cluster ${watch.pds}: choose the cluster to follow`.slice(0, 250),
      description: doc(
        para(text(`Cluster Watch could not find ${watch.pds} in NCBI's latest release. ${why}`)),
        para(text('NCBI merges clusters into larger ones as isolates are added, and the old accession stops being published. The panel still shows the last version Cluster Watch read, and the Teamwork Graph keeps every version it read.')),
        para(text('Open the isolates browser, find the cluster that now holds your index isolates, and change the watch from the Cluster Watch panel.')),
        para(link('NCBI Pathogen Detection isolates browser', `https://www.ncbi.nlm.nih.gov/pathogens/isolates/#${watch.indexRuns[0] || watch.pds}`)),
      ),
      duedate: addWorkingDays(new Date(), 1),
      labels: ['cluster-watch', 'cw-retired'],
    } }),
  });
  await kvs.set(openKey(issueKey, 'retired'), created.key);
  return { key: created.key, kind: 'retired', created: true };
}

// Gives the tasks already on an investigation the priority their kind now calls for. Used once,
// for tasks raised before the rule existed; new tasks carry it from the start.
export async function backfillPriorities(issueKey) {
  const issue = await jira(route`/rest/api/3/issue/${issueKey}?fields=project`);
  const typeId = await subtaskTypeId(issue.fields.project.id);
  const priorities = await priorityIds(issue.fields.project.id, typeId);
  const jql = `parent = "${issueKey}" AND labels = cluster-watch`;
  const found = await jira(route`/rest/api/3/search/jql?jql=${jql}&fields=labels,priority&maxResults=100`);
  const done = [];
  for (const i of found.issues || []) {
    const kind = ((i.fields.labels || []).find((l) => l.startsWith('cw-')) || '').slice(3);
    const want = PRIORITY[kind];
    const id = priorities[String(want || '').toLowerCase()];
    if (!id || (i.fields.priority && i.fields.priority.id === id)) continue;
    await jira(route`/rest/api/3/issue/${i.key}`, { method: 'PUT', body: JSON.stringify({ fields: { priority: { id } } }) });
    done.push({ key: i.key, kind, priority: want });
  }
  return { issueKey, updated: done, allowed: Object.keys(priorities), seen: (found.issues || []).length };
}

// The versions an investigation missed: NCBI releases newer than the one it last saw that hold
// isolates the current version no longer has. Without this, an isolate that joined the cluster in
// one release and left in the next would never be seen, because a check reads the latest release
// only. `missed` comes from the engine's release walk ([{ target, release }]); each release that
// holds such an isolate is read from its own folder, oldest first. A release NCBI has already
// pruned, or one it cannot serve, is logged and skipped: the check carries on with the rest.
export async function missedVersions(issueKey, watch, { current, seen, missed, limit = 5 }) {
  const here = new Set(current.members.map((m) => m.t));
  const gone = (missed || []).filter((t) => !here.has(t.target));
  if (!gone.length) return [];
  // Only releases this investigation has not seen and that came before the current one: a release
  // it has already been told about must never be read again, or its isolates would be raised twice.
  const after = releaseNumber(seen.release);
  if (after == null) return [];
  const releases = [...new Set(gone.map((t) => t.release))]
    .filter((r) => releaseNumber(r) > after && releaseNumber(r) < releaseNumber(current.release))
    .sort((a, b) => releaseNumber(a) - releaseNumber(b))
    .slice(-limit);
  const out = [];
  for (const release of releases) {
    try {
      const version = await loadClusterAt(watch.pds, release, { group: groupOf(watch), versionHint: Number(String(seen.version || '').split('.')[1]) || undefined });
      if (version.version !== current.version) out.push(version);
    } catch (e) {
      console.log(JSON.stringify({ check: 'missed release skipped', issueKey, release, error: String(e.message || e).slice(0, 200) }));
    }
  }
  return out;
}

// One version of the cluster against what the investigation has been told so far: the tasks it
// raises, the comment, the memory entry and the new seen state, then the Teamwork Graph. An
// intermediate version publishes its own document to the graph and leaves the isolates to the
// check's last version, which is the one the panel and the agent read.
async function applyVersion(issueKey, watch, current, { seen, deadline, last }) {
  const before = new Set(seen.targets);
  const members = annotate({ members: current.members.map(expand), newick: current.newick }, watch.indexRuns);
  const prev = members.filter((m) => before.has(m.target_acc));
  const d = diffVersions({ prev, next: members, withinSnps: watch.n });
  const nowTargets = new Set(current.members.map((m) => m.t));
  const removed = seen.targets.filter((t) => !nowTargets.has(t));
  const at = new Date().toISOString();
  const next = { version: current.version, release: current.release, asOf: null, targets: current.members.map((m) => m.t), at };
  const graphDeadline = last ? deadline : Date.now();
  const stored = await kvs.get(pendingKey(issueKey));

  if (d.added === 0) {
    // A new version with nothing new still goes in the memory, so every version seen can be compared.
    if (seen.version !== current.version) await recordHistory(issueKey, { kind: 'change', version: current.version, release: current.release, at, added: [], removed, tasks: [] });
    await kvs.set(seenKey(issueKey), { ...seen, ...next });
    if (stored && stored.version === current.version) await kvs.delete(pendingKey(issueKey));
    return { seen: next, added: 0, raised: [], graph: await syncWatch(issueKey, { cluster: current, deadline: graphDeadline }) };
  }

  // A record of this version's work, written before any task and removed once the seen state is
  // saved. A retry of the same version reuses the keys it already created.
  const resume = stored && stored.version === current.version && stored.release === current.release && stored.added === d.added ? stored : null;
  const record = resume || { version: current.version, release: current.release, added: d.added, done: {}, at };
  await kvs.set(pendingKey(issueKey), record);

  const issue = await jira(route`/rest/api/3/issue/${issueKey}?fields=status,project`);
  const closed = issue.fields.status.statusCategory.key === 'done';
  const roles = (await getSettings()).roles;
  const tasks = tasksFor(d, { investigationClosed: closed });
  const raised = [];
  for (const task of tasks) {
    const id = taskId(task);
    if (record.done[id]) {
      raised.push({ key: record.done[id], kind: task.kind, resumed: true });
      continue;
    }
    const r = await raiseTask({ issue, task, d, watch, cluster: current, roles });
    record.done[id] = r.key;
    await kvs.set(pendingKey(issueKey), record);
    raised.push(r);
  }

  if (!record.commented) {
    const countries = Object.entries(d.byCountry).sort((a, b) => b[1] - a[1]).map(([c, k]) => `${countryName(c)} ${k}`).join(', ');
    const since = seen.version ? `since ${seen.version}` : seen.asOf ? `since ${seen.asOf}` : 'since the last check';
    await jira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      body: JSON.stringify({ body: doc(
        para(text('Cluster Watch: ', [{ type: 'strong' }]), link(current.version, browserUrl(current.version)), text(` (NCBI release ${current.release}) has ${d.added} new isolate${d.added === 1 ? '' : 's'} ${since}: ${countries}. ${d.addedWithin} within ${watch.n} SNP${watch.n === 1 ? '' : 's'} of an index isolate; the cluster now holds ${d.total}.`)),
        para(text(raised.length ? `Tasks: ${raised.map((r) => `${r.key}${r.updated ? ' (updated)' : ''}`).join(', ')}.` : 'No task: the new isolates are further than the SNP threshold from the index isolates.')),
      ) }),
    });
    record.commented = true;
    await kvs.set(pendingKey(issueKey), record);
  }

  if (!record.history) {
    await recordHistory(issueKey, {
      kind: 'change', version: current.version, release: current.release, at,
      added: current.members.filter((m) => !before.has(m.t)), removed, tasks: raised.map((r) => r.key),
    });
    record.history = true;
    await kvs.set(pendingKey(issueKey), record);
  }

  await kvs.set(seenKey(issueKey), next);
  await kvs.delete(pendingKey(issueKey));
  // Last, so a slow graph can never cost the record above and raise the same tasks twice.
  const graph = await syncWatch(issueKey, { cluster: current, deadline: graphDeadline });
  return { seen: next, added: d.added, raised, graph };
}

// Checks one investigation. cluster may be passed in when several investigations watch it, and
// clusterError when reading it already failed, so a retired cluster is reported on the
// investigation rather than failing again every hour. missed carries the engine's release walk.
// deadline bounds the Teamwork Graph sync that ends every check; what it leaves, the next sync finishes.
export async function checkInvestigation(issueKey, { cluster, clusterError, missed, deadline } = {}) {
  const watch = await getWatch(issueKey);
  if (!watch) return { issueKey, skipped: 'no watch' };
  let current;
  try {
    if (clusterError) throw clusterError;
    current = cluster || (await loadCluster(watch.pds, { group: groupOf(watch) }));
  } catch (e) {
    if (e.code !== 'cluster-missing') throw e;
    const raised = await raiseRetired(issueKey, watch, String(e.message || e));
    return { issueKey, retired: true, raised: [raised] };
  }
  const seen = await kvs.get(seenKey(issueKey));
  if (!seen) return { issueKey, baseline: await setBaseline(issueKey, current) };

  const earlier = await missedVersions(issueKey, watch, { current, seen, missed });
  let state = seen;
  const raised = [];
  const caughtUp = [];
  let added = 0;
  let graph = null;
  for (const version of [...earlier, current]) {
    const last = version === current;
    const step = await applyVersion(issueKey, watch, version, { seen: state, deadline, last });
    state = step.seen;
    added += step.added;
    raised.push(...step.raised);
    graph = step.graph;
    if (!last) caughtUp.push({ version: version.version, release: version.release, added: step.added, tasks: step.raised.map((r) => r.key) });
  }
  return { issueKey, version: current.version, added, raised, graph, ...(caughtUp.length ? { caughtUp } : {}) };
}
