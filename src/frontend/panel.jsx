// The Cluster Watch panel on a Jira work item, in Atlassian's own design kit (UI Kit).
// It shows the watched NCBI cluster, how it grew, and every isolate with its SNP distance
// to the nearest index isolate. Changing N recounts in the browser; nothing is refetched.

import React, { useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, EmptyState, ErrorMessage, Form, FormFooter, FormSection, Heading,
  HelperMessage, Inline, Label, Link, Lozenge, RequiredAsterisk, SectionMessage, Select, Spinner,
  Stack, StackBarChart, Tag, TagGroup, Text, Textfield, useForm, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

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

function WatchForm({ initial, onSaved, onCancel }) {
  const { handleSubmit, register, getFieldId, formState } = useForm({
    defaultValues: {
      pds: initial ? initial.pds : '',
      indexRuns: initial ? initial.indexRuns.join(', ') : '',
      n: initial ? String(initial.n) : '2',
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

function Panel() {
  const [data, setData] = useState(null);
  const [n, setN] = useState(null);
  const [editing, setEditing] = useState(false);
  const [loadError, setLoadError] = useState(null);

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
    return { members, within, countries, chart, newest };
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
        <WatchForm initial={data.watch} onSaved={() => { setEditing(false); load(); }} onCancel={data.watch ? () => setEditing(false) : null} />
      </Stack>
    );
  }
  if (data.error) {
    return <SectionMessage appearance="warning" title="NCBI could not be reached"><Text>{data.error}</Text></SectionMessage>;
  }

  const { cluster, watch } = data;
  const { members, within, countries, chart, newest } = view;
  const countryList = Object.entries(countries).sort((a, b) => b[1] - a[1]);
  const indexMembers = members.filter((m) => m.isIndex);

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
        {data.stale ? (
          <SectionMessage appearance="warning"><Text>{`NCBI did not answer just now (${data.stale}); this is the last version Cluster Watch read.`}</Text></SectionMessage>
        ) : null}
      </Stack>

      <Inline space="space.150" shouldWrap>
        <Metric label="Isolates in the cluster" value={members.length} />
        <Metric label={`Within ${n} SNP${n === 1 ? '' : 's'} of an index isolate`} value={within.length} note={`${members.length - within.length} further away`} />
        <Metric label="Countries" value={countryList.filter(([c]) => c !== 'not stated').length} note={countryList.map(([c, k]) => `${c} ${k}`).join(', ')} />
        <Metric label="Latest isolate added" value={newest ? longDate(newest.added) : 'none'} note={newest ? `${newest.run || newest.target}, ${newest.country || 'country not stated'}` : null} />
      </Inline>

      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Stack space="space.050">
          <Text size="small" weight="medium">Index isolates</Text>
          <TagGroup>
            {indexMembers.map((m) => <Tag key={m.run} text={`${m.run} · ${m.country || 'not stated'} · ${longDate(m.added)}`} color="purpleLight" />)}
          </TagGroup>
        </Stack>
        <Box xcss={xcss({ width: '220px' })}>
          <Label labelFor="n-select">SNP threshold</Label>
          <Select inputId="n-select" options={N_OPTIONS} value={N_OPTIONS.find((o) => o.value === n) || { label: `${n} SNPs`, value: n }} onChange={(o) => setN(o.value)} />
        </Box>
        <Button appearance="subtle" onClick={() => setEditing(true)}>Change watch</Button>
      </Inline>

      <StackBarChart
        data={chart}
        xAccessor="month"
        yAccessor="isolates"
        colorAccessor="country"
        title="Isolates added to NCBI each month"
        subtitle="By the country each isolate was reported from"
        height={300}
      />

      <Stack space="space.100">
        <Heading size="small">Isolates</Heading>
        <Text size="small" color="color.text.subtle">{`Index isolates are highlighted. Green distances are within ${n} SNP${n === 1 ? '' : 's'} of the nearest index isolate.`}</Text>
        <DynamicTable head={head} rows={rows} rowsPerPage={10} defaultSortKey="added" defaultSortOrder="DESC" />
      </Stack>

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
