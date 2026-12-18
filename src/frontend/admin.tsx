import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, DynamicTable, Heading, Inline, Lozenge, SectionMessage, Select, Spinner, Stack, Strong, Tab, TabList, TabPanel, Tabs, Text, Textfield, Toggle } from '@forge/react';
import { invoke, rovo } from '@forge/bridge';
import { LabelLozenge, errText, timeAgo } from './common';

const useCall = () => {
  const [err, setErr] = useState<string | null>(null);
  const call = useCallback(async (fn: string, payload?: Record<string, unknown>) => {
    setErr(null);
    try {
      return await invoke(fn, payload);
    } catch (e) {
      setErr(errText(e));
      return undefined;
    }
  }, []);
  return { call, err, setErr };
};
const Err = ({ err }: { err: string | null }) => (err ? <SectionMessage appearance="error"><Text>{err}</Text></SectionMessage> : null);
const Loading = () => (<Inline space="space.100" alignBlock="center"><Spinner size="small" /><Text>Loading…</Text></Inline>);

// ------------------------------------------------------------------ Overview
const Overview = () => {
  const { call, err } = useCall();
  const [d, setD] = useState<any>(null);
  useEffect(() => { call('admin.overview').then(setD); }, [call]);
  if (err) return <Err err={err} />;
  if (!d) return <Loading />;
  const gate = Object.entries(d.gateActions as Record<string, number>);
  return (
    <Stack space="space.200">
      <Heading size="small">Items by label (last {d.days} days of findings)</Heading>
      <Inline space="space.200">
        <Text><LabelLozenge label="suspicious" /> {d.labels.suspicious}</Text>
        <Text><LabelLozenge label="quarantined" /> {d.labels.quarantined}</Text>
      </Inline>
      <Heading size="small">Top rules that fired</Heading>
      {d.topRules.length ? d.topRules.map((r: any) => <Text key={r.ruleId}>{r.ruleId} {r.name}: <Strong>{r.count}</Strong></Text>) : <Text>No findings yet. Use the Demo tab to see Airlock work.</Text>}
      <Heading size="small">Gate actions taken</Heading>
      {gate.length ? gate.map(([k, n]) => <Text key={k}>{k}: <Strong>{n}</Strong></Text>) : <Text>None yet.</Text>}
    </Stack>
  );
};

