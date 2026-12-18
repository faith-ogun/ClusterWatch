// The agent's draft is posted only if every run accession in it is one the task lists, or one of
// its investigation's index isolates.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fakeKvs } from './fakes.js';

const posts = [];
const runs = ['ERR16978937', 'ERR17360532'];
const description = { type: 'doc', version: 1, content: [{ type: 'bulletList', content: runs.map((r) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: r, marks: [{ type: 'link', attrs: { href: `https://www.ncbi.nlm.nih.gov/sra/${r}` } }] }] }] })) }] };
const reply = (body) => ({ ok: true, status: 200, json: async () => body });
const jira = async (path, init = {}) => {
  const p = String(path);
  if (init.method === 'POST' || init.method === 'PUT') { posts.push(p); return reply({}); }
  if (p.includes('/user/permission/search')) return reply([{ accountId: 'acct-0000000001' }]);
  if (p.includes('fields=summary,status')) return reply({ fields: { summary: 'First 5 isolates from Ireland', status: { name: 'To Do' } } });
  if (p.includes('fields=labels,description')) return reply({ fields: { labels: ['cluster-watch', 'cw-new-country'], description, parent: { key: 'OI-2' } } });
  if (p.includes('/serverInfo')) return reply({ baseUrl: 'https://example.atlassian.net' });
  return reply({});
};
const store = fakeKvs();
await store.set('watch:OI-2', { pds: 'PDS000253857', indexRuns: ['SRR36996647', 'SRR37043188'], n: 2 });
mock.module('@forge/kvs', { namedExports: { kvs: store, WhereConditions: {} } });
mock.module('@forge/api', { defaultExport: { asApp: () => ({ requestJira: jira }) }, namedExports: { route: (s, ...v) => s.reduce((a, x, i) => a + x + (i < v.length ? v[i] : ''), ''), fetch: () => {} } });
const { postDraft } = await import('../src/rovo/actions.js');
const context = { principal: { accountId: 'acct-0000000001' } };

test('a draft naming a run the task does not list is refused, and nothing is posted', async () => {
  const r = await postDraft({ task: 'OI-5', draft: 'Isolates: ERR16978937 and ERR17360352.' }, context);
  assert.match(r.error, /ERR17360352, which OI-5 does not list/);
  assert.match(r.error, /ERR16978937, ERR17360532, and its investigation's index isolates are SRR36996647, SRR37043188/);
  assert.deepEqual(posts, []);
});

test('a draft naming only the task\'s runs is posted', async () => {
  const r = await postDraft({ task: 'OI-5', draft: 'Isolates: ERR16978937 and ERR17360532.' }, context);
  assert.equal(r.posted, true);
  assert.ok(posts.some((p) => p.endsWith('/comment')));
});

test('a draft may name the investigation\'s index isolates', async () => {
  posts.length = 0;
  const r = await postDraft({ task: 'OI-5', draft: 'ERR16978937 is 0 SNPs from index isolate SRR36996647.' }, context);
  assert.equal(r.posted, true);
  assert.ok(posts.some((p) => p.endsWith('/comment')));
});
