// The Teamwork Graph connector: every version of a watched cluster becomes an atlassian:document
// in the graph, associated with the Jira investigations that watch it, and kept after NCBI
// retires the version. Each member's run accession is a label and appears in the text, so Search
// and Rovo can answer "which investigations has this isolate touched?"

import { graph } from '@forge/teamwork-graph';
import { kvs } from '@forge/kvs';
import { allWatches, clusterKey, getWatch, groupOf, historyKey, loadCluster, seenKey } from './panel/data.js';
import { expand } from './panel/shape.js';

const CONNECTION_KEY = 'graph:connectionId';

export async function onConnectionChange(request) {
  if (request.action === 'DELETED') await kvs.delete(CONNECTION_KEY);
  else {
    await kvs.set(CONNECTION_KEY, { connectionId: request.connectionId, name: request.name, at: new Date().toISOString() });
    // Publish what is already watched straight away; the five-minute sync finishes the rest.
    await syncAll({ deadline: Date.now() + 15000 }).catch((e) => console.log(JSON.stringify({ graph: 'sync on connect failed', error: String(e.message || e) })));
  }
  return { success: true, message: `Connection ${request.action}` };
}

export async function connectionId() {
  const c = await kvs.get(CONNECTION_KEY);
  return c ? c.connectionId : null;
}

const browserUrl = (pdsWithVersion) => `https://www.ncbi.nlm.nih.gov/pathogens/isolates/#erd_group:${pdsWithVersion}`;

export function clusterVersionDocument({ cluster, release, organism, issueKeys, sequence }) {
  const now = new Date().toISOString();
  const byCountry = {};
  for (const m of cluster.members) byCountry[m.country || 'not stated'] = (byCountry[m.country || 'not stated'] || 0) + 1;
  const countries = Object.entries(byCountry).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', ');
  const lines = cluster.members
    .slice()
    .sort((a, b) => (a.target_creation_date || '').localeCompare(b.target_creation_date || ''))
    .map((m) => [m.Run || m.asm_acc || m.target_acc, m.country || 'country not stated', m.target_creation_date || '', m.epi_type || '', m.isolation_source || ''].join(' | '));
  const text = [
    `NCBI Pathogen Detection SNP cluster ${cluster.pds} (${organism}), as published in release ${release}.`,
    `${cluster.members.length} isolates: ${countries}.`,
    issueKeys.length ? `Watched by investigations ${issueKeys.join(', ')}.` : '',
    'Members (run | country | added to NCBI | type | source):',
    ...lines,
  ].filter(Boolean).join('\n');
  return {
    schemaVersion: '1.0',
    id: cluster.pds,
    updateSequenceNumber: sequence || Date.now(),
    displayName: `${cluster.pds} · ${organism} · ${cluster.members.length} isolates`,
    description: `SNP cluster version ${cluster.pds} in NCBI release ${release}: ${countries}.`,
    url: browserUrl(cluster.pds),
    createdAt: now,
    lastUpdatedAt: now,
    permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
    associations: issueKeys.length ? { lastUpdatedAt: now, set: [{ associationType: 'issueIdOrKeys', values: issueKeys }] } : undefined,
    'atlassian:document': {
      type: { category: 'DOCUMENT' },
      content: { mimeType: 'text/plain', text },
      labels: [cluster.pds.split('.')[0], ...cluster.members.map((m) => m.Run).filter(Boolean)].slice(0, 100),
    },
  };
}

// One document per isolate, so Rovo Search finds a run accession on its own and the graph can
// answer "which investigations has this isolate touched?" without the app's own store.
export function isolateDocument({ member, clusterVersion, organism, issueKeys }) {
  const now = new Date().toISOString();
  const run = member.Run || member.asm_acc || member.target_acc;
  const country = member.country || 'country not stated';
  const type = [member.epi_type, member.isolation_source].filter(Boolean).join(', ');
  const text = [
    `${run} is an isolate of ${organism} in NCBI Pathogen Detection SNP cluster ${clusterVersion}.`,
    `Reported from ${country}${type ? `, ${type}` : ''}.`,
    `Added to NCBI ${member.target_creation_date || 'date not stated'}; collected ${member.collection_date || 'date not stated'}.`,
    member.sra_center ? `Submitted by ${member.sra_center}.` : '',
    issueKeys.length ? `Investigations watching this cluster: ${issueKeys.join(', ')}.` : '',
  ].filter(Boolean).join('\n');
  return {
    schemaVersion: '1.0',
    id: run,
    updateSequenceNumber: Date.now(),
    displayName: `${run} · ${country} · ${clusterVersion}`,
    description: `Isolate ${run} of ${organism}, ${country}, in cluster ${clusterVersion}.`,
    url: `https://www.ncbi.nlm.nih.gov/sra/${run}`,
    createdAt: now,
    lastUpdatedAt: now,
    permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
    associations: issueKeys.length ? { lastUpdatedAt: now, set: [{ associationType: 'issueIdOrKeys', values: issueKeys }] } : undefined,
    'atlassian:document': {
      type: { category: 'DOCUMENT' },
      content: { mimeType: 'text/plain', text },
      labels: [run, clusterVersion.split('.')[0], member.country, member.epi_type].filter(Boolean).slice(0, 10),
    },
  };
}

