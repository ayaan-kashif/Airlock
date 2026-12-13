import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Heading, Inline, SectionMessage, Spinner, Stack, Strong, Text, Link } from '@forge/react';
import { invoke } from '@forge/bridge';
import { LabelLozenge, TaintedLozenge, errText } from './common';

const TITLES: Record<string, string> = {
  workItem: 'Work items', pullRequest: 'Pull requests', commit: 'Commits', branch: 'Branches', build: 'Builds',
  deployment: 'Deployments', design: 'Designs', repository: 'Repositories', other: 'Other',
};

const App = () => {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    invoke('blast.get').then(setData).catch((e) => setErr(errText(e)));
  }, []);

  if (err) return <SectionMessage appearance="error" title="Blast radius unavailable"><Text>{err}</Text></SectionMessage>;
  if (!data) return (<Inline space="space.100" alignBlock="center"><Spinner size="small" /><Text>Loading connected items…</Text></Inline>);

  const groups: Record<string, any[]> = {};
  for (const n of data.neighbours) (groups[n.kind] ??= []).push(n);

  return (
    <Stack space="space.150">
      {data.status === 'scopes-missing' ? (
        <SectionMessage appearance="warning" title="Teamwork Graph access isn't granted">
          <Text>Ask an org admin to approve Airlock's graph scopes. Linked work items below come from Jira links only. See the setup checklist in Jira settings, Apps, Airlock.</Text>
        </SectionMessage>
      ) : null}
      {data.status === 'unavailable' || data.status === 'error' ? (
        <SectionMessage appearance="information"><Text>Teamwork Graph could not be reached; showing Jira links only.</Text></SectionMessage>
      ) : null}
      {data.neighbours.length === 0 ? <Text>Nothing else is connected to this item.</Text> : null}
      {Object.entries(groups).map(([kind, items]) => (
        <Stack key={kind} space="space.075">
          <Heading size="xsmall">{TITLES[kind] ?? kind} ({items.length})</Heading>
          {items.map((n) => (
            <Inline key={n.id} space="space.100" alignBlock="center" shouldWrap>
              <Text><Strong>{n.key ?? ''}</Strong> {n.title !== n.key ? n.title : ''} <Text>({n.relation})</Text></Text>
              {n.kind === 'workItem' && n.label ? <LabelLozenge label={n.label} /> : null}
              {n.tainted ? <TaintedLozenge /> : null}
            </Inline>
          ))}
        </Stack>
      ))}
      {data.commentCount ? <Text>{data.commentCount} recent comment(s) on this item.</Text> : null}
      <Text>Pull requests and development items share this item's context. If a source is Suspicious, treat what they carry with care.</Text>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