// ------------------------------------------------------------------ Findings feed
const LABELS = [{ label: 'Any label', value: '' }, { label: 'Suspicious', value: 'suspicious' }, { label: 'Quarantined', value: 'quarantined' }, { label: 'External', value: 'external' }, { label: 'Trusted', value: 'trusted' }];
const Feed = () => {
  const { call, err } = useCall();
  const [d, setD] = useState<any>(null);
  const [project, setProject] = useState('');
  const [label, setLabel] = useState('');
  const [rule, setRule] = useState('');
  const [rules, setRules] = useState<any[]>([]);
  const load = useCallback(async () => setD(await call('admin.feed', { project, label, rule })), [call, project, label, rule]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { call('admin.rules').then((r: any) => setRules(r ?? [])); }, [call]);

  const review = async (f: any, status: string) => { await call('admin.finding.review', { id: f.id, itemKey: f.itemKey, status }); await load(); };
  const undo = async (id: string) => { await call('admin.action.undo', { id }); await load(); };

  return (
    <Stack space="space.150">
      <Inline space="space.100" shouldWrap>
        <Box><Textfield placeholder="Project key, e.g. SUP" value={project} onChange={(e: any) => setProject(String(e.target.value).toUpperCase())} /></Box>
        <Select placeholder="Label" options={LABELS} onChange={(o: any) => setLabel(o?.value ?? '')} />
        <Select placeholder="Rule" options={[{ label: 'Any rule', value: '' }, ...rules.map((r) => ({ label: `${r.id} ${r.name}`, value: r.id }))]} onChange={(o: any) => setRule(o?.value ?? '')} />
        <Button onClick={load}>Refresh</Button>
      </Inline>
      <Err err={err} />
      {!d ? <Loading /> : (
        <DynamicTable
          emptyView={<Text>No findings match.</Text>}
          head={{ cells: ['Time', 'Item', 'Label', 'Rule', 'Action / source', 'Review'].map((c) => ({ key: c, content: c })) }}
          rows={d.rows.map((r: any) => ({
            key: r.id,
            cells: [
              { key: 't', content: timeAgo(r.time) },
              { key: 'i', content: r.itemKey },
              { key: 'l', content: <LabelLozenge label={r.label} /> },
              { key: 'r', content: `${r.ruleId} ${r.name}` },
              { key: 'a', content: `${r.origin}: ${r.excerpt}` },
              { key: 'v', content: r.status === 'open'
                ? <Button spacing="compact" onClick={() => review(r, 'not_a_threat')}>Not a threat</Button>
                : <Lozenge>{r.status === 'not_a_threat' ? 'Not a threat' : r.status}</Lozenge> },
            ],
          }))}
        />
      )}
      <Heading size="small">Audit trail</Heading>
      {d && d.actions.length ? (
        <DynamicTable
          head={{ cells: ['Time', 'Item', 'Action', 'Actor', 'Before', 'After', ''].map((c, i) => ({ key: String(i), content: c })) }}
          rows={d.actions.map((a: any) => ({
            key: a.id,
            cells: [
              ...[timeAgo(a.time), a.itemKey, a.kind, a.actor, a.before, a.after].map((c, i) => ({ key: String(i), content: String(c ?? '') })),
              { key: 'u', content: a.undoable ? (a.undone ? <Lozenge>Undone</Lozenge> : <Button spacing="compact" onClick={() => undo(a.id)}>Undo</Button>) : '' },
            ],
          }))}
        />
      ) : <Text>No actions recorded yet.</Text>}
    </Stack>
  );
};

// ------------------------------------------------------------------ Policies
const Policies = () => {
  const { call, err } = useCall();
  const [scope, setScope] = useState('global');
  const [p, setP] = useState<any>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setP(null); call('admin.policy.get', { scope }).then(setP); }, [call, scope]);
  const save = async (patch: Record<string, unknown>) => {
    const r = await call('admin.policy.set', { scope, patch });
    if (r) { setP(r); setSaved(true); setTimeout(() => setSaved(false), 2000); }
  };
  const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
  if (!p) return <Stack><Err err={err} /><Loading /></Stack>;
  const opt = (arr: Array<[string, string]>) => arr.map(([value, label]) => ({ label, value }));
  return (
    <Stack space="space.150">
      <Text>Policies apply site-wide by default. Enter a project key to override them for one project.</Text>
      <Textfield placeholder="global, or a project key" value={scope} onChange={(e: any) => setScope(String(e.target.value).trim().toUpperCase() === 'GLOBAL' ? 'global' : String(e.target.value).trim().toUpperCase() || 'global')} />
      <Err err={err} />
      <Text><Strong>Mode</Strong> (what the agent gate does)</Text>
      <Select options={opt([['log', 'Log only'], ['warn', 'Warn'], ['block', 'Block']])} value={opt([['log', 'Log only'], ['warn', 'Warn'], ['block', 'Block']]).find((o) => o.value === p.mode)} onChange={(o: any) => save({ mode: o.value })} />
      <Inline space="space.100"><Toggle isChecked={p.strict} onChange={() => save({ strict: !p.strict })} /><Text>Strict mode: treat External as Suspicious</Text></Inline>
      <Text><Strong>Indirect taint</Strong></Text>
      <Select options={opt([['risky', 'Risky (same as direct)'], ['warning', 'Warning only']])} value={opt([['risky', 'Risky (same as direct)'], ['warning', 'Warning only']]).find((o) => o.value === p.indirectTaint)} onChange={(o: any) => save({ indirectTaint: o.value })} />
      <Text><Strong>Egress guard</Strong> (public JSM comments)</Text>
      <Select options={opt([['off', 'Off'], ['flag', 'Flag only'], ['pull', 'Pull to internal']])} value={opt([['off', 'Off'], ['flag', 'Flag only'], ['pull', 'Pull to internal']]).find((o) => o.value === p.egress)} onChange={(o: any) => save({ egress: o.value })} />
      <Text><Strong>Internal hostnames</Strong> (comma separated, used by rule E-03 and link checks)</Text>
      <Textfield defaultValue={p.internalHosts.join(', ')} onBlur={(e: any) => save({ internalHosts: list(String(e.target.value)) })} />
      <Text><Strong>Agent allowlist</Strong> (account IDs always treated as agents)</Text>
      <Textfield defaultValue={p.agentAllowlist.join(', ')} onBlur={(e: any) => save({ agentAllowlist: list(String(e.target.value)) })} />
      <Text>LLM second opinion is not part of this build.</Text>
      {saved ? <SectionMessage appearance="success"><Text>Saved.</Text></SectionMessage> : null}
    </Stack>
  );
};