// ------------------------------------------------------------------ sync
// Publishing to the graph runs apart from monitoring: whatever a watched cluster has not yet
// published (its current version, then its isolates) goes in when the connector is connected,
// when a watch is saved, on every check, when the demo is reloaded, from the Settings button and
// every five minutes until nothing is left. An object counts as kept only when the graph lists it
// as accepted; refused ones are recorded with the graph's reason and tried again.

const CHUNK = 20;
const RETRIES = 3;
const stateKey = (base) => `graph:${base}`;
const docId = (m) => m.Run || m.asm_acc || m.target_acc;

// setObjects answers 200 even when it refuses objects, so the lists in its body decide.
export function tally(res, ids) {
  if (!res || res.success === false) return { accepted: [], rejected: [], error: (res && res.error) || 'the graph did not answer' };
  const idOf = (entityId) => Object.values(entityId || {}).find((v) => ids.includes(v));
  return {
    accepted: (res.results?.accepted || []).map((a) => idOf(a.entityId)).filter(Boolean),
    rejected: (res.results?.rejected || []).map((r) => ({ id: idOf(r.key?.entityId), error: (r.errors || []).map((e) => e.message).join('; ') || 'no reason given' })).filter((r) => r.id),
  };
}

// What the panel and the Settings page show from a cluster's sync record.
export function summary(s) {
  const refused = Object.entries(s.rejected || {}).map(([id, r]) => ({ id, ...r }));
  return {
    connected: true, version: s.version, total: s.total, accepted: s.accepted.length,
    clusterAccepted: s.versions.some((v) => v.version === s.version), clusterError: s.clusterError || null,
    refused, pending: s.total - s.accepted.length, done: !!s.done, error: s.error || null, at: s.at,
  };
}

// One cluster: the current version's document if the graph has not accepted it, then pending
// isolates, `first` ones first and then newest first, 20 at a time until the deadline.
export async function syncCluster(cluster, { issueKeys, first = [], deadline = Date.now() + 20000, retry = false }) {
  const id = await connectionId();
  if (!id) return { connected: false };
  const links = [...new Set(issueKeys)].sort().join(',');
  const saved = await kvs.get(stateKey(cluster.base));
  // A new connection, or another investigation watching the cluster, means every document is written again.
  const s = saved && saved.connectionId === id && saved.links === links ? saved : { connectionId: id, links, versions: [], accepted: [], rejected: {} };
  const keys = links.split(',');
  const organism = String(cluster.group || 'Salmonella').replace(/_/g, ' ');
  const members = cluster.members.map((c) => ({ ...expand(c), isolation_source: c.s }));
  const send = async (objects) => {
    try {
      return tally(await graph.setObjects({ objects, connectionId: id }), objects.map((o) => o.id));
    } catch (e) {
      return { accepted: [], rejected: [], error: String(e.message || e) };
    }
  };
  s.version = cluster.version;
  s.total = members.length;
  s.error = null;

  if (!s.versions.some((v) => v.version === cluster.version)) {
    const t = await send([clusterVersionDocument({ cluster: { pds: cluster.version, members }, release: cluster.release, organism, issueKeys: keys })]);
    if (t.accepted.length) {
      s.versions = [...s.versions, { version: cluster.version, release: cluster.release, at: new Date().toISOString(), isolates: members.length }].slice(-50);
      s.clusterError = null;
    } else s.clusterError = t.error || (t.rejected[0] && t.rejected[0].error) || 'not listed as accepted';
  }

  const done = new Set(s.accepted);
  const rank = new Map(first.map((r, i) => [r, i]));
  const pending = members
    .filter((m) => !done.has(docId(m)) && (retry || !s.rejected[docId(m)] || s.rejected[docId(m)].tries < RETRIES))
    .sort((a, b) => (rank.get(a.Run) ?? 1e9) - (rank.get(b.Run) ?? 1e9) || String(b.target_creation_date || '').localeCompare(String(a.target_creation_date || '')));
  for (let i = 0; i < pending.length && Date.now() < deadline; i += CHUNK) {
    const t = await send(pending.slice(i, i + CHUNK).map((member) => isolateDocument({ member, clusterVersion: cluster.version, organism, issueKeys: keys })));
    for (const a of t.accepted) done.add(a);
    for (const r of t.rejected) s.rejected[r.id] = { error: r.error.slice(0, 200), tries: ((s.rejected[r.id] || {}).tries || 0) + 1 };
    // A failed call (not a refused object) stops this run; the next sync carries on from here.
    if (t.error) { s.error = t.error; break; }
  }

  const ids = members.map(docId);
  s.accepted = ids.filter((k) => done.has(k));
  s.rejected = Object.fromEntries(Object.entries(s.rejected).filter(([k]) => ids.includes(k) && !done.has(k)));
  const givenUp = Object.values(s.rejected).filter((r) => r.tries >= RETRIES).length;
  s.done = !s.clusterError && s.accepted.length + givenUp >= s.total;
  s.at = new Date().toISOString();
  await kvs.set(stateKey(cluster.base), s);
  console.log(JSON.stringify({ graph: 'sync', cluster: cluster.version, accepted: s.accepted.length, total: s.total, refused: Object.keys(s.rejected).length, clusterError: s.clusterError, error: s.error }));
  return summary(s);
}

