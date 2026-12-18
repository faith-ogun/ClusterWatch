// What the Jira panel shows: the investigation's watch (cluster, index isolates, N) and the
// cluster's current version from NCBI, with every member's SNP distance to the nearest index
// isolate. Cluster versions are cached per NCBI release in the app's key-value store, so the
// panel reads NCBI at most once per release per cluster.

import { fetch } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { readClusterArchive } from '../ncbi/archive.js';
import { fetchArchive, findClusterVersion, latestRelease, listGroups, readDescriptor } from '../ncbi/ftp.js';
import { compact, shapePanel } from './shape.js';

// NCBI publishes one folder per organism group under Results/. A watch carries its own group;
// watches saved before groups were a choice have none, and are Salmonella.
export const GROUP = 'Salmonella';
export const groupOf = (watch) => (watch && watch.group) || GROUP;
const GROUPS_KEY = 'ncbi:groups';
const GROUPS_FOR_A_DAY = 24 * 60 * 60 * 1000;
// Shown if NCBI's listing cannot be read: the groups behind most food and hospital outbreak work.
// The real list comes from NCBI and holds about 130.
export const COMMON_GROUPS = [
  'Salmonella', 'Escherichia_coli_Shigella', 'Listeria', 'Campylobacter', 'Klebsiella',
  'Acinetobacter', 'Enterococcus_faecium', 'Staphylococcus_aureus', 'Vibrio_parahaemolyticus',
  'Clostridioides_difficile', 'Cronobacter', 'Mycobacterium_tuberculosis', 'Pseudomonas_aeruginosa',
];

// Every organism group NCBI publishes, cached for a day so the watch form is instant.
export async function organismGroups() {
  const cached = await kvs.get(GROUPS_KEY);
  if (cached && cached.groups.length && Date.parse(cached.at) > Date.now() - GROUPS_FOR_A_DAY) return { groups: cached.groups, from: 'cache' };
  try {
    const groups = await listGroups(fetch);
    if (!groups.length) throw new Error('NCBI listed no organism groups');
    await kvs.set(GROUPS_KEY, { groups, at: new Date().toISOString() });
    return { groups, from: 'ncbi' };
  } catch (e) {
    console.log(JSON.stringify({ groups: 'listing failed', error: String(e.message || e) }));
    return { groups: cached ? cached.groups : COMMON_GROUPS, from: cached ? 'cache' : 'built-in', error: String(e.message || e) };
  }
}
const PDS_RE = /^PDS\d{9}(\.\d+)?$/;
const RUN_RE = /^[SED]RR\d{6,}$/;

export const watchKey = (issueKey) => `watch:${issueKey}`;
// The members an investigation has already been told about, so the check raises tasks only for
// what is new. Set when the watch is saved; asOf (YYYY-MM-DD) rewinds it for tests and demos.
export const seenKey = (issueKey) => `seen:${issueKey}`;

// The investigation's memory: every isolate it has seen arrive or leave, by cluster version, kept
// after NCBI retires the version. The Rovo agent reads it to say which investigations an isolate touched.
export const historyKey = (issueKey) => `history:${issueKey}`;
const HISTORY_LIMIT = 120;
const brief = (m) => ({ r: m.r, t: m.t, b: m.b, c: m.c, ad: m.ad });
export async function recordHistory(issueKey, entry) {
  const list = (await kvs.get(historyKey(issueKey))) || [];
  list.push({ ...entry, added: (entry.added || []).map(brief) });
  await kvs.set(historyKey(issueKey), list.slice(-HISTORY_LIMIT));
}

export async function setBaseline(issueKey, cluster, { asOf } = {}) {
  const members = asOf ? cluster.members.filter((m) => m.ad && m.ad <= asOf) : cluster.members;
  const seen = { version: asOf ? null : cluster.version, release: cluster.release, asOf: asOf || null, targets: members.map((m) => m.t), at: new Date().toISOString() };
  await kvs.set(seenKey(issueKey), seen);
  await recordHistory(issueKey, { kind: 'baseline', version: cluster.version, release: cluster.release, asOf: asOf || null, at: seen.at, added: members, removed: [] });
  return { version: seen.version, asOf: seen.asOf, members: seen.targets.length };
}
export const clusterKey = (base) => `cluster:${base}`;

// Every investigation's watch, read from the store in pages of 100.
export async function allWatches() {
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith('watch:')).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    out.push(...page.results.map((r) => ({ issueKey: r.key.slice('watch:'.length), watch: r.value })));
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

export async function getWatch(issueKey) {
  return (await kvs.get(watchKey(issueKey))) || null;
}

// The current version of a cluster, from the cache when it is from the latest release.
export async function loadCluster(pds, { versionHint, group = GROUP } = {}) {
  const base = pds.split('.')[0];
  const release = await latestRelease(fetch, group);
  const stored = await kvs.get(clusterKey(base));
  // A cached cluster read under another organism group is not this cluster: ignore it.
  const cached = stored && (stored.group || GROUP) === group ? stored : null;
  if (cached && cached.release === release) return { ...cached, fromCache: true };
  const knownVersion = cached ? Number(cached.version.split('.')[1]) : null;
  const hint = knownVersion || versionHint || Number(pds.split('.')[1]) || 1;
  const version = await findClusterVersion(fetch, group, release, base, hint);
  const raw = readClusterArchive(await fetchArchive(fetch, group, release, version));
  const descriptor = await readDescriptor(fetch, group, release).catch(() => null);
  const entry = {
    base, version, release, group, fetchedAt: new Date().toISOString(),
    clustersPublished: descriptor ? descriptor.clustersPublished : null,
    newick: raw.newick, members: raw.members.map(compact),
  };
  await kvs.set(clusterKey(base), entry);
  return { ...entry, fromCache: false };
}

