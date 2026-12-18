// Actions for the Cluster Watch Rovo agent. Each returns facts from the app's own store (the watches,
// the cached clusters, each investigation's isolate history) and from Jira, never a guess, with the
// links the agent should give. An investigation is only described to someone who can see it in Jira.

import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { allWatches } from '../engine.js';
import { getPanel, getWatch, groupOf, historyKey } from '../panel/data.js';
import { shapePanel } from '../panel/shape.js';
import { tasksOf } from '../settings.js';
import { getBriefState, writeBrief } from '../brief/publish.js';
import { addDays, longDate } from '../brief/build.js';
import { checkInvestigation } from '../watch/check.js';
import { readBack } from '../graph.js';

const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);
const runUrl = (run) => `https://www.ncbi.nlm.nih.gov/sra/${run}`;
const clusterUrl = (version) => `https://www.ncbi.nlm.nih.gov/pathogens/isolates/#erd_group:${version}`;

let site = null;
async function siteUrl() {
  if (site) return site;
  const res = await api.asApp().requestJira(route`/rest/api/3/serverInfo`);
  site = res.ok ? (await res.json()).baseUrl.replace(/\/$/, '') : '';
  return site;
}

// The investigation named in the request, or the work item the user is looking at.
function investigationFrom(payload) {
  const named = String(payload.investigation || '').trim().toUpperCase();
  if (KEY_RE.test(named)) return named;
  const ctx = payload.context || {};
  const fromContext = (ctx.jira && (ctx.jira.issueKey || ctx.jira.issue_key)) || ctx.issueKey;
  return fromContext && KEY_RE.test(String(fromContext).toUpperCase()) ? String(fromContext).toUpperCase() : null;
}

// Can the person asking see this work item? Rovo actions run without the user's own token
// (AUTH_TYPE_UNAVAILABLE, seen 9 Dec), so the app asks Jira whether that person, by account id,
// has Browse permission on the work item. With no account id the answer is no: the agent never
// describes an investigation to someone it cannot vouch for.
function askerOf(payload, context) {
  const id = (context && context.principal && context.principal.accountId)
    || (context && context.accountId)
    || (payload && payload.context && (payload.context.accountId || (payload.context.principal || {}).accountId));
  const ok = typeof id === 'string' && /^[A-Za-z0-9:_-]{10,128}$/.test(id);
  if (!ok) console.log(JSON.stringify({ rovo: 'no asker', contextKeys: Object.keys(context || {}), payloadContextKeys: Object.keys((payload && payload.context) || {}) }));
  return ok ? id : null;
}

