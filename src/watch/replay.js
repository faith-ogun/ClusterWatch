// Replays a watched cluster day by day, as Cluster Watch would have seen it, from one download of
// its latest version. Each member carries the day NCBI first saw it (target_creation_date), so the
// cluster on day D is the members first seen on or before D. On 9 Dec 2026 this rebuilt NCBI's
// four kept snapshots of PDS000253857 (1 Feb, 1 Mar, 5 Apr and 3 May 2026) exactly.

import { diffVersions, tasksFor } from './diff.js';

const dayOf = (m) => (m.target_creation_date || '').slice(0, 10);

// members: annotated members (see annotate in diff.js). events: the investigation's public
// milestones, [{ date: 'YYYY-MM-DD', label }]. Returns steps in date order, cluster changes and
// events interleaved, plus the first cross-border match within N SNPs and its gap to the first event.
export function replay(members, { withinSnps = 2, events = [] } = {}) {
  const all = [...new Set(members.map(dayOf).filter(Boolean))].sort();
  // A cluster needs two isolates: the replay starts on the day the second one arrived.
  const formed = all.find((day) => members.filter((m) => dayOf(m) && dayOf(m) <= day).length >= 2);
  const days = formed ? all.filter((d) => d >= formed) : [];
  const steps = [];
  let prev = null;
  for (const day of days) {
    const next = members.filter((m) => dayOf(m) && dayOf(m) <= day);
    const d = diffVersions({ prev, next, withinSnps });
    steps.push({
      kind: 'change', date: day, total: d.total, added: d.added, addedWithin: d.addedWithin, newCountries: d.newCountries,
      byCountry: d.byCountry, closest: d.closest,
      isolates: d.isolates.map((i) => ({ run: i.run, country: i.country, snps: i.snpsToIndex, type: i.type, source: i.source })),
      tasks: prev ? tasksFor(d) : [{ kind: 'first-seen', role: 'epi', summary: `Cluster formed with ${d.total} isolates: start watching` }],
    });
    prev = next;
  }
  for (const e of events) steps.push({ kind: 'event', date: e.date, label: e.label, source: e.source });
  steps.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === 'change' ? -1 : 1));

  const firstMatch = steps.find((s) => s.kind === 'change' && s.isolates.some((i) => s.newCountries.includes(i.country) && i.snps != null && i.snps <= withinSnps) && s.date > days[0]);
  const firstEvent = steps.find((s) => s.kind === 'event');
  let gap = null;
  if (firstMatch) {
    const iso = firstMatch.isolates.filter((i) => firstMatch.newCountries.includes(i.country) && i.snps != null && i.snps <= withinSnps).sort((a, b) => a.snps - b.snps)[0];
    gap = { matchDate: firstMatch.date, run: iso.run, country: iso.country, snps: iso.snps };
    if (firstEvent && firstEvent.date > firstMatch.date) {
      gap.eventDate = firstEvent.date;
      gap.eventLabel = firstEvent.label;
      gap.days = Math.round((Date.parse(firstEvent.date) - Date.parse(firstMatch.date)) / 86400000);
    }
  }
  return { steps, gap };
}
