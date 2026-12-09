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
    associations: issueKeys.length ? { set: [{ associationType: 'issueIdOrKeys', values: issueKeys }] } : undefined,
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
  return { connectionId: id, objectId: doc.id, response: res };
}

export async function readBack(externalId) {
  const id = await connectionId();
  return graph.getObjectByExternalId({ externalId, objectType: 'atlassian:document', connectionId: id });
}
