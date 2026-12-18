// The Cluster Watch panel on a Jira work item, in Atlassian's own design kit (UI Kit).
// It shows the watched NCBI cluster, how it grew, and every isolate with its SNP distance
// to the nearest index isolate. Changing N recounts in the browser; nothing is refetched.

import React, { useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, EmptyState, ErrorMessage, Form, FormFooter, FormSection, Heading,
  HelperMessage, Inline, Label, Link, Lozenge, RequiredAsterisk, SectionMessage, SectionMessageAction, Select, Spinner,
  Stack, StackBarChart, Tab, TabList, TabPanel, Tabs, Text, Textfield, useForm, xcss,
} from '@forge/react';
import { invoke, router, view } from '@forge/bridge';
import { replay } from '../watch/replay.js';
import { BRIEF } from '../features.js';

const N_OPTIONS = [0, 1, 2, 3, 5, 10].map((n) => ({ label: `${n} SNP${n === 1 ? '' : 's'}`, value: n }));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const tile = xcss({ backgroundColor: 'color.background.neutral', padding: 'space.150', borderRadius: 'border.radius' });

const browserUrl = (version) => `https://www.ncbi.nlm.nih.gov/pathogens/isolates/#erd_group:${version}`;
const runUrl = (run) => `https://www.ncbi.nlm.nih.gov/sra/${run}`;
const longDate = (iso) => {
  if (!iso) return 'not stated';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return d ? `${d} ${MONTHS[m - 1]} ${y}` : m ? `${MONTHS[m - 1]} ${y}` : String(y);
};
const monthOf = (iso) => (iso ? `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(2, 4)}` : 'unknown');

function Metric({ label, value, note }) {
  return (
    <Box xcss={tile}>
      <Stack space="space.050">
        <Text size="small" color="color.text.subtle">{label}</Text>
        <Heading size="large">{String(value)}</Heading>
        {note ? <Text size="small" color="color.text.subtlest">{note}</Text> : null}
      </Stack>
    </Box>
  );
}

// NCBI publishes its results one organism group to a folder, so a watch names its group as well
// as the cluster. The list comes from NCBI itself; Salmonella is the default and is always offered.
const DEFAULT_GROUP = 'Salmonella';
const groupLabel = (g) => String(g).replace(/_/g, ' ');