// Index isolates first, then the isolates that raised tasks (latest change first): what a team searches for.
async function firstRuns(watches) {
  const runs = [];
  for (const { issueKey, watch } of watches) {
    runs.push(...watch.indexRuns);
    const history = (await kvs.get(historyKey(issueKey))) || [];
    for (const h of history.slice().reverse()) if ((h.tasks || []).length) runs.push(...(h.added || []).map((m) => m.r).filter(Boolean));
  }
  return [...new Set(runs)];
}

async function syncGroup(pds, watches, { cluster, deadline, retry }) {
  try {
    const c = cluster || (await kvs.get(clusterKey(pds))) || (await loadCluster(pds, { group: groupOf(watches[0] && watches[0].watch) }));
    return await syncCluster(c, { issueKeys: watches.map((w) => w.issueKey), first: await firstRuns(watches), deadline, retry });
  } catch (e) {
    const error = String(e.message || e);
    console.log(JSON.stringify({ graph: 'sync failed', pds, error }));
    return { connected: true, version: pds, error };
  }
}

// One investigation's cluster, linked to every investigation that watches it. Never throws.
export async function syncWatch(issueKey, { cluster, deadline, retry } = {}) {
  if (!(await connectionId())) return { connected: false };
  const all = await allWatches();
  const own = all.find((w) => w.issueKey === issueKey);
  if (!own) return { connected: true, error: 'no watch' };
  return syncGroup(own.watch.pds, all.filter((w) => w.watch.pds === own.watch.pds), { cluster, deadline, retry });
}

// Every watched cluster, until the deadline. unfinished skips clusters with nothing left to publish.
export async function syncAll({ deadline = Date.now() + 20000, retry = false, unfinished = false } = {}) {
  const id = await connectionId();
  if (!id) return { connected: false, clusters: [] };
  const groups = {};
  for (const w of await allWatches()) (groups[w.watch.pds] ||= []).push(w);
  const clusters = [];
  for (const [pds, watches] of Object.entries(groups)) {
    const s = await kvs.get(stateKey(pds));
    const current = s && s.connectionId === id && s.links === watches.map((w) => w.issueKey).sort().join(',');
    if (Date.now() >= deadline || (unfinished && current && s.done)) {
      if (current) clusters.push(summary(s));
      continue;
    }
    clusters.push(await syncGroup(pds, watches, { deadline, retry }));
  }
  return { connected: true, clusters };
}

// The five-minute trigger: finishes whatever earlier calls left, then stops.
export const scheduledSync = () => syncAll({ deadline: Date.now() + 240000, unfinished: true });

// The sync record for one investigation's cluster, without writing anything.
export async function syncState(pds) {
  const id = await connectionId();
  const s = id ? await kvs.get(stateKey(pds)) : null;
  return s && s.connectionId === id ? s : null;
}

// ------------------------------------------------------------------ reading back

