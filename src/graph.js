// The Teamwork Graph connector: every version of a watched cluster becomes an atlassian:document
// in the graph, associated with the Jira investigations that watch it, and kept after NCBI
// retires the version. Each member's run accession is a label and appears in the text, so Search
// and Rovo can answer "which investigations has this isolate touched?"

import { graph } from '@forge/teamwork-graph';
import { kvs } from '@forge/kvs';

const CONNECTION_KEY = 'graph:connectionId';

export async function validateConnection() {
  // Public data, no credentials: the only check is that NCBI answers, done by the watch itself.
  return { success: true };
}

export async function onConnectionChange(request) {
  if (request.action === 'DELETED') await kvs.delete(CONNECTION_KEY);
  else await kvs.set(CONNECTION_KEY, { connectionId: request.connectionId, name: request.name, at: new Date().toISOString() });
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

export async function writeClusterVersion(args) {
  const id = await connectionId();
  if (!id) throw new Error('No Teamwork Graph connection yet: an admin connects it under Atlassian Administration, Apps, Connected apps');
  const doc = clusterVersionDocument(args);
  const res = await graph.setObjects({ objects: [doc], connectionId: id });
  // setObjects answers 200 and reports a rejected object in the body, so the caller is told here
  // rather than believing a version was kept that the graph never stored.
  if (res && res.success === false) throw new Error(`The graph refused ${doc.id}: ${res.error || 'no reason given'}`);
  return { connectionId: id, objectId: doc.id, response: res };
}

// One document per isolate, so Rovo Search finds a run accession on its own and the graph can
// answer "which investigations has this isolate touched?" without the app's own store. Isolates
// are written as they arrive (the connector declares incremental sync), never the whole cluster
// at once: a cluster of 621 would be 621 writes on every check.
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

const CHUNK = 20;
const MOST_PER_CHECK = 120;

// Writes isolates into the graph in chunks the graph accepts. Newest first, so the cap keeps
// what a team is most likely to search for.
export async function writeIsolates({ members, clusterVersion, organism, issueKeys }) {
  const id = await connectionId();
  if (!id) throw new Error('No Teamwork Graph connection yet');
  const take = members
    .slice()
    .sort((a, b) => String(b.target_creation_date || '').localeCompare(String(a.target_creation_date || '')))
    .slice(0, MOST_PER_CHECK);
  let written = 0;
  for (let i = 0; i < take.length; i += CHUNK) {
    const objects = take.slice(i, i + CHUNK).map((member) => isolateDocument({ member, clusterVersion, organism, issueKeys }));
    const res = await graph.setObjects({ objects, connectionId: id });
    if (res && res.success === false) console.log(JSON.stringify({ graph: 'isolates refused', error: res.error, first: objects[0].id }));
    written += objects.length;
  }
  return { written, skipped: members.length - take.length };
}

// Whether the graph has finished indexing an object, so the panel can say whether Rovo can
// already find it. Atlassian documents no indexing time, so the panel shows the status itself.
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
  return graph.getObjectByExternalId({ externalId, objectType: 'atlassian:document', connectionId: id });
}
