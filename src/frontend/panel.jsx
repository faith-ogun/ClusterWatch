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

  const submit = async (data) => {
    setSaving(true);
    setError(null);
    const res = await invoke('saveWatch', { pds: data.pds, indexRuns: data.indexRuns, n: Number(data.n) });
    setSaving(false);
    if (res && res.ok) onSaved();
    else setError(res && res.error ? res.error : 'The watch could not be saved.');
  };

  return (
    <Form onSubmit={handleSubmit(submit)}>
      <FormSection>
        <Stack space="space.200">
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

function Replay({ members, n, events, brief }) {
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
          title={`${gap.days} days from the NCBI match to the first outbreak report`}
          actions={[<SectionMessageAction key="go" onClick={() => setAt(matchIndex)}>{`Go to ${longDate(gap.matchDate)}`}</SectionMessageAction>]}
        >
          <Text>{`NCBI added ${gap.run} (${gap.country}) on ${longDate(gap.matchDate)}, ${plural(gap.snps, 'SNP')} from an index isolate. Cluster Watch would have raised a task that day. The first outbreak report followed on ${longDate(gap.eventDate)}: ${gap.eventLabel}.`}</Text>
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
          <Text>{s.label}</Text>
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
            <Text weight="medium">{s.tasks.length ? 'Tasks Cluster Watch raises on this investigation' : 'No task'}</Text>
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
            <Inline space="space.100">
              <Button appearance="default" onClick={() => brief.write(s.date)} isDisabled={brief.writing}>{brief.writing === s.date ? 'Writing the brief' : `Write the brief for the week to ${longDate(s.date)}`}</Button>
            </Inline>
          </Stack>
        </Box>
      )}
      <Text size="small" color="color.text.subtlest">Rebuilt from the date NCBI first saw each isolate. On 9 Dec 2026 this matched all four snapshots NCBI still keeps of this cluster (1 Feb, 1 Mar, 5 Apr and 3 May 2026).</Text>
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

// Whether this cluster version is in the Teamwork Graph and findable in Rovo. Asked for after
// the panel has drawn, so a slow graph never holds the cluster up.
function GraphStatus({ version }) {
  const [g, setG] = useState(null);
  useEffect(() => {
    let live = true;
    invoke('graphStatus', { version }).then((r) => live && setG(r)).catch(() => live && setG({ error: 'not available' }));
    return () => { live = false; };
  }, [version]);
  if (!g) return null;
  if (!g.connected) {
    return (
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge>Teamwork Graph not connected</Lozenge>
        <Text size="small" color="color.text.subtle">An admin connects "NCBI Pathogen Detection" in Atlassian Administration, Connected apps, to keep every cluster version after NCBI drops it at 30 days.</Text>
      </Inline>
    );
  }
  const indexed = g.status === 'INDEXED';
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Lozenge appearance={indexed ? 'success' : 'inprogress'}>{indexed ? 'Kept in the Teamwork Graph' : 'Teamwork Graph: indexing'}</Lozenge>
      <Text size="small" color="color.text.subtle">
        {g.error
          ? `The graph did not answer: ${g.error}`
          : indexed
            ? `${version} and its isolates are in the graph, so Rovo finds them by name. Kept after NCBI retires the version.`
            : `${version} is written; Rovo can find it once indexing finishes.`}
      </Text>
    </Inline>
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

function Panel() {
  const [data, setData] = useState(null);
  const [n, setN] = useState(null);
  const [editing, setEditing] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState(null);
  const [writing, setWriting] = useState(null);
  const [briefResult, setBriefResult] = useState(null);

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
    if (res && res.raised && res.raised.length) view.refresh().catch(() => {});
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

  const view = useMemo(() => {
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
  const { members, within, countries, chart, newest, rings, unplaced } = view;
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
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Heading size="medium">{cluster.version}</Heading>
          <Lozenge appearance="success" isBold>Watching</Lozenge>
          <Lozenge appearance="information">{`${cluster.group}${cluster.serotype ? ` ${cluster.serotype}` : ''}`}</Lozenge>
        </Inline>
        <Text size="small" color="color.text.subtle">
          {`NCBI release ${cluster.release}${cluster.clustersPublished ? `, published ${longDate(cluster.clustersPublished)}` : ''}. `}
          <Link href={browserUrl(cluster.version)} openNewTab>Open in the NCBI Isolates Browser</Link>
        </Text>
        <GraphStatus version={cluster.version} />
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
          <Button onClick={() => writeBriefFor(null)} isDisabled={!!writing}>{writing === 'now' ? 'Writing the brief' : "Write this week's brief"}</Button>
          <Button appearance="subtle" onClick={() => setEditing(true)}>Change watch</Button>
        </Inline>
      </Inline>

      {checkResult ? <CheckResult res={checkResult} /> : null}
      <BriefResult res={briefResult} />
      {data.brief && !briefResult ? (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text size="small" color="color.text.subtle">Latest weekly brief:</Text>
          <Link href={data.brief.url} openNewTab>{data.brief.title}</Link>
        </Inline>
      ) : null}

      <Tabs id="cluster-watch-tabs">
        <TabList>
          <Tab>Now</Tab>
          <Tab>{replayTitle}</Tab>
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
            <Replay members={members} n={n} events={watch.events || NO_EVENTS} brief={brief} />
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