function WatchForm({ initial, defaultN = 2, onSaved, onCancel }) {
  const { handleSubmit, register, getFieldId, formState } = useForm({
    defaultValues: {
      pds: initial ? initial.pds : '',
      indexRuns: initial ? initial.indexRuns.join(', ') : '',
      n: initial ? String(initial.n) : String(defaultN),
    },
  });
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [group, setGroup] = useState((initial && initial.group) || DEFAULT_GROUP);
  const [groups, setGroups] = useState(null);
  useEffect(() => {
    invoke('organismGroups')
      .then((r) => setGroups(r && r.groups && r.groups.length ? r.groups : [DEFAULT_GROUP]))
      .catch(() => setGroups([DEFAULT_GROUP]));
  }, []);
  const groupOptions = useMemo(() => {
    const list = groups || [DEFAULT_GROUP];
    return (list.includes(group) ? list : [group, ...list]).map((g) => ({ label: groupLabel(g), value: g }));
  }, [groups, group]);

  const submit = async (data) => {
    setSaving(true);
    setError(null);
    const res = await invoke('saveWatch', { group, pds: data.pds, indexRuns: data.indexRuns, n: Number(data.n) });
    setSaving(false);
    if (res && res.ok) onSaved();
    else setError(res && res.error ? res.error : 'The watch could not be saved.');
  };

  return (
    <Form onSubmit={handleSubmit(submit)}>
      <FormSection>
        <Stack space="space.200">
          <Box>
            <Label labelFor="watch-group">Organism group <RequiredAsterisk /></Label>
            <Select
              inputId="watch-group"
              options={groupOptions}
              value={groupOptions.find((o) => o.value === group)}
              isLoading={!groups}
              onChange={(o) => setGroup(o.value)}
            />
            <HelperMessage>The folder NCBI Pathogen Detection publishes this cluster under, for example Salmonella, Listeria or Escherichia coli Shigella.</HelperMessage>
          </Box>
          <Box>
            <Label labelFor={getFieldId('pds')}>NCBI cluster <RequiredAsterisk /></Label>
            <Textfield {...register('pds', { required: true })} placeholder="PDS000253857" />
            <HelperMessage>The SNP cluster accession from the NCBI Isolates Browser. The version is optional.</HelperMessage>
            {formState.errors.pds ? <ErrorMessage>Enter the cluster accession.</ErrorMessage> : null}
          </Box>
          <Box>
            <Label labelFor={getFieldId('indexRuns')}>Index isolates <RequiredAsterisk /></Label>
            <Textfield {...register('indexRuns', { required: true })} placeholder="SRR36996647, SRR37043188" />
            <HelperMessage>Run accessions of your investigation's own isolates, separated by commas.</HelperMessage>
            {formState.errors.indexRuns ? <ErrorMessage>Enter at least one run accession.</ErrorMessage> : null}
          </Box>
          <Box>
            <Label labelFor={getFieldId('n')}>Count growth within this many SNPs of an index isolate</Label>
            <Textfield {...register('n', { required: true })} type="number" />
          </Box>
          {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
        </Stack>
      </FormSection>
      <FormFooter>
        <Inline space="space.100">
          {onCancel ? <Button appearance="subtle" onClick={onCancel}>Cancel</Button> : null}
          <Button appearance="primary" type="submit" isDisabled={saving}>{saving ? 'Checking with NCBI' : 'Watch this cluster'}</Button>
        </Inline>
      </FormFooter>
    </Form>
  );
}

const KIND = {
  'first-seen': { label: 'cluster formed', appearance: 'new' },
  'new-country': { label: 'new country', appearance: 'discovery' },
  'first-non-clinical': { label: 'food or environment', appearance: 'warning' },
  growth: { label: 'growth', appearance: 'inprogress' },
  metadata: { label: 'missing data', appearance: 'default' },
  reopened: { label: 'reopen?', appearance: 'removed' },
  retired: { label: 'cluster retired', appearance: 'moved' },
};
const NO_EVENTS = [];
const KIND_ROLE = { reopened: 'lead', retired: 'lead', growth: 'epi', 'new-country': 'liaison', 'first-non-clinical': 'food', metadata: 'lab' };
const today = () => new Date().toISOString().slice(0, 10);

function Tasks({ tasks, settingsPath }) {
  if (!tasks || !tasks.length) return null;
  const open = tasks.filter((t) => !t.done).length;
  const ownerless = tasks.filter((t) => !t.done && !t.owner).length;
  const rows = tasks.map((t) => {
    const overdue = !t.done && t.due && t.due < today();
    return {
      key: t.key,
      cells: [
        { key: t.key, content: <Link href={`/browse/${t.key}`}>{t.key}</Link> },
        { key: t.summary, content: t.summary },
        { key: t.owner || 'zz', content: t.owner || <Text color="color.text.subtlest">{`Unassigned (${ROLE[KIND_ROLE[t.kind]] || 'no role'})`}</Text> },
        { key: t.priority || 'zz', content: t.priority || '' },
        { key: t.due || '9999', content: t.due ? <Lozenge appearance={overdue ? 'removed' : 'default'}>{longDate(t.due)}</Lozenge> : 'none' },
        { key: t.status, content: <Lozenge appearance={t.done ? 'success' : 'inprogress'}>{t.status}</Lozenge> },
      ],
    };
  });
  return (
    <Stack space="space.100">
      <Heading size="small">{`Tasks Cluster Watch raised (${open} open)`}</Heading>
      {ownerless && settingsPath ? (
        <SectionMessage
          appearance="warning"
          title={ownerless === 1 ? '1 open task has no owner' : `${ownerless} open tasks have no owner`}
          actions={[<SectionMessageAction key="owners" onClick={() => router.navigate(settingsPath)}>Choose owners</SectionMessageAction>]}
        >
          <Text>Pick who does each job on the Cluster Watch settings page. Their open tasks are assigned straight away.</Text>
        </SectionMessage>
      ) : null}
      <DynamicTable
        head={{ cells: [
          { key: 'key', content: 'Key', isSortable: true }, { key: 'task', content: 'Task' }, { key: 'owner', content: 'Owner', isSortable: true },
          { key: 'priority', content: 'Priority', isSortable: true },
          { key: 'due', content: 'Due', isSortable: true }, { key: 'status', content: 'Status', isSortable: true },
        ] }}
        rows={rows}
        rowsPerPage={8}
      />
    </Stack>
  );
}

const ROLE = { epi: 'epidemiologist', liaison: 'international liaison', food: 'food safety lead', lab: 'lab liaison', lead: 'outbreak lead' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The panel's members, in the shape the replay (shared with the back end) reads.
const forReplay = (members) => members.map((m) => ({
  target_acc: m.target, run: m.run, country: m.country, target_creation_date: m.added, collection_date: m.collected,
  epi_type: m.type, isolation_source: m.source, sra_center: m.centre, isIndex: m.isIndex,
  nearestIndex: m.snps == null ? null : { run: m.nearest, snps: m.snps },
}));

function stepLabel(s) {
  return s.kind === 'event' ? `${longDate(s.date)} · outbreak report` : `${longDate(s.date)} · +${plural(s.added, 'isolate')}`;
}

function Replay({ members, n, events, brief, version, since }) {
  const { steps, gap } = useMemo(() => replay(forReplay(members), { withinSnps: n, events }), [members, n, events]);
  const [at, setAt] = useState(0);
  if (!steps.length) return <Text>This cluster has fewer than two isolates, so there is nothing to replay yet.</Text>;
  const i = Math.min(at, steps.length - 1);
  const s = steps[i];
  const options = steps.map((x, k) => ({ label: stepLabel(x), value: k }));
  const matchIndex = gap ? steps.findIndex((x) => x.kind === 'change' && x.date === gap.matchDate) : -1;

  return (
    <Stack space="space.200">
      {gap && gap.days ? (
        <SectionMessage
          appearance="discovery"
          title={`${gap.days} days from NCBI's first record of ${gap.run} to the first outbreak report`}
          actions={[<SectionMessageAction key="go" onClick={() => setAt(matchIndex)}>{`Go to ${longDate(gap.matchDate)}`}</SectionMessageAction>]}
        >
          <Stack space="space.100">
            <Text>{`NCBI first recorded ${gap.run} (${gap.country}) on ${longDate(gap.matchDate)}; in today's tree it is ${plural(gap.snps, 'SNP')} from an index isolate. First report, ${longDate(gap.eventDate)}: ${gap.eventLabel}.`}</Text>
            <Text size="small" color="color.text.subtle">Rebuilt from NCBI's dates. The isolate became visible inside this cluster in the release that placed it there, which can be a few days later and is no longer published; a watch running then would have raised this task at that release.</Text>
          </Stack>
        </SectionMessage>
      ) : null}

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button onClick={() => setAt(Math.max(0, i - 1))} isDisabled={i === 0}>Previous</Button>
        <Box xcss={xcss({ width: '300px' })}>
          <Select inputId="replay-step" options={options} value={options[i]} onChange={(o) => setAt(o.value)} />
        </Box>
        <Button onClick={() => setAt(Math.min(steps.length - 1, i + 1))} isDisabled={i === steps.length - 1}>Next</Button>
        <Text size="small" color="color.text.subtle">{`Step ${i + 1} of ${steps.length}`}</Text>
      </Inline>

      {s.kind === 'event' ? (
        <SectionMessage appearance="warning" title={`Outbreak report, ${longDate(s.date)}`}>
          <Stack space="space.100">
            <Text>{s.label}</Text>
            <Text size="small">{`Source: ${s.source || 'entered with the watch'}. That day NCBI held ${plural(members.filter((m) => m.added && m.added <= s.date).length, 'isolate')} of this cluster.`}</Text>
          </Stack>
        </SectionMessage>
      ) : (
        <Box xcss={tile}>
          <Stack space="space.150">
            <Heading size="small">{longDate(s.date)}</Heading>
            <Text>{`NCBI added ${plural(s.added, 'isolate')}. The cluster now holds ${s.total}.`}</Text>
            <DynamicTable
              head={{ cells: [{ key: 'run', content: 'Run' }, { key: 'country', content: 'Country' }, { key: 'snps', content: 'SNPs to index' }] }}
              rows={s.isolates.map((x) => ({
                key: x.run,
                cells: [
                  { key: 'run', content: x.run },
                  { key: 'country', content: x.country || 'not stated' },
                  { key: 'snps', content: x.snps == null ? 'n/a' : <Lozenge appearance={x.snps <= n ? 'success' : 'default'}>{String(x.snps)}</Lozenge> },
                ],
              }))}
              rowsPerPage={5}
            />
            <Text weight="medium">{s.tasks.length ? 'Tasks Cluster Watch raises for this change' : 'No task'}</Text>
            {s.tasks.length ? (
              <Stack space="space.100">
                {s.tasks.map((t, k) => (
                  <Inline key={k} space="space.100" alignBlock="baseline" shouldWrap>
                    <Lozenge appearance={(KIND[t.kind] || {}).appearance || 'default'}>{(KIND[t.kind] || {}).label || t.kind}</Lozenge>
                    <Text>{t.summary}</Text>
                    <Text size="small" color="color.text.subtlest">{`for the ${ROLE[t.role] || t.role}`}</Text>
                  </Inline>
                ))}
              </Stack>
            ) : (
              <Text color="color.text.subtle">{`The new isolates are more than ${plural(n, 'SNP')} from the index isolates.`}</Text>
            )}
            <Stack space="space.050">
              <Text size="small" weight="medium">Where this day comes from</Text>
              <Text size="small" color="color.text.subtle">{`Isolates: NCBI's current file for ${version}, each dated by the day NCBI first saw it; that day NCBI held ${plural(s.total, 'isolate')} of this cluster. Rebuilt from today's file, not a copy saved that day: saved copies are on the Memory tab.`}</Text>
              <Text size="small" color="color.text.subtle">SNP distances: from the tree NCBI publishes now. The tree NCBI published that day may have placed some isolates differently.</Text>
              <Text size="small" color="color.text.subtle">{`Tasks: what Cluster Watch's rules raise for this change, worked out now${since && s.date < since.slice(0, 10) ? '. Cluster Watch was not watching this cluster that day' : ''}.`}</Text>
            </Stack>
            {BRIEF ? (
              <Inline space="space.100">
                <Button appearance="default" onClick={() => brief.write(s.date)} isDisabled={brief.writing}>{brief.writing === s.date ? 'Writing the brief' : `Write the brief for the week to ${longDate(s.date)}`}</Button>
              </Inline>
            ) : null}
          </Stack>
        </Box>
      )}
      <Text size="small" color="color.text.subtlest">{version.startsWith('PDS000253857.')
        ? 'Rebuilt from the date NCBI first saw each isolate. Checked on 9 Dec 2026: rebuilt this way, the cluster matched all four snapshots NCBI still keeps of it (1 Feb, 1 Mar, 5 Apr and 3 May 2026).'
        : 'Rebuilt from the date NCBI first saw each isolate, in the cluster file NCBI publishes now.'}</Text>
    </Stack>
  );
}

// What the investigation had seen after each entry of its record.
function memberships(entries) {
  const now = new Map();
  return entries.map((e) => {
    if (e.kind !== 'change') now.clear();
    for (const m of e.added) now.set(m.t, m);
    for (const t of e.removed) now.delete(t);
    return new Map(now);
  });
}

// Short labels: the panel is often narrow (Jira's Quickstart sits beside it on a new site).
function sourceOf(e, copy, connected) {
  if (e.asOf) return ['moved', 'Rebuilt'];
  if (copy && copy.found) return ['success', 'Saved in graph'];
  if (!connected) return ['default', 'App record'];
  return copy && copy.error ? ['default', 'No answer'] : ['inprogress', 'Not in graph yet'];
}

// The Memory tab: every version this investigation has seen, as recorded when it saw it, with
// each saved version read back from the Teamwork Graph, and any two compared.
function Memory() {
  const [m, setM] = useState(null);
  const [pick, setPick] = useState(null);
  useEffect(() => {
    invoke('memory').then(setM).catch((e) => setM({ error: String(e && e.message ? e.message : e) }));
  }, []);
  const sets = useMemo(() => (m && m.entries ? memberships(m.entries) : []), [m]);
  if (!m) return <Inline space="space.100" alignBlock="center"><Spinner size="small" /><Text>Reading the memory back from the Teamwork Graph</Text></Inline>;
  if (m.error) return <SectionMessage appearance="error" title="The memory could not be read"><Text>{m.error}</Text></SectionMessage>;
  const { entries, copies, connected } = m;
  if (!entries.length) return <Text>Cluster Watch has not recorded a version of this cluster yet. Its first check records one.</Text>;
  const when = (e) => (e.asOf ? `the ${longDate(e.asOf)} starting point` : `the check on ${longDate(e.at)}`);
  const label = (e, i) => `${longDate(e.at)} · ${e.version}${e.asOf ? ` as of ${longDate(e.asOf)}` : ''} · ${plural(sets[i].size, 'isolate')}`;
  const options = entries.map((e, i) => ({ label: label(e, i), value: i }));
  const [from, to] = pick || [0, entries.length - 1];
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const added = [...sets[hi].values()].filter((x) => !sets[lo].has(x.t));
  const left = [...sets[lo].keys()].filter((t) => !sets[hi].has(t)).length;
  const raised = entries.slice(lo + 1, hi + 1).flatMap((e) => e.tasks);
  const later = entries[hi];
  const copy = copies[later.version];
  const runs = [...sets[hi].values()].map((x) => x.r).filter(Boolean);
  const agrees = copy && copy.runs && copy.runs.length === sets[hi].size && runs.every((r) => copy.runs.includes(r));
  const graphSays = later.asOf
    ? `This point was rebuilt from NCBI's dates, so the graph holds no copy of it; it keeps ${later.version} as NCBI published it.`
    : copy && copy.found
      ? (copy.runs
        ? `The Teamwork Graph's copy of ${later.version}, read back just now, lists ${plural(copy.runs.length, 'isolate')}${agrees ? ', the same isolates Cluster Watch recorded.' : `; Cluster Watch recorded ${sets[hi].size}.`}`
        : copy.isolates
          ? `The Teamwork Graph's copy of ${later.version}, read back just now, counts ${plural(copy.isolates, 'isolate')}${copy.isolates === sets[hi].size ? ', the same number Cluster Watch recorded' : `; Cluster Watch recorded ${sets[hi].size}`}. The graph keeps a document this large in its own store, so the count is checked rather than each isolate.`
          : `The Teamwork Graph holds ${later.version} ("${copy.displayName}"), read back just now.`)
      : connected ? `The Teamwork Graph has no copy of ${later.version} yet${copy && copy.error ? ` (${copy.error})` : ''}.` : 'The Teamwork Graph is not connected, so only Cluster Watch\'s own record is shown.';
  const byCountry = Object.entries(added.reduce((o, x) => ({ ...o, [x.c || 'not stated']: (o[x.c || 'not stated'] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).map(([c, k]) => `${c} ${k}`).join(', ');

  return (
    <Stack space="space.200">
      <Text>Each version of the cluster this investigation has seen, recorded when Cluster Watch saw it. "Saved in graph": read back from the Teamwork Graph, which keeps it after NCBI prunes the version (NCBI keeps one snapshot a day for 30 days, then one a week, one a month and one a year). "Rebuilt": a starting point rewound to an earlier date, rebuilt from NCBI's dates as on the Replay tab, not a saved copy.</Text>
      {!connected ? <SectionMessage appearance="information" title="The Teamwork Graph is not connected"><Text>This is Cluster Watch's own record. An admin connects "NCBI Pathogen Detection" in Atlassian Administration, Connected apps, and each version is then saved there and read back here.</Text></SectionMessage> : null}
      <DynamicTable
        head={{ cells: [{ key: 'seen', content: 'Seen' }, { key: 'version', content: 'Cluster version' }, { key: 'size', content: 'Isolates' }, { key: 'change', content: 'Change' }, { key: 'tasks', content: 'Tasks' }, { key: 'source', content: 'Source' }] }}
        rows={entries.map((e, i) => ({ e, i })).reverse().map(({ e, i }) => {
          const src = sourceOf(e, copies[e.version], connected);
          return {
            key: `${i}`,
            cells: [
              { key: 'seen', content: longDate(e.at) },
              { key: 'version', content: e.asOf ? `${e.version} as of ${longDate(e.asOf)}` : <Link href={browserUrl(e.version)} openNewTab>{e.version}</Link> },
              { key: 'size', content: String(sets[i].size) },
              { key: 'change', content: e.kind === 'baseline' ? 'starting point' : e.kind === 'seen' ? 'as last checked' : `+${e.added.length}${e.removed.length ? `, ${e.removed.length} left` : ''}` },
              { key: 'tasks', content: e.tasks.length > 2 ? `${e.tasks.length} tasks` : e.tasks.join(', ') || 'none' },
              { key: 'source', content: <Lozenge appearance={src[0]}>{src[1]}</Lozenge> },
            ],
          };
        })}
        rowsPerPage={6}
      />
      {entries.length > 1 ? (
        <Box xcss={tile}>
          <Stack space="space.150">
            <Heading size="small">Compare two versions</Heading>
            <Inline space="space.150" shouldWrap>
              <Box xcss={xcss({ width: '360px' })}>
                <Label labelFor="memory-from">From</Label>
                <Select inputId="memory-from" options={options} value={options[from]} onChange={(o) => setPick([o.value, to])} />
              </Box>
              <Box xcss={xcss({ width: '360px' })}>
                <Label labelFor="memory-to">To</Label>
                <Select inputId="memory-to" options={options} value={options[to]} onChange={(o) => setPick([from, o.value])} />
              </Box>
            </Inline>
            <Text>{lo === hi ? 'Choose two different versions.' : `${plural(added.length, 'isolate')} joined${byCountry ? ` (${byCountry})` : ''} and ${left} left between ${when(entries[lo])} and ${when(later)}. ${raised.length ? `Tasks raised: ${raised.join(', ')}.` : 'No task was raised.'}`}</Text>
            <Text color="color.text.subtle">{graphSays}</Text>
          </Stack>
        </Box>
      ) : <Text color="color.text.subtle">Compare needs two versions; the next change NCBI publishes adds one.</Text>}
    </Stack>
  );
}

function BriefResult({ res }) {
  if (!res) return null;
  if (!res.ok) return <SectionMessage appearance="error" title="The brief was not written"><Text>{res.error || 'Unknown error'}</Text></SectionMessage>;
  const s = res.summary || {};
  return (
    <SectionMessage
      appearance="success"
      title={`${res.rebuilt ? 'Rebuilt' : 'Written'} in Confluence: ${res.title}`}
      actions={[<SectionMessageAction key="open" onClick={() => router.open(res.url)}>Open the brief</SectionMessageAction>]}
    >
      <Text>{`${plural(s.added || 0, 'new isolate')} that week, ${s.total} in the cluster, ${plural(s.openTasks || 0, 'open task')}. It is linked from this investigation.`}</Text>
    </SectionMessage>
  );
}

function CheckResult({ res }) {
  if (!res.ok) return <SectionMessage appearance="error" title="The check did not finish"><Text>{res.error || 'Unknown error'}</Text></SectionMessage>;
  if (res.baseline) return <SectionMessage appearance="information" title="Watching from now"><Text>{`Cluster Watch recorded the ${res.baseline.members} isolates already in the cluster. Changes from here on become tasks.`}</Text></SectionMessage>;
  if (!res.added) return <SectionMessage appearance="success" title="No change"><Text>{`${res.version} has no isolates this investigation has not already seen. Cluster Watch also checks every hour.`}</Text></SectionMessage>;
  const keys = (res.raised || []).map((r) => `${r.key}${r.updated ? ' (updated)' : ''}`).join(', ');
  return (
    <SectionMessage appearance="success" title={`${res.added} new isolate${res.added === 1 ? '' : 's'} in ${res.version}`}>
      <Text>{keys ? `Tasks raised on this investigation: ${keys}. A comment above the activity log sums up the change.` : 'No task: the new isolates are further than the SNP threshold from the index isolates.'}</Text>
    </SectionMessage>
  );
}

const INDEX = {
  INDEXED: ['success', 'indexed'], NOT_INDEXED: ['inprogress', 'not indexed yet'], UNKNOWN: ['default', 'index status unknown'],
  UNSUPPORTED_ENTITY: ['default', 'no index status for this type'], NOT_WRITTEN: ['removed', 'not accepted yet'],
};
const indexOf = (x) => (x && x.error ? ['default', `index status not available (${x.error})`] : INDEX[x && x.status] || INDEX.UNKNOWN);
const final = (x) => x && (x.status === 'INDEXED' || x.status === 'UNSUPPORTED_ENTITY');
const timeOf = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// Whether this investigation's cluster is in the Teamwork Graph and findable in Rovo, from the
// graph's own answers: what it accepted, and the index status of the cluster version's document
// and of each index isolate, reported apart. Asked after the panel has drawn; while anything is
// still on its way it asks again a minute later, five times at most. Refresh asks now.
function GraphStatus({ version }) {
  const [g, setG] = useState(null);
  const [asks, setAsks] = useState(0);
  const ask = () => invoke('graphStatus').then(setG).catch((e) => setG({ connected: true, error: String(e && e.message ? e.message : e) }));
  useEffect(() => { ask(); }, [version]);
  const settled = !g || !g.connected || (g.done && g.clusterAccepted && !g.refusedCount && final(g.cluster) && (g.indexIsolates || []).every(final));
  useEffect(() => {
    if (settled || asks >= 5) return undefined;
    const t = setTimeout(() => { setAsks((k) => k + 1); ask(); }, 60000);
    return () => clearTimeout(t);
  }, [g]);
  if (!g) return null;
  if (!g.connected) {
    return (
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge>Teamwork Graph not connected</Lozenge>
        <Text size="small" color="color.text.subtle">An admin connects "NCBI Pathogen Detection" in Atlassian Administration, Connected apps, to keep each cluster version this investigation reads after NCBI prunes it.</Text>
      </Inline>
    );
  }
  const refresh = <Button appearance="subtle" onClick={() => { setAsks(0); ask(); }}>Refresh</Button>;
  if (g.synced === false || !g.total) {
    return (
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance="inprogress">Teamwork Graph: not published yet</Lozenge>
        <Text size="small" color="color.text.subtle">{g.error ? `The graph did not answer: ${g.error}` : 'The connector is connected. This cluster is published within five minutes, or now from Sync to Teamwork Graph on the Cluster Watch settings page.'}</Text>
        {refresh}
      </Inline>
    );
  }
  const kept = settled && final(g.cluster);
  const head = kept ? ['success', 'Kept in the Teamwork Graph']
    : g.refusedCount ? ['removed', `Teamwork Graph: ${plural(g.refusedCount, 'isolate')} refused`]
      : g.pending || !g.clusterAccepted ? ['inprogress', `Teamwork Graph: ${g.accepted} of ${g.total} isolates accepted`]
        : ['inprogress', 'Teamwork Graph: accepted, not indexed yet'];
  const toWrite = g.pending - g.refusedCount;
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={head[0]}>{head[1]}</Lozenge>
        <Text size="small" color="color.text.subtlest">{`Checked ${timeOf(g.checkedAt)}`}</Text>
        {refresh}
      </Inline>
      <Text size="small" color="color.text.subtle">{`Cluster version ${g.version}: ${g.clusterAccepted ? 'accepted' : `not accepted${g.clusterError ? ` (${g.clusterError})` : ''}`}, ${indexOf(g.cluster)[1]}.${g.clusterAccepted && !final(g.cluster) ? ' The graph keeps it now, and the Memory tab reads it back; Rovo and Search find it once it is indexed, which took about 8 minutes on a site with Rovo.' : ''}`}</Text>
      <Text size="small" color="color.text.subtle">
        {`Isolates: ${g.accepted} of ${g.total} accepted${toWrite > 0 ? `; ${toWrite} still to write, sent every five minutes` : ''}${g.refusedCount ? `; ${g.refusedCount} refused, for example ${g.refused[0].id}: ${g.refused[0].error}` : ''}.`}
      </Text>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text size="small" color="color.text.subtle">Index isolates:</Text>
        {(g.indexIsolates || []).map((x) => <Lozenge key={x.run} appearance={indexOf(x)[0]}>{`${x.run} ${indexOf(x)[1]}`}</Lozenge>)}
      </Inline>
    </Stack>
  );
}

// The public record beside the cluster's own growth: when each notice came out, and how many
// isolates were already in NCBI that day. This is the gap the investigation is trying to close.
function Notices({ events, members }) {
  if (!events || !events.length) return null;
  const byDate = (d) => members.filter((m) => m.added && m.added <= d).length;
  return (
    <Stack space="space.050">
      <Text size="small" weight="medium">Outbreak reports</Text>
      {[...events].sort((a, b) => a.date.localeCompare(b.date)).map((e) => (
        <Inline key={e.date} space="space.100" alignBlock="baseline" shouldWrap>
          <Lozenge appearance="moved">{longDate(e.date)}</Lozenge>
          <Text size="small">{e.label}</Text>
          <Text size="small" color="color.text.subtlest">{`${byDate(e.date)} isolates were in NCBI that day`}</Text>
        </Inline>
      ))}
    </Stack>
  );
}

const RANK = { highest: 0, high: 1, medium: 2, low: 3, lowest: 4 };
const NEXT = {
  'new-country': "Write to that country's national focal point about the isolates that joined. Assign the task to the Cluster Watch agent and it drafts the message for the owner to check.",
  'first-non-clinical': 'Share the food or environmental isolate with the food safety lead and ask the food authority about its source.',
  growth: 'Review the new isolates within the threshold for the line list, closest first.',
  metadata: 'Ask the submitting lab for the missing collection dates. The Cluster Watch agent can draft the request.',
  reopened: 'Decide whether to reopen this investigation.',
  retired: 'Find the cluster that now holds your index isolates and change the watch.',
};

// The open task to do first: overdue before not, then by priority, then by due date.
function mostUrgent(tasks, day = today()) {
  const late = (t) => !!(t.due && t.due < day);
  return (tasks || []).filter((t) => !t.done)
    .sort((a, b) => late(b) - late(a) || (RANK[String(a.priority).toLowerCase()] ?? 9) - (RANK[String(b.priority).toLowerCase()] ?? 9) || String(a.due || '9999').localeCompare(String(b.due || '9999')))[0] || null;
}

function ActionRequired({ tasks, members, n }) {
  const [showing, setShowing] = useState(false);
  const top = mostUrgent(tasks);
  if (!top) return null;
  const overdue = !!(top.due && top.due < today());
  const others = tasks.filter((t) => !t.done).length - 1;
  const evidence = members.filter((m) => (top.runs || []).includes(m.run));
  return (
    <SectionMessage
      appearance={overdue ? 'error' : 'warning'}
      title={`Action required: ${top.key}`}
      actions={[
        <SectionMessageAction key="open" onClick={() => router.navigate(`/browse/${top.key}`)}>Open task</SectionMessageAction>,
        <SectionMessageAction key="evidence" onClick={() => setShowing(!showing)}>{showing ? 'Hide evidence' : 'Review evidence'}</SectionMessageAction>,
      ]}
    >
      <Stack space="space.100">
        <Text weight="medium">{top.summary}</Text>
        <Text>{`Owner: ${top.owner || `nobody yet (the ${ROLE[KIND_ROLE[top.kind]] || 'owner'})`}. Due ${top.due ? longDate(top.due) : 'with no date'}${overdue ? ', overdue' : ''}${top.priority ? `, ${top.priority} priority` : ''}.`}</Text>
        <Text>{`Next step: ${NEXT[top.kind] || 'Open the task.'}`}</Text>
        {others > 0 ? <Text size="small" color="color.text.subtle">{`${plural(others, 'other open task')} in the list below.`}</Text> : null}
        {showing ? (
          evidence.length ? (
            <DynamicTable
              head={{ cells: [{ key: 'run', content: 'Run' }, { key: 'country', content: 'Country' }, { key: 'added', content: 'Added to NCBI' }, { key: 'collected', content: 'Collected' }, { key: 'source', content: 'Source' }, { key: 'snps', content: 'SNPs to index' }] }}
              rows={evidence.map((m) => ({
                key: m.target,
                cells: [
                  { key: 'run', content: <Link href={runUrl(m.run)} openNewTab>{m.run}</Link> },
                  { key: 'country', content: m.country || 'not stated' },
                  { key: 'added', content: longDate(m.added) },
                  { key: 'collected', content: m.collected ? longDate(m.collected) : 'not stated' },
                  { key: 'source', content: [m.type, m.source].filter(Boolean).join(', ') || 'not stated' },
                  { key: 'snps', content: m.snps == null ? 'n/a' : <Lozenge appearance={m.snps <= n ? 'success' : 'default'}>{String(m.snps)}</Lozenge> },
                ],
              }))}
              rowsPerPage={5}
            />
          ) : <Text>{`${top.key} names no isolate that is still in this cluster. Open the task to read it.`}</Text>
        ) : null}
      </Stack>
    </SectionMessage>
  );
}

function Panel() {
  const [data, setData] = useState(null);
  const [n, setN] = useState(null);
  const [editing, setEditing] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState(null);
  const [writing, setWriting] = useState(null);
  const [briefResult, setBriefResult] = useState(null);
  const [graphTick, setGraphTick] = useState(0);

  const writeBriefFor = async (end) => {
    setWriting(end || 'now');
    setBriefResult(null);
    const res = await invoke('writeBrief', end ? { end } : {}).catch((e) => ({ ok: false, error: String(e && e.message ? e.message : e) }));
    setWriting(null);
    setBriefResult(res);
    if (res && res.ok) setData((d) => (d ? { ...d, brief: res } : d));
  };
  const brief = { write: writeBriefFor, writing };

  const checkNow = async () => {
    setChecking(true);
    setCheckResult(null);
    const res = await invoke('checkNow').catch((e) => ({ ok: false, error: String(e && e.message ? e.message : e) }));
    setChecking(false);
    setCheckResult(res);
    setGraphTick((t) => t + 1);
    if (res && res.raised && res.raised.length) {
      view.refresh().catch(() => {});
      invoke('getPanel').then(setData).catch(() => {});
    }
  };

  const load = () => {
    setData(null);
    setLoadError(null);
    invoke('getPanel')
      .then((d) => {
        setData(d);
        if (d && d.watch) setN(d.watch.n);
      })
      .catch((e) => setLoadError(String(e && e.message ? e.message : e)));
  };
  useEffect(load, []);

  const shown = useMemo(() => {
    if (!data || !data.cluster) return null;
    const members = data.cluster.members;
    const within = members.filter((m) => m.snps != null && m.snps <= n);
    const countries = {};
    for (const m of members) countries[m.country || 'not stated'] = (countries[m.country || 'not stated'] || 0) + 1;
    const byMonth = {};
    for (const m of members) {
      const key = `${(m.added || '').slice(0, 7)}|${m.country || 'not stated'}`;
      byMonth[key] = (byMonth[key] || 0) + 1;
    }
    const months = [...new Set(members.map((m) => (m.added || '').slice(0, 7)))].sort();
    const chart = [];
    for (const mo of months) {
      for (const c of Object.keys(countries)) {
        const count = byMonth[`${mo}|${c}`] || 0;
        if (count) chart.push({ month: monthOf(`${mo}-01`), country: c, isolates: count });
      }
    }
    const newest = members.reduce((best, m) => (!best || (m.added || '') > (best.added || '') ? m : best), null);

    // The tree's answer to the question an investigator actually asks: how close does the cluster
    // sit to our own index isolates, and who is in each ring? One bar per SNP distance, stacked
    // by country, with everything past the threshold gathered into a final bar.
    const far = [];
    const byDistance = {};
    for (const m of members) {
      if (m.isIndex || m.snps == null) continue;
      if (m.snps > n) { far.push(m); continue; }
      const key = `${m.snps}|${m.country || 'not stated'}`;
      byDistance[key] = (byDistance[key] || 0) + 1;
    }
    const rings = [];
    for (const k of Object.keys(byDistance).sort((a, b) => Number(a.split('|')[0]) - Number(b.split('|')[0]))) {
      const [d, c] = k.split('|');
      rings.push({ distance: `${d} SNP${d === '1' ? '' : 's'}`, country: c, isolates: byDistance[k] });
    }
    if (far.length) {
      const farBy = {};
      for (const m of far) farBy[m.country || 'not stated'] = (farBy[m.country || 'not stated'] || 0) + 1;
      for (const [c, k] of Object.entries(farBy)) rings.push({ distance: `over ${n}`, country: c, isolates: k });
    }
    const unplaced = members.filter((m) => !m.isIndex && m.snps == null).length;
    return { members, within, countries, chart, newest, rings, unplaced };
  }, [data, n]);

  if (loadError) {
    return <SectionMessage appearance="error" title="Cluster Watch could not load"><Text>{loadError}</Text></SectionMessage>;
  }
  if (!data) {
    return <Inline space="space.100" alignBlock="center"><Spinner size="small" /><Text>Reading the cluster from NCBI</Text></Inline>;
  }
  if (!data.watch || editing) {
    return (
      <Stack space="space.200">
        {!data.watch ? (
          <EmptyState
            header="Watch an NCBI cluster from this investigation"
            description="Cluster Watch follows one NCBI Pathogen Detection SNP cluster for this work item and measures its growth against your own index isolates."
          />
        ) : null}
        <WatchForm initial={data.watch} defaultN={data.defaultN} onSaved={() => { setEditing(false); load(); }} onCancel={data.watch ? () => setEditing(false) : null} />
      </Stack>
    );
  }
  if (data.error) {
    return (
      <SectionMessage appearance="warning" title={data.retired ? 'NCBI no longer publishes this cluster' : 'NCBI could not be reached'}>
        <Text>{data.retired ? `${data.error} NCBI merges clusters into larger ones as isolates are added. Find the cluster that now holds your index isolates and change the watch.` : data.error}</Text>
      </SectionMessage>
    );
  }

  const { cluster, watch } = data;
  const { members, within, countries, chart, newest, rings, unplaced } = shown;
  const countryList = Object.entries(countries).sort((a, b) => b[1] - a[1]);
  const indexMembers = members.filter((m) => m.isIndex);
  const years = [...new Set(members.map((m) => (m.added || '').slice(0, 4)).filter(Boolean))].sort();
  const replayTitle = years.length > 1 ? `Replay ${years[0]} to ${years[years.length - 1]}` : `Replay ${years[0] || ''}`;

  const head = {
    cells: [
      { key: 'run', content: 'Run', isSortable: true },
      { key: 'country', content: 'Country', isSortable: true },
      { key: 'added', content: 'Added to NCBI', isSortable: true },
      { key: 'collected', content: 'Collected', isSortable: true },
      { key: 'source', content: 'Source', isSortable: true },
      { key: 'snps', content: 'SNPs to index', isSortable: true },
    ],
  };
  const rows = members.map((m) => ({
    key: m.target,
    isHighlighted: m.isIndex,
    cells: [
      { key: m.run || m.target, content: m.run ? <Link href={runUrl(m.run)} openNewTab>{m.run}</Link> : m.target },
      { key: m.country || 'zz', content: m.country || 'not stated' },
      { key: m.added || '', content: longDate(m.added) },
      { key: m.collected || '', content: m.collected ? longDate(m.collected) : 'not stated' },
      { key: `${m.type || ''}${m.source || ''}`, content: [m.type, m.source].filter(Boolean).join(', ') || 'not stated' },
      {
        key: m.snps == null ? 9999 : m.snps,
        content: m.isIndex
          ? <Lozenge appearance="discovery">index</Lozenge>
          : m.snps == null ? 'n/a' : <Lozenge appearance={m.snps <= n ? 'success' : 'default'}>{String(m.snps)}</Lozenge>,
      },
    ],
  }));

  return (
    <Stack space="space.300">
      <ActionRequired tasks={data.tasks} members={members} n={n} />
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Heading size="medium">{cluster.version}</Heading>
          <Lozenge appearance="success" isBold>Watching</Lozenge>
          <Lozenge appearance="information">{`${groupLabel(cluster.group || DEFAULT_GROUP)}${cluster.serotype ? ` ${cluster.serotype}` : ''}`}</Lozenge>
        </Inline>
        <Text size="small" color="color.text.subtle">
          {`NCBI release ${cluster.release}${cluster.clustersPublished ? `, published ${longDate(cluster.clustersPublished)}` : ''}. `}
          <Link href={browserUrl(cluster.version)} openNewTab>Open in the NCBI Isolates Browser</Link>
        </Text>
        <GraphStatus key={`graph-${graphTick}`} version={cluster.version} />
        {data.stale ? (
          <SectionMessage appearance="warning" title={data.retired ? 'NCBI no longer publishes this cluster' : undefined}>
            <Text>{data.retired
              ? `${data.stale} This is the last version Cluster Watch read, and the Teamwork Graph keeps every version it saw. Find the cluster that now holds your index isolates and change the watch.`
              : `NCBI did not answer just now (${data.stale}); this is the last version Cluster Watch read.`}</Text>
          </SectionMessage>
        ) : null}
      </Stack>

      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Stack space="space.050">
          <Text size="small" weight="medium">Index isolates</Text>
          {indexMembers.map((m) => (
            <Inline key={m.run} space="space.100" alignBlock="center">
              <Lozenge appearance="discovery">{m.run}</Lozenge>
              <Text size="small">{`${m.country || 'country not stated'}, added ${longDate(m.added)}`}</Text>
            </Inline>
          ))}
        </Stack>
        <Box xcss={xcss({ width: '220px' })}>
          <Label labelFor="n-select">SNP threshold</Label>
          <Select inputId="n-select" options={N_OPTIONS} value={N_OPTIONS.find((o) => o.value === n) || { label: `${n} SNPs`, value: n }} onChange={(o) => setN(o.value)} />
        </Box>
        <Inline space="space.100">
          <Button appearance="primary" onClick={checkNow} isDisabled={checking}>{checking ? 'Checking NCBI' : 'Check now'}</Button>
          {BRIEF ? <Button onClick={() => writeBriefFor(null)} isDisabled={!!writing}>{writing === 'now' ? 'Writing the brief' : "Write this week's brief"}</Button> : null}
          <Button appearance="subtle" onClick={() => setEditing(true)}>Change watch</Button>
        </Inline>
      </Inline>

      {checkResult ? <CheckResult res={checkResult} /> : null}
      {BRIEF ? <BriefResult res={briefResult} /> : null}
      {BRIEF && data.brief && !briefResult ? (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text size="small" color="color.text.subtle">Latest weekly brief:</Text>
          <Link href={data.brief.url} openNewTab>{data.brief.title}</Link>
        </Inline>
      ) : null}

      <Tabs id="cluster-watch-tabs">
        <TabList>
          <Tab>Now</Tab>
          <Tab>{replayTitle}</Tab>
          <Tab>Memory</Tab>
        </TabList>
        <TabPanel>
          <Box xcss={xcss({ paddingBlockStart: 'space.200', width: '100%' })}>
            <Stack space="space.300">
              <Inline space="space.150" shouldWrap>
                <Metric label="Isolates in the cluster" value={members.length} />
                <Metric label={`Within ${n} SNP${n === 1 ? '' : 's'} of an index isolate`} value={within.length} note={`${members.length - within.length} further away`} />
                <Metric label="Countries" value={countryList.filter(([c]) => c !== 'not stated').length} note={countryList.map(([c, k]) => `${c} ${k}`).join(', ')} />
                <Metric label="Latest isolate added" value={newest ? longDate(newest.added) : 'none'} note={newest ? `${newest.run || newest.target}, ${newest.country || 'country not stated'}` : null} />
              </Inline>

              <Tasks tasks={data.tasks} settingsPath={data.settingsPath} />

              <Stack space="space.100">
                <StackBarChart
                  data={chart}
                  xAccessor="month"
                  yAccessor="isolates"
                  colorAccessor="country"
                  title="Isolates added to NCBI each month"
                  subtitle="By the country each isolate was reported from"
                  height={300}
                />
                <Notices events={watch.events} members={members} />
              </Stack>

              {rings.length ? (
                <Stack space="space.100">
                  <StackBarChart
                    data={rings}
                    xAccessor="distance"
                    yAccessor="isolates"
                    colorAccessor="country"
                    title="How close the cluster sits to your index isolates"
                    subtitle={`SNP distance through the cluster's tree, by country. Everything past ${plural(n, 'SNP')} is gathered in the last bar.`}
                    height={260}
                  />
                  <Text size="small" color="color.text.subtlest">
                    {`Distances come from the SNP tree NCBI publishes with the cluster${unplaced ? `; ${plural(unplaced, 'isolate')} is not in the tree yet` : ''}.`}
                  </Text>
                </Stack>
              ) : null}

              <Stack space="space.100">
                <Heading size="small">Isolates</Heading>
                <Text size="small" color="color.text.subtle">{`Index isolates are highlighted. Green distances are within ${n} SNP${n === 1 ? '' : 's'} of the nearest index isolate.`}</Text>
                <DynamicTable head={head} rows={rows} rowsPerPage={10} defaultSortKey="added" defaultSortOrder="DESC" />
              </Stack>
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingBlockStart: 'space.200', width: '100%' })}>
            <Replay members={members} n={n} events={watch.events || NO_EVENTS} brief={brief} version={cluster.version} since={watch.since} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingBlockStart: 'space.200', width: '100%' })}>
            <Memory />
          </Box>
        </TabPanel>
      </Tabs>

      <Text size="small" color="color.text.subtlest">
        {`Watching since ${longDate(watch.since)}. Cluster Watch holds public isolate metadata from NCBI only; patient data stays in your case system.`}
      </Text>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>,
);