// The cluster as one named release held it, for a check that has releases to catch up on. Read
// from that release's own folder and not cached: the cache holds the current version only.
export async function loadClusterAt(pds, release, { group = GROUP, versionHint } = {}) {
  const base = pds.split('.')[0];
  const version = await findClusterVersion(fetch, group, release, base, versionHint || Number(pds.split('.')[1]) || 1);
  const raw = readClusterArchive(await fetchArchive(fetch, group, release, version));
  return {
    base, version, release, group, fetchedAt: new Date().toISOString(), clustersPublished: null,
    newick: raw.newick, members: raw.members.map(compact),
  };
}

// What an investigation has already been told about, for the engine's release walk.
export async function getSeen(issueKey) {
  return (await kvs.get(seenKey(issueKey))) || null;
}

function parseRuns(input) {
  const list = Array.isArray(input) ? input : String(input || '').split(/[\s,;]+/);
  return [...new Set(list.map((r) => String(r).trim().toUpperCase()).filter(Boolean))];
}

// The investigation's public milestones (an EpiPulse report, a joint assessment), shown on the
// replay beside the cluster's own changes, each with where its date comes from. Dates as YYYY-MM-DD; at most ten.
function cleanEvents(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((e) => e && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && typeof e.label === 'string' && e.label.trim())
    .slice(0, 10)
    .map((e) => ({ date: e.date, label: e.label.trim().slice(0, 200), ...(typeof e.source === 'string' && e.source.trim() ? { source: e.source.trim().slice(0, 200) } : {}) }));
}

// Checks the watch against NCBI before saving it, so a typo never becomes a silent watch.
export async function saveWatch(issueKey, input) {
  const pds = String(input.pds || '').trim().toUpperCase();
  if (!PDS_RE.test(pds)) return { ok: false, error: 'Enter a cluster accession such as PDS000253857 or PDS000253857.24.' };
  const previous = await getWatch(issueKey);
  // The organism group is the folder NCBI publishes the cluster under. A watch saved before the
  // group was a choice keeps Salmonella, which is what it was watching.
  const asked = String(input.group || (previous && previous.group) || GROUP).trim().replace(/\s+/g, '_');
  const { groups } = await organismGroups();
  const group = groups.find((g) => g.toLowerCase() === asked.toLowerCase()) || (asked === GROUP ? GROUP : null);
  if (!group) return { ok: false, error: `NCBI does not publish an organism group called ${asked}. Choose one from the list.` };
  const indexRuns = parseRuns(input.indexRuns);
  if (!indexRuns.length) return { ok: false, error: 'Enter at least one index isolate run, such as SRR36996647.' };
  const bad = indexRuns.filter((r) => !RUN_RE.test(r));
  if (bad.length) return { ok: false, error: `These are not run accessions: ${bad.join(', ')}.` };
  const n = Number(input.n);
  if (!Number.isInteger(n) || n < 0 || n > 50) return { ok: false, error: 'The SNP threshold must be a whole number from 0 to 50.' };

  let cluster;
  try {
    cluster = await loadCluster(pds, { group });
  } catch (e) {
    return { ok: false, error: `NCBI could not confirm ${pds} in ${group}: ${e.message}` };
  }
  const runs = new Set(cluster.members.map((m) => m.r));
  const missing = indexRuns.filter((r) => !runs.has(r));
  if (missing.length) return { ok: false, error: `Not members of ${cluster.version}: ${missing.join(', ')}.` };

  const events = cleanEvents(input.events !== undefined ? input.events : previous?.events);
  // Saving the same cluster again (a demo reload, a new threshold) keeps the day watching began.
  const since = previous && previous.pds === cluster.base && previous.since ? previous.since : new Date().toISOString();
  const watch = { pds: cluster.base, indexRuns, n, group, events, since };
  await kvs.set(watchKey(issueKey), watch);
  if (!previous || previous.pds !== watch.pds || !(await kvs.get(seenKey(issueKey)))) await setBaseline(issueKey, cluster);
  return { ok: true, watch };
}

// Everything the panel needs in one call. If NCBI cannot be reached, the last cached version is
// shown with a note saying so.
export async function getPanel(issueKey) {
  const watch = await getWatch(issueKey);
  if (!watch) return { watch: null };
  let cluster;
  let stale = null;
  let retired = false;
  try {
    cluster = await loadCluster(watch.pds, { group: groupOf(watch) });
  } catch (e) {
    cluster = await kvs.get(clusterKey(watch.pds));
    stale = e.message;
    retired = e.code === 'cluster-missing';
    if (!cluster) return { watch, retired, error: retired ? e.message : `NCBI could not be reached: ${e.message}` };
  }
  return { watch, stale, retired, cluster: shapePanel(watch, cluster) };
}
