// The app's settings: who owns each kind of task (one person per role) and the default SNP
// threshold for new watches. Saving the roles also assigns the open Cluster Watch tasks that
// nobody owns yet, so a team that sets up its people after the first changes loses nothing.

import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';

export const ROLES = [
  { key: 'lead', name: 'Outbreak lead', does: 'Decides whether a closed investigation reopens' },
  { key: 'epi', name: 'Epidemiologist', does: 'Reviews new isolates close to the index isolates' },
  { key: 'liaison', name: 'International liaison', does: 'Contacts other countries when their isolates join' },
  { key: 'food', name: 'Food safety lead', does: 'Follows up food and environmental isolates' },
  { key: 'lab', name: 'Lab liaison', does: 'Chases missing collection dates with submitting labs' },
];
const ROLE_OF_KIND = { reopened: 'lead', retired: 'lead', growth: 'epi', 'new-country': 'liaison', 'first-non-clinical': 'food', metadata: 'lab' };
const KEY = 'settings';
const ACCOUNT_RE = /^[A-Za-z0-9:_-]{10,128}$/;

export async function getSettings() {
  const s = (await kvs.get(KEY)) || {};
  return { roles: s.roles || {}, names: s.names || {}, n: Number.isInteger(s.n) ? s.n : 2 };
}

export async function saveSettings(input) {
  const roles = {};
  const names = {};
  for (const r of ROLES) {
    const v = input.roles && input.roles[r.key];
    if (v && v.id && ACCOUNT_RE.test(v.id)) { roles[r.key] = v.id; names[r.key] = String(v.name || '').slice(0, 120); }
  }
  const n = Number(input.n);
  if (!Number.isInteger(n) || n < 0 || n > 50) return { ok: false, error: 'The SNP threshold must be a whole number from 0 to 50.' };
  await kvs.set(KEY, { roles, names, n, at: new Date().toISOString() });
  const assigned = await assignOpenTasks(roles).catch((e) => ({ error: String(e.message || e) }));
  return { ok: true, settings: { roles, names, n }, assigned };
}

// Open Cluster Watch tasks with nobody assigned, each given to the person for its role.
async function assignOpenTasks(roles) {
  const jql = 'labels = cluster-watch AND assignee IS EMPTY AND statusCategory != Done ORDER BY created ASC';
  const res = await api.asApp().requestJira(route`/rest/api/3/search/jql?jql=${jql}&fields=labels&maxResults=100`);
  if (!res.ok) throw new Error(`search HTTP ${res.status}`);
  const { issues = [] } = await res.json();
  const done = [];
  for (const issue of issues) {
    const kindLabel = (issue.fields.labels || []).find((l) => l.startsWith('cw-') && l !== 'cw-draft-ready');
    const role = kindLabel ? ROLE_OF_KIND[kindLabel.slice(3)] : null;
    const accountId = role ? roles[role] : null;
    if (!accountId) continue;
    const put = await api.asApp().requestJira(route`/rest/api/3/issue/${issue.key}/assignee`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId }),
    });
    done.push({ key: issue.key, ok: put.ok, status: put.status });
  }
  return done;
}

// The investigation's Cluster Watch tasks, for the panel: Jira's subtask view hides due dates.
export async function tasksOf(issueKey) {
  const jql = `parent = "${issueKey}" AND labels = cluster-watch ORDER BY created ASC`;
  const res = await api.asApp().requestJira(route`/rest/api/3/search/jql?jql=${jql}&fields=summary,status,duedate,assignee,labels,priority,description&maxResults=100`);
  if (!res.ok) return [];
  const { issues = [] } = await res.json();
  return issues.map((i) => ({
    key: i.key, summary: i.fields.summary, status: i.fields.status.name, done: i.fields.status.statusCategory.key === 'done',
    due: i.fields.duedate, owner: i.fields.assignee ? i.fields.assignee.displayName : null,
    priority: i.fields.priority ? i.fields.priority.name : null,
    kind: ((i.fields.labels || []).find((l) => l.startsWith('cw-') && l !== 'cw-draft-ready') || '').slice(3) || null,
    // The isolates the task names, so the panel can show its evidence.
    runs: [...new Set(JSON.stringify(i.fields.description || '').match(/\b[SED]RR\d{5,}\b/g) || [])],
  }));
}