// Whether the graph has finished indexing an object, so the panel can say whether Rovo can
// already find it: INDEXED, NOT_INDEXED, UNKNOWN or UNSUPPORTED_ENTITY.
export async function indexStatus(externalId) {
  const id = await connectionId();
  if (!id) return { connected: false };
  try {
    const res = await graph.getObjectIndexStatusByExternalId({ externalId, objectType: 'atlassian:document', connectionId: id });
    return res && res.success
      ? { connected: true, status: res.status, checkedAt: res.checkedAt, lastIndexed: res.lastIndexedModifiedDate || null }
      : { connected: true, error: (res && res.error) || 'no answer' };
  } catch (e) {
    return { connected: true, error: String(e.message || e) };
  }
}

export async function readBack(externalId) {
  const id = await connectionId();
  if (!id) return { connected: false };
  return readWith(id, externalId);
}

async function readWith(id, externalId) {
  try {
    const res = await graph.getObjectByExternalId({ externalId, objectType: 'atlassian:document', connectionId: id });
    if (!res || !res.success) return { connected: true, error: (res && res.error) || 'no answer' };
    const o = res.object;
    if (!o) return { connected: true, found: false };
    // The graph answers with the document flattened: content.text, lastUpdated, associations. A
    // large document's text is kept apart (content.pointer, seen 18 Dec 2026) and not returned,
    // so its isolate count comes from its name, "PDS000031160.271 · Salmonella · 623 isolates".
    const text = (o.content && o.content.text) || '';
    const linked = (o.associations || []).filter((a) => a.associationType === 'issueIdOrKeys').flatMap((a) => a.values || []);
    return {
      connected: true, found: true, displayName: o.displayName, description: o.description, updatedAt: o.lastUpdated || null,
      // The isolates a cluster version's document lists, one per member line: "run | country | ...".
      runs: text ? [...text.matchAll(/^([A-Z]{2,}[0-9._]+) \|/gm)].map((m) => m[1]) : null,
      isolates: Number((/(\d+) isolates?$/.exec(o.displayName || '') || [])[1]) || null,
      investigations: [...new Set(linked)],
    };
  } catch (e) {
    return { connected: true, error: String(e.message || e) };
  }
}

// For the panel: this investigation's cluster as the graph holds it, the cluster version's
// document and up to four index isolates each asked for their own index status.
export async function graphStatus(issueKey) {
  if (!(await connectionId())) return { connected: false };
  const watch = await getWatch(issueKey);
  const s = watch ? await syncState(watch.pds) : null;
  if (!s) return { connected: true, synced: false };
  const sum = summary(s);
  const runs = watch.indexRuns.slice(0, 4);
  const ask = (id, accepted) => (accepted ? indexStatus(id) : { status: 'NOT_WRITTEN' });
  const [cluster, ...isolates] = await Promise.all([ask(s.version, sum.clusterAccepted), ...runs.map((r) => ask(r, s.accepted.includes(r)))]);
  return { ...sum, refused: sum.refused.slice(0, 3), refusedCount: sum.refused.length, cluster, indexIsolates: runs.map((run, i) => ({ run, ...isolates[i] })), checkedAt: new Date().toISOString() };
}

// The Memory tab reads back every distinct version in the record (at most 120 entries), newest
// first and eight at a time, so even a full record stays well inside the panel's 25-second limit.
// A version not yet asked when READ_FOR runs out is marked as not read back, never as missing.
const READ_AT_ONCE = 8;
const READ_FOR = 15000;

export async function readAll(ids, { deadline = Date.now() + READ_FOR, atOnce = READ_AT_ONCE } = {}) {
  const id = await connectionId();
  if (!id) return {};
  const out = {};
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const v = ids[next++];
      out[v] = Date.now() < deadline ? await readWith(id, v) : { connected: true, asked: false };
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, ids.length) }, worker));
  return out;
}

// The Memory tab: every version this investigation has seen, from its own record, with each
// version's document read back from the graph.
export async function memory(issueKey, { deadline } = {}) {
  let history = (await kvs.get(historyKey(issueKey))) || [];
  // A watch older than its record still has the version it last checked.
  const seen = history.length ? null : await kvs.get(seenKey(issueKey));
  if (seen && seen.version) history = [{ kind: 'seen', version: seen.version, release: seen.release, at: seen.at, added: seen.targets.map((t) => ({ t })) }];
  const connected = !!(await connectionId());
  const copies = connected ? await readAll([...new Set(history.map((h) => h.version))].reverse(), { deadline }) : {};
  return {
    connected, copies,
    entries: history.map((h) => ({
      kind: h.kind, version: h.version, release: h.release, asOf: h.asOf || null, at: h.at, tasks: h.tasks || [], removed: h.removed || [],
      added: (h.added || []).map((m) => ({ r: m.r, t: m.t, c: m.c })),
    })),
  };
}
