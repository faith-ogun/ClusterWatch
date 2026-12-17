// Spike: proves the riskiest path on a real site before the build goes wide.
// 1. Fetch NCBI's release note and one cluster archive from inside a Forge function, timed.
// 2. Store a snapshot summary in the app's key-value store.
// 3. Create a Jira work item as the app (no user present), the way the scheduled check will.
// Each step reports its own result so one failure does not hide the others.

import { writeBrief } from './brief/publish.js';
import * as rovo from './rovo/actions.js';
import { demoBrief, demoCheck, demoClosed, demoInvestigation, demoLive, demoSpace, removeDemo } from './demo.js';
import { getSettings, tasksOf } from './settings.js';
import { DEMOS, pickIndexRuns } from './setup.js';
import { expand as expandMember, shapePanel } from './panel/shape.js';
import api, { fetch, route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { readClusterArchive } from './ncbi/archive.js';
import { indexStatus, readBack, writeClusterVersion, writeIsolates } from './graph.js';
import { seedInvestigation } from './setup.js';
import { allWatches, getWatch, loadCluster, setBaseline } from './panel/data.js';
import { backfillPriorities, checkInvestigation } from './watch/check.js';
import { fetchArchive, latestRelease, readDescriptor, readNewIsolates } from './ncbi/ftp.js';

const GROUP = 'Salmonella';

async function step(name, fn) {
  const t0 = Date.now();
  try {
    const out = await fn();
    return { step: name, ok: true, ms: Date.now() - t0, ...out };
  } catch (e) {
    return { step: name, ok: false, ms: Date.now() - t0, error: String(e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e) };
  }
}

export async function runSpike({ projectKey, pds = 'PDS000031160', withJira = true } = {}) {
  const results = [];
  let release = null;
  let cluster = null;
  let createdKey = null;

  results.push(await step('ncbi-latest-release', async () => {
    release = await latestRelease(fetch, GROUP);
    return { release, descriptor: await readDescriptor(fetch, GROUP, release) };
  }));

  results.push(await step('ncbi-new-isolates', async () => {
    const rows = await readNewIsolates(fetch, GROUP, release);
    const hit = rows.find((r) => r.PDS_acc && r.PDS_acc.startsWith(pds + '.'));
    return { rows: rows.length, watchedClusterInThisRelease: hit ? hit.PDS_acc : null };
  }));

  // Strathcona (about 4.3 MB) is the largest archive the app must read; a 52-member cluster is 27 KB.
  results.push(await step('ncbi-cluster-archive', async () => {
    const version = await findVersion(release, pds);
    const buf = await fetchArchive(fetch, GROUP, release, version);
    const t1 = Date.now();
    cluster = readClusterArchive(buf);
    return { version, bytes: buf.length, parseMs: Date.now() - t1, members: cluster.members.length };
  }));

  results.push(await step('kvs-write-read', async () => {
    const byCountry = {};
    for (const m of cluster.members) byCountry[m.country || 'not stated'] = (byCountry[m.country || 'not stated'] || 0) + 1;
    const summary = { pds: cluster.pds, release, members: cluster.members.length, byCountry, at: new Date().toISOString() };
    await kvs.set(`spike:${cluster.pds}`, summary);
    const back = await kvs.get(`spike:${cluster.pds}`);
    return { stored: JSON.stringify(summary).length, readBack: back && back.members === summary.members };
  }));

  if (withJira && projectKey) {
    results.push(await step('jira-create-as-app', async () => {
      const types = await api.asApp().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
      if (!types.ok) throw new Error(`createmeta HTTP ${types.status}: ${(await types.text()).slice(0, 200)}`);
      const list = (await types.json()).issueTypes || [];
      const type = list.find((t) => t.name === 'Task') || list.find((t) => !t.subtask);
      const res = await api.asApp().requestJira(route`/rest/api/3/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          fields: {
            project: { key: projectKey },
            issuetype: { id: type.id },
            summary: `Spike: ${cluster.pds} has ${cluster.members.length} isolates in NCBI release ${release}`,
          },
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`create HTTP ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
      createdKey = body.key;
      return { key: body.key, issueType: type.name };
    }));
  }

  results.push(await step('graph-write-and-read-back', async () => {
    const written = await writeClusterVersion({ cluster, release, organism: 'Salmonella', issueKeys: createdKey ? [createdKey] : [] });
    const back = await readBack(cluster.pds);
    return { written, readBack: back };
  }));

  return { at: new Date().toISOString(), results };
}

// The cluster's current version in a release, from that release's new-isolate list or, failing
// that, by asking NCBI's folder for the archive name. The listing of SNP_trees is large, so the
// spike tries the version the research found first and walks upwards.
async function findVersion(release, pds) {
  const known = { PDS000031160: 269, PDS000253857: 24, PDS000032257: 8 };
  for (let v = known[pds] || 1, tries = 0; tries < 15; v++, tries++) {
    const res = await fetch(`https://ftp.ncbi.nlm.nih.gov/pathogen/Results/${GROUP}/${release}/SNP_trees/${pds}.${v}.tar.gz`, { method: 'HEAD' });
    if (res.ok) return `${pds}.${v}`;
  }
  throw new Error(`no archive found for ${pds} in ${release}`);
}

// Web trigger: GET <url>?project=KEY runs the spike and returns its report as JSON.
export async function webSpike(request) {
  const q = request.queryParameters || {};
  const json = (out) => ({ statusCode: 200, headers: { 'Content-Type': ['application/json'] }, body: JSON.stringify(out, null, 2) });
  const action = q.action ? q.action[0] : null;
  const issue = q.issue ? q.issue[0] : null;
  if (action === 'seed' && q.project) return json(await seedInvestigation(q.project[0]).catch((e) => ({ error: String(e.message || e) })));
  // Test and demo controls: rewind what an investigation has been told about, or run its check now.
  if (action === 'rewind' && issue && q.asof) {
    const watch = await getWatch(issue);
    if (!watch) return json({ error: `no watch on ${issue}` });
    return json(await setBaseline(issue, await loadCluster(watch.pds), { asOf: q.asof[0] }));
  }
  if (action === 'peek' && issue) {
    const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issue}?fields=summary,duedate,assignee,labels,parent,issuetype,status`);
    const b = await res.json();
    return json(res.ok ? { key: b.key, type: b.fields.issuetype.name, summary: b.fields.summary, duedate: b.fields.duedate, assignee: b.fields.assignee && b.fields.assignee.displayName, labels: b.fields.labels, parent: b.fields.parent && b.fields.parent.key, status: b.fields.status.name } : { status: res.status, body: b });
  }
  if (action === 'rovo' && q.fn) {
    const fns = { list: rovo.listInvestigations, changes: rovo.investigationChanges, isolate: rovo.findIsolate };
    const f = fns[q.fn[0]];
    const arg = { investigation: issue || undefined, since: q.since ? q.since[0] : undefined, isolate: q.isolate ? q.isolate[0] : undefined };
    // Asks as a named person: ?as=lead uses the outbreak lead from settings, ?as=<accountId> anyone else.
    const as = q.as ? q.as[0] : null;
    const accountId = as === 'lead' ? (await getSettings()).roles.lead : as;
    return json(f ? await f(arg, { principal: { accountId } }).catch((e) => ({ error: String(e.message || e) })) : { error: 'fn is list, changes or isolate' });
  }
  // The demo loader end to end on a test space (for example OIT), then its removal.
  if (action === 'demo' && q.space) {
    const spaceKey = q.space[0];
    const accountId = (await getSettings()).roles.lead;
    const panelKey = 'ari:cloud:ecosystem::extension/46f13a2b-a586-4722-99d6-b9ce0cdcbccf/609d571c-e01e-4117-9d71-6bcc6853a7bb/static/cluster-watch-panel';
    const out = [];
    for (const [name, f] of [['space', demoSpace], ['investigation', demoInvestigation], ['check', demoCheck], ['brief', demoBrief], ['live', demoLive], ['closed', demoClosed]]) {
      const t0 = Date.now();
      try { const r = await f({ accountId, spaceKey, panelKey }); out.push({ step: name, ms: Date.now() - t0, ...r }); } catch (e) { out.push({ step: name, ms: Date.now() - t0, error: String(e.message || e) }); break; }
    }
    return json(out);
  }
  if (action === 'props' && issue) {
    const res = await api.asApp().requestJira(route`/rest/api/2/issue/${issue}/properties`);
    const keys = res.ok ? (await res.json()).keys.map((k) => k.key) : [];
    const values = {};
    for (const k of keys.filter((x) => x.includes('cluster-watch-panel'))) values[k] = await (await api.asApp().requestJira(route`/rest/api/2/issue/${issue}/properties/${encodeURIComponent(k)}`)).json();
    return json({ status: res.status, keys, values });
  }
  // Measured in Forge, on the site: how long each watched cluster takes to read from NCBI and
  // turn into the panel's numbers. Written up in the vault's results notes.
  if (action === 'measure') {
    const out = [];
    for (const demo of DEMOS) {
      if (q.fresh) await kvs.delete(`cluster:${demo.pds}`);
      const t0 = Date.now();
      try {
        const c = await loadCluster(demo.pds);
        const t1 = Date.now();
        const shaped = shapePanel({ pds: demo.pds, indexRuns: pickIndexRuns(demo, c), n: demo.n }, c);
        const countries = {};
        for (const m of shaped.members) countries[m.country || 'not stated'] = (countries[m.country || 'not stated'] || 0) + 1;
        const within = (n) => shaped.members.filter((m) => m.snps != null && m.snps <= n).length;
        out.push({
          case: demo.id, version: shaped.version, release: shaped.release, fromCache: c.fromCache,
          readMs: t1 - t0, shapeMs: Date.now() - t1, members: shaped.members.length,
          countries, within: { 0: within(0), 1: within(1), 2: within(2), 5: within(5) },
          latest: shaped.members.reduce((b, m) => (!b || (m.added || '') > (b.added || '') ? m : b), null),
        });
      } catch (e) {
        out.push({ case: demo.id, error: String(e.message || e) });
      }
    }
    return json({ at: new Date().toISOString(), out });
  }
  // Rewrites a cluster's graph documents with the investigations that watch it today, after a
  // test space has been removed. Raises no tasks.
  if (action === 'regraph' && q.issue) {
    const issueKey = q.issue[0];
    const watch = await getWatch(issueKey);
    if (!watch) return json({ error: `${issueKey} has no watch` });
    const cluster = await loadCluster(watch.pds);
    const watchers = (await allWatches()).filter((w) => w.watch.pds === watch.pds).map((w) => w.issueKey);
    const members = cluster.members.map(expandMember).map((m) => ({ ...m, isolation_source: m.source }));
    const version = await writeClusterVersion({ cluster: { pds: cluster.version, members }, release: cluster.release, organism: cluster.group || 'Salmonella', issueKeys: watchers });
    const isolates = await writeIsolates({ members, clusterVersion: cluster.version, organism: cluster.group || 'Salmonella', issueKeys: watchers });
    return json({ issueKey, version: cluster.version, watchers, cluster: version.objectId, isolates });
  }
  // Backfills priorities on tasks raised before the priority rule existed, by their cw- label.
  if (action === 'repriority' && q.issue) {
    const out = await backfillPriorities(q.issue[0]);
    return json(out);
  }
  if (action === 'exists' && q.issue) {
    const r = await api.asApp().requestJira(route`/rest/api/3/issue/${q.issue[0]}?fields=summary,status`);
    const b = await r.json().catch(() => ({}));
    return json({ issue: q.issue[0], status: r.status, summary: b.fields && b.fields.summary });
  }
  if (action === 'page' && q.id) {
    const r = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${q.id[0]}`);
    const b = await r.json().catch(() => ({}));
    return json({ page: q.id[0], status: r.status, title: b.title, pageStatus: b.status });
  }
  if (action === 'graphget' && q.id) return json(await readBack(q.id[0]).catch((e) => ({ error: String(e.message || e) })));
  if (action === 'graph' && q.id) return json(await indexStatus(q.id[0]).catch((e) => ({ error: String(e.message || e) })));
  if (action === 'tasks' && q.issue) return json(await tasksOf(q.issue[0]).catch((e) => ({ error: String(e.message || e) })));
  if (action === 'undemo' && q.space) return json(await removeDemo({ spaceKey: q.space[0] }).catch((e) => ({ error: String(e.message || e) })));
  if (action === 'brief' && issue) return json(await writeBrief(issue, { end: q.end ? q.end[0] : undefined }).catch((e) => ({ error: String(e.message || e) })));
  if (action === 'check' && issue) return json(await checkInvestigation(issue).catch((e) => ({ error: String(e.message || e) })));
  const projectKey = q.project ? q.project[0] : null;
  const pds = q.pds ? q.pds[0] : undefined;
  const report = await runSpike({ projectKey, pds });
  return { statusCode: 200, headers: { 'Content-Type': ['application/json'] }, body: JSON.stringify(report, null, 2) };
}

// Scheduled trigger: the same spike with no user present, writing its report to storage.
export async function scheduledSpike() {
  const projectKey = await kvs.get('spike:projectKey');
  const report = await runSpike({ projectKey });
  await kvs.set('spike:lastScheduledReport', report);
  return { statusCode: 200 };
}
