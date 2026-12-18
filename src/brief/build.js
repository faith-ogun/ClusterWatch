// The weekly brief, as Confluence storage format. Pure: no Forge imports, so it is tested on this
// Mac against real NCBI archives. A week is rebuilt from NCBI's creation dates, so the brief for any
// past week can be written as it would have read then (the same rule the replay uses).

import { countryName } from '../watch/diff.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parts = (iso) => iso.split('-').map(Number);
export const longDate = (iso) => { const [y, m, d] = parts(iso); return `${d} ${MONTHS[m - 1]} ${y}`; };
const shortDate = (iso) => { const [, m, d] = parts(iso); return `${d} ${MONTHS[m - 1]}`; };
export const addDays = (iso, n) => { const t = new Date(`${iso}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
export const weekRange = (start, end) => (start.slice(0, 4) === end.slice(0, 4) ? `${shortDate(start)} to ${longDate(end)}` : `${longDate(start)} to ${longDate(end)}`);

const x = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const a = (href, label) => `<a href="${x(href)}">${x(label)}</a>`;
const runUrl = (run) => `https://www.ncbi.nlm.nih.gov/sra/${run}`;
const clusterUrl = (version) => `https://www.ncbi.nlm.nih.gov/pathogens/isolates/#erd_group:${version}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const status = (colour, title) => `<ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${colour}</ac:parameter><ac:parameter ac:name="title">${x(title)}</ac:parameter></ac:structured-macro>`;
const panel = (name, inner) => `<ac:structured-macro ac:name="${name}"><ac:rich-text-body>${inner}</ac:rich-text-body></ac:structured-macro>`;
// widths: relative column widths; Confluence stores them as pixels on a 1800 px full-width table.
const table = (head, rows, widths) => {
  const total = widths ? widths.reduce((p, q) => p + q, 0) : 0;
  const cols = widths ? `<colgroup>${widths.map((w) => `<col style="width: ${Math.round((1800 * w) / total)}.0px;" />`).join('')}</colgroup>` : '';
  return `<table data-layout="full-width">${cols}<tbody><tr>${head.map((h) => `<th>${x(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
};
const taskStatus = (t) => status(t.done ? 'Green' : /progress|review/i.test(t.status) ? 'Blue' : 'Grey', t.status);
const collectedDate = (c) => {
  if (!c) return 'missing';
  if (/^\d{4}-\d{2}-\d{2}$/.test(c)) return longDate(c);
  if (/^\d{4}-\d{2}$/.test(c)) { const [y, m] = c.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; }
  return c;
};

const NOT_STATED = 'not stated';
const countryOf = (m) => m.country || NOT_STATED;
const typeOf = (m) => (m.type === 'clinical' ? 'clinical' : m.type ? 'other' : 'unknown');
const byCountry = (list) => { const o = {}; for (const m of list) o[countryOf(m)] = (o[countryOf(m)] || 0) + 1; return o; };
const sortedCountries = (counts) => Object.keys(counts).sort((p, q) => (p === NOT_STATED) - (q === NOT_STATED) || counts[q] - counts[p] || p.localeCompare(q));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// members: shapePanel(...).members. start and end: inclusive YYYY-MM-DD. tasks: tasksOf(issueKey).
export function buildBrief({ issue, watch, cluster, members, start, end, tasks = [], today, siteUrl }) {
  const n = watch.n;
  const before = members.filter((m) => m.added && m.added < start);
  const added = members.filter((m) => m.added && m.added >= start && m.added <= end).sort((p, q) => (p.snps ?? 1e9) - (q.snps ?? 1e9) || p.added.localeCompare(q.added));
  const now = [...before, ...added];
  const within = (list) => list.filter((m) => m.snps != null && m.snps <= n).length;
  const beforeCountries = new Set(before.map(countryOf));
  const newCountries = [...new Set(added.map(countryOf))].filter((c) => c !== NOT_STATED && !beforeCountries.has(c));
  const closest = added.find((m) => !m.isIndex && m.snps != null);
  const noDate = added.filter((m) => !m.collected).length;
  const issueUrl = `${siteUrl}/browse/${issue.key}`;
  const title = `${issue.key} brief, ${weekRange(start, end)}`;
  const events = (watch.events || []).filter((e) => e.date >= start && e.date <= end);

  const lines = [];
  if (!added.length) {
    lines.push(`<p>No isolates were added to the cluster this week. It has ${plural(now.length, 'isolate')}, ${within(now)} within ${plural(n, 'SNP')} of an index isolate.</p>`);
  } else {
    lines.push(`<p><strong>${plural(added.length, 'new isolate')}</strong> this week, ${within(added)} within ${plural(n, 'SNP')} of an index isolate. The cluster has grown from ${before.length} to ${now.length} isolates.</p>`);
    const bullets = [];
    if (newCountries.length) bullets.push(`<li>First isolates from ${newCountries.map(countryName).join(', ').replace(/, ([^,]*)$/, ' and $1')}: ${newCountries.length === 1 ? 'its' : 'their'} national focal ${newCountries.length === 1 ? 'point needs' : 'points need'} to hear about it.</li>`);
    if (closest) bullets.push(`<li>Closest new isolate: ${a(runUrl(closest.run), closest.run)} (${x(closest.country || NOT_STATED)}, ${x(closest.type || 'type not stated')}), ${plural(closest.snps, 'SNP')} from the nearest index isolate.</li>`);
    const other = added.filter((m) => m.type && m.type !== 'clinical').length;
    if (other) bullets.push(`<li>${cap(plural(other, 'non-clinical isolate'))} (food or environmental) this week.</li>`);
    if (noDate) bullets.push(`<li>${cap(plural(noDate, 'new record'))} without a collection date.</li>`);
    if (bullets.length) lines.push(`<ul>${bullets.join('')}</ul>`);
  }

  const sections = [];
  sections.push(panel('info', `<p>Written by Cluster Watch on ${longDate(today)} for ${a(issueUrl, `${issue.key}: ${issue.summary}`)}. Isolates added to NCBI Pathogen Detection from ${weekRange(start, end)}, cluster ${a(clusterUrl(cluster.version), cluster.version)} (${x(String(cluster.group || 'Salmonella').replace(/_/g, ' '))}, release ${x(cluster.release)}). Growth is counted within ${plural(n, 'SNP')} of the index isolates ${watch.indexRuns.map((r) => a(runUrl(r), r)).join(' and ')}.</p>`));
  sections.push('<h2>This week</h2>', ...lines);

  if (added.length) {
    const counts = {};
    for (const m of added) { const c = countryOf(m); counts[c] = counts[c] || { clinical: 0, other: 0, unknown: 0, total: 0 }; counts[c][typeOf(m)] += 1; counts[c].total += 1; }
    const order = sortedCountries(Object.fromEntries(Object.entries(counts).map(([c, v]) => [c, v.total])));
    const rows = order.map((c) => [x(cap(c)) + (newCountries.includes(c) ? ` ${status('Blue', 'New')}` : ''), counts[c].clinical, counts[c].other, counts[c].unknown, `<strong>${counts[c].total}</strong>`]);
    sections.push('<h2>New isolates by country and source</h2>', table(['Country', 'Clinical', 'Food or environmental', 'Not stated', 'Total'], rows, [32, 17, 17, 17, 17]));
  }

  const nowCounts = byCountry(now); const beforeCounts = byCountry(before);
  sections.push('<h2>The cluster now</h2>', table(['Country', `Before ${shortDate(start)}`, 'Added this week', `At ${shortDate(end)}`],
    [...sortedCountries(nowCounts).map((c) => [x(cap(c)), beforeCounts[c] || 0, (nowCounts[c] || 0) - (beforeCounts[c] || 0) || '', `<strong>${nowCounts[c]}</strong>`]),
      ['<strong>Total</strong>', before.length, added.length || '', `<strong>${now.length}</strong>`]]));

  const open = tasks.filter((t) => !t.done);
  sections.push(`<h2>Decisions still open</h2>`);
  if (!open.length) sections.push(`<p>No Cluster Watch tasks are open on ${a(issueUrl, issue.key)}.</p>`);
  else {
    sections.push(`<p>${cap(plural(open.length, 'task'))} open on ${a(issueUrl, issue.key)} when this brief was written, on ${longDate(today)}.</p>`);
    sections.push(table(['Task', 'Owner', 'Due', 'Status'], open.map((t) => [
      `${a(`${siteUrl}/browse/${t.key}`, t.key)} ${x(t.summary)}`, x(t.owner || 'No owner yet'),
      t.due ? (t.due < today ? `${status('Red', 'Overdue')} ${longDate(t.due)}` : longDate(t.due)) : 'None', taskStatus(t)]), [56, 16, 16, 12]));
  }

  if (events.length) sections.push('<h2>Outbreak reports this week</h2>', `<ul>${events.map((e) => `<li>${longDate(e.date)}: ${x(e.label)}</li>`).join('')}</ul>`);

  if (added.length) {
    const shown = added.slice(0, 60);
    sections.push('<h2>The new isolates</h2>', table(['Run', 'Country', 'Type', 'Source', 'Collected', `SNPs to the nearest index isolate`, 'Added to NCBI'],
      shown.map((m) => [m.run ? a(runUrl(m.run), m.run) : x(m.target), x(m.country || NOT_STATED), x(m.type || NOT_STATED), x(m.source || NOT_STATED), x(collectedDate(m.collected)),
        m.isIndex ? 'index isolate' : m.snps == null ? 'not in tree' : String(m.snps), longDate(m.added)]), [15, 15, 12, 18, 12, 14, 14]));
    if (added.length > shown.length) sections.push(`<p>${added.length - shown.length} more are listed on ${a(clusterUrl(cluster.version), 'the NCBI cluster page')}.</p>`);
  }

  return {
    title,
    body: sections.join(''),
    summary: { start, end, added: added.length, withinAdded: within(added), total: now.length, newCountries, openTasks: open.length },
  };
}