async function visibleSummary(issueKey, accountId) {
  if (!accountId) return null;
  const allowed = await api.asApp().requestJira(route`/rest/api/3/user/permission/search?permissions=BROWSE_PROJECTS&issueKey=${issueKey}&accountId=${accountId}`);
  if (!allowed.ok) {
    console.log(JSON.stringify({ rovo: 'permission check failed', issueKey, status: allowed.status }));
    return null;
  }
  if (!(await allowed.json()).some((u) => u.accountId === accountId)) return null;
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,status`);
  if (!res.ok) return null;
  const b = await res.json();
  return { summary: b.fields.summary, status: b.fields.status.name };
}

const NO_ASKER = { error: 'Cluster Watch could not tell who is asking, so it shows nothing. Try again from Rovo while signed in to this site.' };

const taskLine = (t, base) => ({
  key: t.key, url: `${base}/browse/${t.key}`, task: t.summary, owner: t.owner || 'no owner yet',
  due: t.due ? longDate(t.due) : 'none', overdue: !!(t.due && !t.done && t.due < today()), status: t.status,
  priority: t.priority || undefined,
});

function countBy(list, f) {
  const o = {};
  for (const m of list) { const k = f(m) || 'not stated'; o[k] = (o[k] || 0) + 1; }
  return Object.entries(o).sort((p, q) => q[1] - p[1]).map(([k, n]) => `${k} ${n}`).join(', ');
}

// What the team is watching: one line per investigation the person can see.
export async function listInvestigations(payload = {}, context = {}) {
  const asker = askerOf(payload, context);
  if (!asker) return NO_ASKER;
  const base = await siteUrl();
  const out = [];
  for (const { issueKey, watch } of await allWatches()) {
    const issue = await visibleSummary(issueKey, asker);
    if (!issue) continue;
    const cached = await kvs.get(`cluster:${watch.pds.split('.')[0]}`);
    const [tasks, brief] = await Promise.all([tasksOf(issueKey).catch(() => []), getBriefState(issueKey).catch(() => null)]);
    const open = tasks.filter((t) => !t.done);
    let cluster = null;
    if (cached) {
      const shaped = shapePanel(watch, cached);
      const within = shaped.members.filter((m) => m.snps != null && m.snps <= watch.n).length;
      const latest = shaped.members.map((m) => m.added).filter(Boolean).sort().pop();
      cluster = { version: cached.version, url: clusterUrl(cached.version), isolates: shaped.members.length, withinThreshold: within, countries: countBy(shaped.members, (m) => m.country), latestIsolateAdded: latest ? longDate(latest) : null };
    }
    out.push({
      investigation: issueKey, url: `${base}/browse/${issueKey}`, summary: issue.summary, status: issue.status,
      watching: watch.pds, organismGroup: groupOf(watch), indexIsolates: watch.indexRuns, snpThreshold: watch.n, cluster,
      openTasks: open.length, overdueTasks: open.filter((t) => t.due && t.due < today()).length, tasksWithoutOwner: open.filter((t) => !t.owner).length,
      latestBrief: brief ? { title: brief.title, url: brief.url } : null,
    });
  }
  return { asOf: longDate(today()), investigations: out, note: out.length ? undefined : 'No investigation you can see is watching a cluster yet. Open an investigation in Jira and use "Watch this cluster" in the Cluster Watch panel.' };
}

// What changed on one investigation since a date (default: seven days ago).
export async function investigationChanges(payload = {}, context = {}) {
  const asker = askerOf(payload, context);
  if (!asker) return NO_ASKER;
  const issueKey = investigationFrom(payload);
  if (!issueKey) return { error: 'Say which investigation, for example OI-2, or ask from the investigation in Jira.' };
  const issue = await visibleSummary(issueKey, asker);
  if (!issue) return { error: `${issueKey} does not exist or you cannot see it.` };
  const watch = await getWatch(issueKey);
  if (!watch) return { error: `${issueKey} is not watching a cluster yet.` };
  const since = ISO.test(String(payload.since || '')) ? payload.since : addDays(today(), -7);
  const base = await siteUrl();
  const [panel, tasks, brief] = await Promise.all([getPanel(issueKey), tasksOf(issueKey).catch(() => []), getBriefState(issueKey).catch(() => null)]);
  if (!panel.cluster) return { error: panel.error || 'NCBI could not be reached and no copy is stored yet.' };
  const members = panel.cluster.members;
  const before = members.filter((m) => m.added && m.added <= since);
  const added = members.filter((m) => m.added && m.added > since).sort((p, q) => (p.snps ?? 1e9) - (q.snps ?? 1e9));
  const beforeCountries = new Set(before.map((m) => m.country || 'not stated'));
  const newCountries = [...new Set(added.map((m) => m.country).filter(Boolean))].filter((c) => !beforeCountries.has(c));
  const closest = added.find((m) => !m.isIndex && m.snps != null);
  const open = tasks.filter((t) => !t.done);
  return {
    investigation: issueKey, url: `${base}/browse/${issueKey}`, summary: issue.summary, status: issue.status,
    cluster: { version: panel.cluster.version, organismGroup: groupOf(watch), release: panel.cluster.release, url: clusterUrl(panel.cluster.version), checkedAt: panel.cluster.fetchedAt, stale: panel.stale || undefined },
    period: `after ${longDate(since)} to ${longDate(today())}`,
    isolatesBefore: before.length, isolatesAdded: added.length, isolatesNow: members.length,
    addedWithinThreshold: added.filter((m) => m.snps != null && m.snps <= watch.n).length, snpThreshold: watch.n,
    addedByCountry: countBy(added, (m) => m.country) || 'none', addedByType: countBy(added, (m) => m.type) || 'none',
    newCountries, closestNewIsolate: closest ? { run: closest.run, url: runUrl(closest.run), country: closest.country, snps: closest.snps, added: longDate(closest.added) } : null,
    newIsolates: added.slice(0, 25).map((m) => ({ run: m.run, url: m.run ? runUrl(m.run) : null, country: m.country, type: m.type, source: m.source, collected: m.collected || 'missing', added: longDate(m.added), snpsToNearestIndex: m.snps })),
    publicNotices: (watch.events || []).filter((e) => e.date > since).map((e) => ({ date: longDate(e.date), notice: e.label })),
    openTasks: open.map((t) => taskLine(t, base)),
    latestBrief: brief ? { title: brief.title, url: brief.url } : null,
    latestIsolateAddedToNcbi: longDate(members.map((m) => m.added).filter(Boolean).sort().pop()),
  };
}

// Which investigations has an isolate touched? Searches each investigation's current cluster and
// its history (isolates that have since left the cluster stay in the history), plus the tasks, and
// reads the isolate's own document back from the Teamwork Graph, which keeps it after NCBI drops
// the version and after the app's record has moved on: an investigation found only there still counts.
export async function findIsolate(payload = {}, context = {}) {
  const asker = askerOf(payload, context);
  if (!asker) return NO_ASKER;
  const q = String(payload.isolate || '').trim().toUpperCase();
  if (!/^[A-Z0-9_.]{6,}$/.test(q)) return { error: 'Give a run (SRR, ERR or DRR), BioSample (SAMN, SAMEA) or NCBI isolate (PDT) accession.' };
  const base = await siteUrl();
  const matches = (m) => [m.r, m.t, m.b, m.run, m.target].filter(Boolean).map((v) => String(v).toUpperCase()).includes(q);
  const found = [];
  for (const { issueKey, watch } of await allWatches()) {
    const cached = await kvs.get(`cluster:${watch.pds.split('.')[0]}`);
    const history = (await kvs.get(historyKey(issueKey))) || [];
    let current = null;
    if (cached && cached.members.some(matches)) {
      const m = shapePanel(watch, cached).members.find(matches);
      current = { version: cached.version, url: clusterUrl(cached.version), country: m.country, type: m.type, source: m.source, collected: m.collected || 'missing', addedToNcbi: m.added ? longDate(m.added) : null, snpsToNearestIndex: m.snps, nearestIndex: m.nearest, isIndexIsolate: m.isIndex };
    }
    const arrived = history.find((h) => (h.added || []).some(matches));
    const left = arrived ? history.find((h) => h.at > arrived.at && (h.removed || []).includes(((arrived.added || []).find(matches) || {}).t)) : null;
    if (!current && !arrived) continue;
    const issue = await visibleSummary(issueKey, asker);
    if (!issue) continue;
    found.push({
      investigation: issueKey, url: `${base}/browse/${issueKey}`, summary: issue.summary, status: issue.status,
      inCurrentCluster: current, firstSeen: arrived ? { kind: arrived.kind === 'baseline' ? 'already in the cluster when watching started' : 'arrived in a check', version: arrived.version, at: longDate(arrived.at.slice(0, 10)), tasks: arrived.tasks || [] } : null,
      leftCluster: left ? { version: left.version, at: longDate(left.at.slice(0, 10)) } : null,
    });
  }
  const graph = await readBack(q);
  if (graph.found) {
    for (const key of graph.investigations.filter((k) => !found.some((f) => f.investigation === k))) {
      const issue = await visibleSummary(key, asker);
      if (issue) found.push({ investigation: key, url: `${base}/browse/${key}`, summary: issue.summary, status: issue.status, inCurrentCluster: null, firstSeen: null, onlyInTeamworkGraph: true });
    }
  }
  const teamworkGraph = !graph.connected ? 'not connected' : graph.found
    ? { kept: true, document: graph.displayName, lastUpdated: graph.updatedAt, investigationsNamed: graph.investigations }
    : graph.error ? { kept: 'unknown', error: graph.error } : { kept: false };
  let tasks = [];
  if (found.length) {
    const jql = `labels = cluster-watch AND text ~ "\\"${q}\\""`;
    const res = await api.asApp().requestJira(route`/rest/api/3/search/jql?jql=${jql}&fields=summary,status,parent,assignee,duedate,priority&maxResults=20`);
    if (res.ok) {
      const visible = new Set(found.map((f) => f.investigation));
      tasks = ((await res.json()).issues || []).filter((i) => i.fields.parent && visible.has(i.fields.parent.key))
        .map((i) => ({
          key: i.key, url: `${base}/browse/${i.key}`, task: i.fields.summary, status: i.fields.status.name,
          owner: i.fields.assignee ? i.fields.assignee.displayName : 'nobody yet',
          due: i.fields.duedate ? longDate(i.fields.duedate) : 'no due date',
          priority: i.fields.priority ? i.fields.priority.name : null,
          investigation: i.fields.parent.key,
        }));
    }
  }
  return { isolate: q, ncbi: /^[SED]RR/.test(q) ? runUrl(q) : undefined, investigations: found, teamworkGraph, tasksNamingIt: tasks, note: found.length ? undefined : `${q} is not in any cluster your investigations watch, and none of them has seen it before.` };
}

// Writes (or rebuilds) the weekly Confluence brief for the week ending on a date (default today).
export async function writeBriefAction(payload = {}, context = {}) {
  const asker = askerOf(payload, context);
  if (!asker) return NO_ASKER;
  const issueKey = investigationFrom(payload);
  if (!issueKey) return { error: 'Say which investigation, for example OI-2.' };
  if (!(await visibleSummary(issueKey, asker))) return { error: `${issueKey} does not exist or you cannot see it.` };
  const end = ISO.test(String(payload.weekEnding || '')) ? payload.weekEnding : undefined;
  try {
    const r = await writeBrief(issueKey, { end });
    return { written: true, rebuilt: r.rebuilt, title: r.title, url: r.url, isolatesAdded: r.summary.added, isolatesInCluster: r.summary.total, newCountries: r.summary.newCountries, openTasks: r.summary.openTasks };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

// Checks NCBI now for one investigation; any change becomes tasks as in the hourly check.
export async function checkNowAction(payload = {}, context = {}) {
  const asker = askerOf(payload, context);
  if (!asker) return NO_ASKER;
  const issueKey = investigationFrom(payload);
  if (!issueKey) return { error: 'Say which investigation, for example OI-2.' };
  if (!(await visibleSummary(issueKey, asker))) return { error: `${issueKey} does not exist or you cannot see it.` };
  const base = await siteUrl();
  try {
    const r = await checkInvestigation(issueKey);
    if (r.skipped) return { error: `${issueKey} is not watching a cluster yet.` };
    if (r.baseline) return { investigation: issueKey, startedWatching: true, isolatesRecorded: r.baseline.members };
    return { investigation: issueKey, version: r.version, isolatesAdded: r.added, tasksRaised: (r.raised || []).map((t) => ({ key: t.key, url: `${base}/browse/${t.key}`, updated: !!t.updated })) };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

// ------------------------------------------------------------------ assigned work (Agents in Jira)
// When someone assigns a Cluster Watch task to the agent, it prepares the work for the task's
// owner: prepareTask gathers the evidence, the agent drafts, postDraft saves the draft on the task
// as a comment from Cluster Watch. A person reviews and sends it; nothing leaves Jira.

const KIND_ROLE = {
  'new-country': 'international liaison', 'first-non-clinical': 'food safety lead', growth: 'epidemiologist',
  metadata: 'lab liaison', reopened: 'outbreak lead', retired: 'outbreak lead',
};
const KIND_DRAFT = {
  'new-country': "A short message from the international liaison to that country's IHR National Focal Point: which isolates joined the cluster, when NCBI added them, how close they are to the index isolates, the cluster accession and link, the EpiPulse event if one is given, and a request to compare with their own cases. Address it to the National Focal Point of the country named in the task.",
  'first-non-clinical': 'A short note for the food safety lead: the first food or environmental isolate in the cluster, its source type, country, collection date and distance to the index isolates, and what to ask the competent food authority.',
  growth: 'A short summary for the epidemiologist: the new isolates within the threshold, by country and collection date, to review for the line list, with the closest first.',
  metadata: 'A short request from the lab liaison to the submitting laboratory or centre named in the isolates, asking for the missing collection dates, listing each run accession.',
  reopened: 'A short decision note for the outbreak lead: what the closed investigation\'s cluster gained, how close the new isolates are, and the question of whether to reopen.',
  retired: 'A short note for the outbreak lead: NCBI retired or merged the watched cluster, and the watch needs a new cluster accession.',
};

function taskFrom(payload) {
  const named = String(payload.task || '').trim().toUpperCase();
  if (KEY_RE.test(named)) return named;
  return investigationFrom({ context: payload.context });
}

function adfText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  return (node.content || []).map(adfText).join(node.type === 'paragraph' || node.type === 'listItem' ? '\n' : '');
}

// The evidence for one Cluster Watch task, for the agent to draft from.
export async function prepareTask(payload = {}, context = {}) {
  const asker = askerOf(payload, context);
  if (!asker) return NO_ASKER;
  const key = taskFrom(payload);
  if (!key) return { error: 'Say which task, for example OI-4.' };
  if (!(await visibleSummary(key, asker))) return { error: `${key} does not exist or you cannot see it.` };
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=summary,description,labels,parent,assignee,duedate,priority,status`);
  if (!res.ok) return { error: `Jira did not return ${key}.` };
  const f = (await res.json()).fields;
  const labels = f.labels || [];
  if (!labels.includes('cluster-watch') || !f.parent) return { error: `${key} is not a task Cluster Watch raised, so there is nothing to prepare.` };
  const kind = (labels.find((l) => l.startsWith('cw-') && l !== 'cw-draft-ready') || '').slice(3);
  const base = await siteUrl();
  const inv = f.parent.key;
  const watch = await getWatch(inv);
  const cached = watch ? await kvs.get(`cluster:${watch.pds.split('.')[0]}`) : null;
  const runs = [...new Set(adfText(f.description).match(/\b[SED]RR\d{5,}\b/g) || [])];
  let cluster = null;
  let isolates = [];
  if (cached) {
    const shaped = shapePanel(watch, cached);
    const byRun = new Map(shaped.members.map((m) => [m.run, m]));
    isolates = runs.map((r) => byRun.get(r)).filter(Boolean).map((m) => ({
      run: m.run, url: runUrl(m.run), country: m.country || 'not stated', type: m.type || 'not stated',
      source: m.source || 'not stated', collected: m.collected || 'missing', addedToNcbi: m.added ? longDate(m.added) : null,
      snpsToNearestIndex: m.snps, nearestIndex: m.nearest, submittingCentre: m.centre || 'not stated',
    }));
    cluster = {
      version: shaped.version, url: clusterUrl(shaped.version), organismGroup: groupOf(watch), serotype: shaped.serotype,
      isolates: shaped.members.length, countries: countBy(shaped.members, (m) => m.country),
      threshold: watch.n, withinThreshold: shaped.members.filter((m) => m.snps != null && m.snps <= watch.n).length,
      indexIsolates: watch.indexRuns,
    };
  }
  return {
    task: {
      key, url: `${base}/browse/${key}`, summary: f.summary, kind, ownerRole: KIND_ROLE[kind] || 'owner',
      owner: f.assignee ? f.assignee.displayName : 'no owner yet', due: f.duedate ? longDate(f.duedate) : 'none',
      priority: f.priority ? f.priority.name : null, status: f.status.name, draftAlreadyPosted: labels.includes('cw-draft-ready'),
    },
    investigation: { key: inv, url: `${base}/browse/${inv}`, summary: f.parent.fields.summary, events: (watch && watch.events) || [] },
    cluster,
    isolates,
    draftToWrite: KIND_DRAFT[kind] || 'A short note for the task owner, from the facts above.',
    rules: 'Use only these facts. Public isolate records only: no patient details. The owner reviews and sends; Cluster Watch never contacts anyone outside Jira.',
  };
}

