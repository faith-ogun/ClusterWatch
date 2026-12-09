// Publishes the weekly brief to Confluence as the app: a space "Outbreak investigations" (made or
// adopted), one parent page per investigation, one child page per week. Writing the same week
// again rebuilds that page (Confluence keeps the earlier version in the page history). The
// investigation gets a web link to each brief, and its latest brief is shown in the panel.

import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { getPanel, getWatch } from '../panel/data.js';
import { tasksOf } from '../settings.js';
import { addDays, buildBrief, longDate } from './build.js';
import { allWatches } from '../engine.js';

export const SPACE_KEY = 'OI';
const SPACE_NAME = 'Outbreak investigations';
const stateKey = (issueKey) => `brief:${issueKey}`;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const todayIso = () => new Date().toISOString().slice(0, 10);

async function call(requester, path, init) {
  const res = await requester(path, init ? { headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, ...init } : { headers: { Accept: 'application/json' } });
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, body };
}
const confluence = (path, init) => call((p, i) => api.asApp().requestConfluence(p, i), path, init);
const jira = (path, init) => call((p, i) => api.asApp().requestJira(p, i), path, init);
const fail = (what, r) => new Error(`${what}: Confluence HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);

async function ensureSpace() {
  const cached = await kvs.get('brief:space');
  if (cached) return cached;
  const found = await confluence(route`/wiki/api/v2/spaces?keys=${SPACE_KEY}`);
  if (!found.ok) throw fail('Reading Confluence spaces', found);
  let space = found.body.results && found.body.results[0];
  if (!space) {
    const description = { value: 'Weekly briefs written by Cluster Watch, one page per investigation.', representation: 'plain' };
    let made = await confluence(route`/wiki/api/v2/spaces`, { method: 'POST', body: JSON.stringify({ name: SPACE_NAME, key: SPACE_KEY, description }) });
    if (!made.ok) made = await confluence(route`/wiki/rest/api/space`, { method: 'POST', body: JSON.stringify({ key: SPACE_KEY, name: SPACE_NAME, description: { plain: { value: description.value, representation: 'plain' } } }) });
    if (!made.ok) throw fail(`Creating the Confluence space ${SPACE_KEY}`, made);
    space = made.body;
    if (!space.homepageId) {
      const again = await confluence(route`/wiki/api/v2/spaces?keys=${SPACE_KEY}`);
      if (again.ok && again.body.results && again.body.results[0]) space = again.body.results[0];
    }
  }
  const value = { id: String(space.id), key: space.key || SPACE_KEY, homepageId: space.homepageId ? String(space.homepageId) : null };
  await kvs.set('brief:space', value);
  return value;
}

async function findPage(spaceId, title) {
  const r = await confluence(route`/wiki/api/v2/pages?space-id=${spaceId}&title=${title}&status=current&body-format=storage`);
  if (!r.ok) throw fail('Looking up a page', r);
  return (r.body.results || [])[0] || null;
}

async function upsertPage({ space, parentId, title, body, message }) {
  const existing = await findPage(space.id, title);
  const payload = { status: 'current', title, body: { representation: 'storage', value: body } };
  let r;
  if (existing) {
    r = await confluence(route`/wiki/api/v2/pages/${existing.id}`, { method: 'PUT', body: JSON.stringify({ id: existing.id, ...payload, version: { number: existing.version.number + 1, message } }) });
  } else {
    r = await confluence(route`/wiki/api/v2/pages`, { method: 'POST', body: JSON.stringify({ spaceId: space.id, ...(parentId ? { parentId } : {}), ...payload }) });
  }
  if (!r.ok) throw fail(existing ? `Updating "${title}"` : `Creating "${title}"`, r);
  return { id: String(r.body.id), webui: r.body._links && r.body._links.webui, rebuilt: !!existing };
}

// Full-width pages, so the tables have room. A page that cannot be widened is still a brief.
async function setFullWidth(pageId) {
  const out = [];
  for (const key of ['content-appearance-published', 'content-appearance-draft']) {
    const got = await confluence(route`/wiki/api/v2/pages/${pageId}/properties?key=${key}`);
    const prop = got.ok && got.body.results && got.body.results[0];
    if (prop && prop.value === 'full-width') { out.push(`${key}: already`); continue; }
    const r = prop
      ? await confluence(route`/wiki/api/v2/pages/${pageId}/properties/${prop.id}`, { method: 'PUT', body: JSON.stringify({ key, value: 'full-width', version: { number: prop.version.number + 1 } }) })
      : await confluence(route`/wiki/api/v2/pages/${pageId}/properties`, { method: 'POST', body: JSON.stringify({ key, value: 'full-width' }) });
    out.push(`${key}: ${r.ok ? 'set' : `HTTP ${r.status}`}`);
  }
  return out.join(', ');
}

async function siteUrlOf() {
  const r = await jira(route`/rest/api/3/serverInfo`);
  if (!r.ok) throw new Error(`Jira server info: HTTP ${r.status}`);
  return r.body.baseUrl.replace(/\/$/, '');
}

const parentBody = (issue, siteUrl) =>
  `<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Weekly briefs for <a href="${siteUrl}/browse/${issue.key}">${issue.key}</a>, written by Cluster Watch from NCBI Pathogen Detection. Each brief covers the isolates added to the watched cluster that week, the cluster total and the decisions still open.</p></ac:rich-text-body></ac:structured-macro><ac:structured-macro ac:name="children"><ac:parameter ac:name="sort">creation</ac:parameter><ac:parameter ac:name="reverse">true</ac:parameter></ac:structured-macro>`;

// Writes (or rebuilds) the brief for the seven days ending on `end` (default: today).
export async function writeBrief(issueKey, { end } = {}) {
  const today = todayIso();
  const last = end && ISO.test(end) ? (end > today ? today : end) : today;
  const start = addDays(last, -6);
  const watch = await getWatch(issueKey);
  if (!watch) throw new Error(`${issueKey} is not watching a cluster yet.`);
  const [panel, tasks, siteUrl, issueRes] = await Promise.all([
    getPanel(issueKey), tasksOf(issueKey).catch(() => []), siteUrlOf(), jira(route`/rest/api/3/issue/${issueKey}?fields=summary`),
  ]);
  if (!panel.cluster) throw new Error(panel.error || 'The cluster could not be read from NCBI.');
  if (!issueRes.ok) throw new Error(`Reading ${issueKey}: Jira HTTP ${issueRes.status}`);
  const issue = { key: issueKey, summary: issueRes.body.fields.summary };
  const brief = buildBrief({ issue, watch, cluster: panel.cluster, members: panel.cluster.members, start, end: last, tasks, today, siteUrl });

  const space = await ensureSpace();
  const parentKey = `briefParent:${issueKey}`;
  let parentId = await kvs.get(parentKey);
  if (!parentId) {
    const parent = await upsertPage({ space, parentId: space.homepageId, title: `${issue.key}: ${issue.summary}`.slice(0, 250), body: parentBody(issue, siteUrl), message: 'Cluster Watch' });
    parentId = parent.id;
    await kvs.set(parentKey, parentId);
  }
  const page = await upsertPage({ space, parentId, title: brief.title, body: brief.body, message: `Rebuilt by Cluster Watch on ${longDate(today)}` });
  const url = `${siteUrl}/wiki${page.webui || `/spaces/${space.key}/pages/${page.id}`}`;
  const width = await setFullWidth(page.id).catch((e) => String(e.message || e));

  await jira(route`/rest/api/3/issue/${issueKey}/remotelink`, {
    method: 'POST',
    body: JSON.stringify({ globalId: `cluster-watch:brief:${page.id}`, relationship: 'Weekly brief', object: { url, title: brief.title, summary: `${brief.summary.added} new isolates, ${brief.summary.total} in the cluster` } }),
  });

  const state = { title: brief.title, url, start, end: last, at: new Date().toISOString(), summary: brief.summary, rebuilt: page.rebuilt, width };
  const prev = (await kvs.get(stateKey(issueKey))) || {};
  await kvs.set(stateKey(issueKey), { last: state, latestEnd: prev.latestEnd && prev.latestEnd > last ? prev.latestEnd : last });
  return state;
}

export const getBriefState = async (issueKey) => ((await kvs.get(stateKey(issueKey))) || {}).last || null;

// Daily trigger: on Mondays, writes each investigation's brief for the week that ended on Sunday.
export async function weekly() {
  const now = new Date();
  if (now.getUTCDay() !== 1) return { skipped: 'not Monday' };
  const end = addDays(todayIso(), -1);
  const results = [];
  for (const { issueKey } of await allWatches()) {
    const state = (await kvs.get(stateKey(issueKey))) || {};
    if (state.latestEnd && state.latestEnd >= end) { results.push({ issueKey, skipped: 'already written' }); continue; }
    try {
      const r = await writeBrief(issueKey, { end });
      results.push({ issueKey, title: r.title, added: r.summary.added });
    } catch (e) {
      results.push({ issueKey, error: String(e.message || e) });
    }
  }
  console.log(JSON.stringify({ weeklyBrief: end, results }));
  return results;
}