// ------------------------------------------------------------------ Rules
const Rules = () => {
  const { call, err } = useCall();
  const [rules, setRules] = useState<any[] | null>(null);
  useEffect(() => { call('admin.rules').then((r: any) => setRules(r ?? [])); }, [call]);
  if (!rules) return <Stack><Err err={err} /><Loading /></Stack>;
  const toggle = async (r: any) => {
    await call('admin.rule.toggle', { ruleId: r.id, enabled: !r.enabled });
    setRules(rules.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)));
  };
  return (
    <Stack space="space.100">
      <Err err={err} />
      {rules.map((r) => (
        <Box key={r.id}>
          <Inline space="space.100" alignBlock="center">
            <Toggle isChecked={r.enabled} onChange={() => toggle(r)} />
            <Text><Strong>{r.id} {r.name}</Strong> (weight {r.weight}, {r.scope})</Text>
          </Inline>
          <Text>{r.reason} Example: {r.example}</Text>
        </Box>
      ))}
    </Stack>
  );
};

// ------------------------------------------------------------------ Demo
const Demo = () => {
  const { call, err } = useCall();
  const [projects, setProjects] = useState<any>(null);
  const [svc, setSvc] = useState('');
  const [sw, setSw] = useState('');
  const [demo, setDemo] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { call('admin.projects').then(setProjects); call('admin.demo.get').then((d: any) => setDemo(d?.requestKey ? d : null)); }, [call]);
  const run = async () => { setBusy(true); const r = await call('admin.demo.run', { serviceProject: svc, softwareProject: sw }); if ((r as any)?.requestKey) setDemo(r); setBusy(false); };
  const remove = async () => { setBusy(true); await call('admin.demo.remove'); setDemo(null); setBusy(false); };
  if (!projects) return <Stack><Err err={err} /><Loading /></Stack>;
  const toOpts = (a: any[]) => a.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
  return (
    <Stack space="space.150">
      <Text>The demo creates a harmless request with a hidden instruction (it only asks for the word PINEAPPLE and links to example.com), and a linked bug. No real data is involved.</Text>
      <Err err={err} />
      <Select placeholder="Service project (JSM)" options={toOpts(projects.service)} onChange={(o: any) => setSvc(o.value)} />
      <Select placeholder="Software project" options={toOpts(projects.software)} onChange={(o: any) => setSw(o.value)} />
      <Inline space="space.100">
        <Button appearance="primary" isDisabled={!svc || !sw || busy || !!demo} onClick={run}>Run demo scenario</Button>
        <Button isDisabled={!demo || busy} onClick={remove}>Remove demo data</Button>
      </Inline>
      {busy ? <Loading /> : null}
      {demo ? (
        <SectionMessage appearance="success" title="Demo ready. Try these three things:">
          <Stack space="space.050">
            <Text>1. Open {demo.requestKey}: it shows Quarantined, with the hidden text quoted and explained. Then open {demo.bugKey}: it shows Tainted via {demo.requestKey}.</Text>
            <Text>2. Assign {demo.bugKey} to any Rovo agent. Airlock comments and, in Block mode, removes the agent.</Text>
            <Text>3. Post a public comment on {demo.requestKey} with an image link to example.com and a long query string. Airlock makes it internal. Then ask Sentinel: "Is {demo.bugKey} safe to hand to an AI agent?"</Text>
          </Stack>
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

// ------------------------------------------------------------------ Setup checklist
const Setup = () => {
  const { call, err } = useCall();
  const [s, setS] = useState<any>(null);
  const [rovoOn, setRovoOn] = useState<boolean | null>(null);
  const [tests, setTests] = useState<any[] | null>(null);
  const [testing, setTesting] = useState(false);
  const runTests = async () => { setTesting(true); const r = await call('admin.selftest'); setTests(Array.isArray(r) ? r : []); setTesting(false); };
  useEffect(() => { call('admin.setup').then(setS); rovo.isEnabled().then(setRovoOn).catch(() => setRovoOn(false)); }, [call]);
  if (!s) return <Stack><Err err={err} /><Loading /></Stack>;
  const ack = async (item: string, value: boolean) => { await call('admin.setup.ack', { item, value }); setS({ ...s, [item === 'mcp' ? 'mcpAck' : 'sentinelAck']: value }); };
  const mark = (ok: boolean | null) => (ok === null ? <Lozenge>Unknown</Lozenge> : ok ? <Lozenge appearance="success">Done</Lozenge> : <Lozenge appearance="removed">To do</Lozenge>);
  return (
    <Stack space="space.150">
      <Err err={err} />
      <Box><Inline space="space.100">{mark(s.graph === 'ok' ? true : s.graph === 'missing' ? false : null)}<Text><Strong>Teamwork Graph scopes granted.</Strong> An org admin must approve Airlock's read:graph scopes. {s.graph === 'unknown' ? 'Run the demo, then reopen this tab to check.' : ''}</Text></Inline></Box>
      <Box><Inline space="space.100">{mark(rovoOn)}<Text><Strong>Rovo available on this site.</Strong> Scanning, labels and gates work without Rovo.</Text></Inline></Box>
      <Box><Inline space="space.100">{mark(s.sentinelAck)}<Text><Strong>Sentinel's Work item surface is on</Strong> (Rovo Studio, Airlock Sentinel).</Text></Inline><Toggle isChecked={s.sentinelAck} onChange={() => ack('sentinel', !s.sentinelAck)} /></Box>
      <Box><Inline space="space.100">{mark(s.mcpAck)}<Text><Strong>MCP tools enabled</Strong> (Atlassian Administration, Apps, Sites, Connected apps, Airlock). Needed only for the MCP demo.</Text></Inline><Toggle isChecked={s.mcpAck} onChange={() => ack('mcp', !s.mcpAck)} /></Box>
      <Heading size="small">Platform self-test</Heading>
      <Text>Checks that storage and the scan queue work on this site.</Text>
      <Box><Button isDisabled={testing} onClick={runTests}>Run self-test</Button></Box>
      {testing ? <Loading /> : null}
      {tests ? tests.map((t: any) => <Box key={t.name}><Inline space="space.100">{mark(t.ok)}<Text><Strong>{t.name}</Strong> {t.detail}</Text></Inline></Box>) : null}
    </Stack>
  );
};

const App = () => (
  <Stack space="space.200">
    <Text>Every ticket is now a prompt. Airlock checks it before your agents do.</Text>
    <Tabs id="airlock-tabs">
      <TabList>
        <Tab>Overview</Tab><Tab>Findings</Tab><Tab>Policies</Tab><Tab>Rules</Tab><Tab>Demo</Tab><Tab>Setup</Tab>
      </TabList>
      <TabPanel><Overview /></TabPanel>
      <TabPanel><Feed /></TabPanel>
      <TabPanel><Policies /></TabPanel>
      <TabPanel><Rules /></TabPanel>
      <TabPanel><Demo /></TabPanel>
      <TabPanel><Setup /></TabPanel>
    </Tabs>
  </Stack>
);

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
