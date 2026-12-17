// Cluster Watch settings, a Jira admin page: one person per role, who then owns the tasks the
// check raises, and the default SNP threshold for new watches.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Heading, Inline, Label, Lozenge, SectionMessage, SectionMessageAction, Select, Spinner, Stack, Text, UserPicker, xcss,
} from '@forge/react';
import { invoke, router } from '@forge/bridge';

const N_OPTIONS = [0, 1, 2, 3, 5, 10].map((n) => ({ label: `${n} SNP${n === 1 ? '' : 's'}`, value: n }));
const card = xcss({ backgroundColor: 'color.background.neutral.subtle', borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius', padding: 'space.200' });


// The demo loader: four steps run one after another, each shown as it finishes.
const STEPS = [
  { key: 'space', label: 'Jira space "Outbreak investigations" (OI)' },
  { key: 'investigation', label: 'Sprouted seeds 2026, watching NCBI cluster PDS000253857' },
  { key: 'check', label: 'Changes since 14 Feb 2026 raised as tasks' },
  { key: 'brief', label: 'Confluence brief for 9 to 15 Feb 2026, the week Irish isolates joined' },
  { key: 'live', label: 'Sicilian tomatoes, a cluster still growing today' },
  { key: 'closed', label: 'US sprouts 2025, a closed investigation whose cluster grew again' },
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longDate = (iso) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

function stepDetail(step, r) {
  if (!r) return null;
  if (!r.ok) return step === 'brief' ? `${r.error} The weekly brief needs Confluence on this site; everything else works without it.` : r.error;
  if (r.skipped && (step === 'check' || step === 'live' || step === 'closed')) return `Already loaded: ${r.tasks.length} tasks (${r.tasks.join(', ')}).`;
  if (step === 'space') return r.created ? `Made the space ${r.key}.` : `Using ${r.key}, already on this site.`;
  if (step === 'investigation') return `${r.key}${r.owners && r.owners !== 'kept' ? `, assigned to ${r.owners}, who owns every kind of task for now (change it below)` : ''}.`;
  if (step === 'check') {
    if (r.skipped) return `Already loaded: ${r.tasks.length} tasks (${r.tasks.join(', ')}).`;
    const graph = r.graph ? ' This version of the cluster is now kept in the Teamwork Graph.' : ' The Teamwork Graph connector is not connected yet, so this version is not kept there (setup step 2).';
    return `${r.added} isolates added to the cluster since 14 Feb 2026, raised as tasks ${r.tasks.join(', ')}.${graph}`;
  }
  if (step === 'brief') return `Written: ${r.title}.`;
  if (step === 'live') {
    if (r.skipped) return `Already loaded: ${r.tasks.length} tasks (${r.tasks.join(', ')}).`;
    if (!r.added) return `${r.key}, watching ${r.version} from ${longDate(r.from)}: nothing has joined this cluster since then. The hourly check raises a task as soon as something does.`;
    return `${r.key}, watching ${r.version} from ${longDate(r.from)}: ${r.added} isolate${r.added === 1 ? '' : 's'} joined since${r.tasks.length ? `, raised as tasks ${r.tasks.join(', ')}` : ', none of them close enough to the index isolates to raise a task'}.`;
  }
  if (step === 'closed') {
    if (r.skipped) return `Already loaded: ${r.tasks.length} tasks (${r.tasks.join(', ')}).`;
    const shut = r.closedAs ? `${r.key} is closed (${r.closedAs}), and ` : `${r.key}: `;
    if (!r.added) return `${shut}nothing has joined its cluster since ${longDate(r.from)}.`;
    return `${shut}${r.added} isolate${r.added === 1 ? '' : 's'} joined its cluster afterwards${r.tasks.length ? `, raising ${r.tasks.join(', ')}` : ''}.`;
  }
  return null;
}

function StepRow({ step, result, active }) {
  let status = <Lozenge>Waiting</Lozenge>;
  if (active) status = <Spinner size="small" label="Working" />;
  else if (result && result.ok) status = <Lozenge appearance="success">Done</Lozenge>;
  else if (result) status = <Lozenge appearance={step.key === 'brief' ? 'moved' : 'removed'}>{step.key === 'brief' ? 'Skipped' : 'Failed'}</Lozenge>;
  const detail = stepDetail(step.key, result);
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center">{status}<Text>{step.label}</Text></Inline>
      {detail ? <Text>{detail}</Text> : null}
    </Stack>
  );
}

function Demo({ initial, onLoaded }) {
  const [running, setRunning] = useState(false);
  const [current, setCurrent] = useState(null);
  const [res, setRes] = useState({});
  const started = Object.keys(res).length > 0 || running;

  const run = async () => {
    setRunning(true);
    setRes({});
    const out = {};
    for (const step of STEPS) {
      setCurrent(step.key);
      const r = await invoke('demoStep', { step: step.key }).catch((e) => ({ ok: false, error: String(e && e.message ? e.message : e) }));
      out[step.key] = r;
      setRes({ ...out });
      if (!r.ok) break;
    }
    setCurrent(null);
    setRunning(false);
    onLoaded();
  };

  const key = (res.investigation && res.investigation.key) || (initial && initial.key);
  const loaded = res.check ? res.check.ok : !!(initial && initial.tasks);
  const brief = (res.brief && res.brief.ok && res.brief) || (!started && initial && initial.brief) || null;

  return (
    <Box xcss={card}>
      <Stack space="space.200">
        <Heading size="small">Try it on a real outbreak</Heading>
        <Text>Loads three real outbreaks and their real NCBI clusters. The 2026 Salmonella Bovismorbificans outbreak from sprouted seeds is watched as it stood on 14 Feb 2026, the day before Irish isolates matched it, then caught up to today: each change since becomes a task with an owner and a due date, and the Confluence brief for that week is written. Beside it: the Sicilian tomato cluster, which still gains isolates most weeks, and a US sprouts investigation that was closed in 2025 and whose cluster grew again a year later. It takes about a minute.</Text>
        {!started && initial && initial.key ? <Text>{`Loaded on ${longDate(initial.at)}: ${initial.key}. Loading it again is safe; it never raises the same tasks twice.`}</Text> : null}
        <Inline space="space.150" alignBlock="center">
          <Button appearance="primary" onClick={run} isDisabled={running}>{running ? 'Loading' : 'Load the demo investigation'}</Button>
        </Inline>
        {started ? <Stack space="space.150">{STEPS.map((step) => <StepRow key={step.key} step={step} result={res[step.key]} active={current === step.key} />)}</Stack> : null}
        {!running && key && loaded ? (
          <SectionMessage
            appearance="success"
            title={`Ready: ${key}`}
            actions={[
              <SectionMessageAction key="open" onClick={() => router.navigate(`/browse/${key}`)}>Open the investigation</SectionMessageAction>,
              ...(brief ? [<SectionMessageAction key="brief" onClick={() => router.open(brief.url)}>Open the brief</SectionMessageAction>] : []),
            ]}
          >
            <Text>{`On ${key}, the Cluster Watch panel shows the cluster, its tasks and the Replay tab, which steps through 2026 day by day. The space also holds a cluster that is still growing and a closed investigation that grew again. Then open Ask Rovo, choose the Cluster Watch agent and try one of its suggested questions.`}</Text>
          </SectionMessage>
        ) : null}
      </Stack>
    </Box>
  );
}

function Settings() {
  const [data, setData] = useState(null);
  const [roles, setRoles] = useState({});
  const [n, setN] = useState(2);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);

  const [version, setVersion] = useState(0);

  const load = () =>
    invoke('getSettings').then((d) => {
      setData(d);
      setN(d.n);
      const r = {};
      for (const role of d.roleList) if (d.roles[role.key]) r[role.key] = { id: d.roles[role.key], name: d.names[role.key] };
      setRoles(r);
      setVersion((v) => v + 1);
    });

  useEffect(() => { load(); }, []);

  if (!data) return <Inline space="space.100" alignBlock="center"><Spinner size="small" /><Text>Loading settings</Text></Inline>;

  const save = async () => {
    setSaving(true);
    setResult(null);
    const res = await invoke('saveSettings', { roles, n }).catch((e) => ({ ok: false, error: String(e && e.message ? e.message : e) }));
    setSaving(false);
    setResult(res);
  };

  const assigned = result && Array.isArray(result.assigned) ? result.assigned.filter((a) => a.ok).map((a) => a.key) : [];

  return (
    <Stack space="space.300">
      <Demo initial={data.demo} onLoaded={load} />

      <Stack space="space.100">
        <Text>Each change Cluster Watch finds in a watched NCBI cluster becomes a task on the investigation. Pick the person who does each job in your team; their tasks are assigned to them with a due date.</Text>
      </Stack>

      <Box xcss={card}>
        <Stack space="space.250">
          <Heading size="small">Who owns each kind of task</Heading>
          {data.roleList.map((role) => (
            <UserPicker
              key={`${role.key}-${version}`}
              name={role.key}
              label={role.name}
              description={role.does}
              placeholder="Choose a person"
              defaultValue={data.roles[role.key] || undefined}
              onChange={(user) => setRoles((r) => ({ ...r, [role.key]: user ? { id: user.id, name: user.name } : undefined }))}
            />
          ))}
        </Stack>
      </Box>

      <Box xcss={card}>
        <Stack space="space.150">
          <Heading size="small">Default SNP threshold</Heading>
          <Text>New isolates within this many SNPs of an investigation's index isolates count as growth. Each watch can change it.</Text>
          <Box xcss={xcss({ width: '220px' })}>
            <Label labelFor="default-n">Threshold</Label>
            <Select inputId="default-n" options={N_OPTIONS} value={N_OPTIONS.find((o) => o.value === n) || { label: `${n} SNPs`, value: n }} onChange={(o) => setN(o.value)} />
          </Box>
        </Stack>
      </Box>

      <Inline space="space.150" alignBlock="center">
        <Button appearance="primary" onClick={save} isDisabled={saving}>{saving ? 'Saving' : 'Save settings'}</Button>
      </Inline>

      {result && !result.ok ? <SectionMessage appearance="error" title="Not saved"><Text>{result.error}</Text></SectionMessage> : null}
      {result && result.ok ? (
        <SectionMessage appearance="success" title="Saved">
          <Text>{assigned.length ? `Open tasks now assigned to their owners: ${assigned.join(', ')}.` : 'New tasks will be assigned to these people.'}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Settings />
  </React.StrictMode>,
);
