// Cluster Watch settings, a Jira admin page: one person per role, who then owns the tasks the
// check raises, and the default SNP threshold for new watches.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Heading, Inline, Label, SectionMessage, Select, Spinner, Stack, Text, UserPicker, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const N_OPTIONS = [0, 1, 2, 3, 5, 10].map((n) => ({ label: `${n} SNP${n === 1 ? '' : 's'}`, value: n }));
const card = xcss({ backgroundColor: 'color.background.neutral.subtle', borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius', padding: 'space.200' });

function Settings() {
  const [data, setData] = useState(null);
  const [roles, setRoles] = useState({});
  const [n, setN] = useState(2);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    invoke('getSettings').then((d) => {
      setData(d);
      setN(d.n);
      const r = {};
      for (const role of d.roleList) if (d.roles[role.key]) r[role.key] = { id: d.roles[role.key], name: d.names[role.key] };
      setRoles(r);
    });
  }, []);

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
      <Stack space="space.100">
        <Heading size="large">Cluster Watch</Heading>
        <Text>Each change Cluster Watch finds in a watched NCBI cluster becomes a task on the investigation. Pick the person who does each job in your team; their tasks are assigned to them with a due date.</Text>
      </Stack>

      <Box xcss={card}>
        <Stack space="space.250">
          <Heading size="small">Who owns each kind of task</Heading>
          {data.roleList.map((role) => (
            <UserPicker
              key={role.key}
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