const adfPara = (s) => {
  const lines = String(s).split('\n');
  const content = [];
  lines.forEach((l, i) => { if (i) content.push({ type: 'hardBreak' }); if (l) content.push({ type: 'text', text: l }); });
  return { type: 'paragraph', content };
};

// Saves the agent's draft on the task as a comment from Cluster Watch, for its owner to review.
export async function postDraft(payload = {}, context = {}) {
  const asker = askerOf(payload, context);
  if (!asker) return NO_ASKER;
  const key = taskFrom(payload);
  if (!key) return { error: 'Say which task, for example OI-4.' };
  if (!(await visibleSummary(key, asker))) return { error: `${key} does not exist or you cannot see it.` };
  // Plain text only: models sometimes wrap links in Markdown backticks or bold, which Jira would show literally.
  const draft = String(payload.draft || '').replace(/`/g, '').replace(/\*\*/g, '').trim().slice(0, 8000);
  if (!draft) return { error: 'There is no draft to post.' };
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=labels,description,parent`);
  if (!res.ok) return { error: `Jira did not return ${key}.` };
  const { labels = [], description, parent } = (await res.json()).fields;
  if (!labels.includes('cluster-watch')) return { error: `${key} is not a task Cluster Watch raised.` };
  // The model copies accessions and can swap digits (seen 18 Dec: ERR17360352 for ERR17360532), so a
  // draft naming a run the task does not list is refused and goes back to the agent to correct. The
  // investigation's index isolates may be named too: prepare-task gives each isolate's nearest one.
  const runsOf = (t) => [...new Set(String(t).match(/\b[SED]RR\d{5,}\b/g) || [])];
  const listed = runsOf(JSON.stringify(description || ''));
  const watch = parent ? await getWatch(parent.key) : null;
  const indexRuns = (watch && watch.indexRuns) || [];
  const unknown = runsOf(draft).filter((r) => !listed.includes(r) && !indexRuns.includes(r));
  if (unknown.length) {
    const index = indexRuns.length ? `, and its investigation's index isolates are ${indexRuns.join(', ')}` : '';
    return { error: `The draft names ${unknown.join(', ')}, which ${key} does not list. The task lists ${listed.join(', ') || 'no runs'}${index}. Correct the draft from those and post it again.` };
  }
  const body = {
    type: 'doc', version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Draft for the owner to review and send', marks: [{ type: 'strong' }] }, { type: 'text', text: ' (prepared by the Cluster Watch agent from NCBI\'s records):' }] },
      ...draft.split(/\n{2,}/).map(adfPara),
    ],
  };
  const posted = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/comment`, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ body }),
  });
  if (!posted.ok) return { error: `Jira refused the comment (${posted.status}).` };
  if (!labels.includes('cw-draft-ready')) {
    await api.asApp().requestJira(route`/rest/api/3/issue/${key}`, {
      method: 'PUT', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ update: { labels: [{ add: 'cw-draft-ready' }] } }),
    });
  }
  const base = await siteUrl();
  return { posted: true, task: key, url: `${base}/browse/${key}`, next: 'The owner reviews the draft on the task and sends it.' };
}
