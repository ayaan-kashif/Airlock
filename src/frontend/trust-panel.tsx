import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, Code, Heading, Inline, SectionMessage, Spinner, Stack, Strong, Text, useProductContext } from '@forge/react';
import { invoke, rovo } from '@forge/bridge';
import { LabelLozenge, TaintedLozenge, errText, timeAgo } from './common';

const App = () => {
  const ctx = useProductContext();
  const issueKey: string | undefined = (ctx as any)?.extension?.issue?.key;
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>('load');
  const [err, setErr] = useState<string | null>(null);
  const [rovoOn, setRovoOn] = useState(false);

  const call = useCallback(async (fn: string, tag: string) => {
    setBusy(tag);
    setErr(null);
    try {
      const r = await invoke(fn);
      if ((r as any)?.error) setErr((r as any).error);
      setData(r);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    call('trust.get', 'load');
    rovo.isEnabled().then(setRovoOn).catch(() => setRovoOn(false));
  }, [call]);

  // While the scan queue is working on a brand-new item, poll a few times.
  useEffect(() => {
    if (data?.state !== 'not-scanned') return;
    let n = 0;
    const t = setInterval(async () => {
      if (++n > 6) return clearInterval(t);
      try {
        const r: any = await invoke('trust.get');
        if (r?.state !== 'not-scanned') {
          setData(r);
          clearInterval(t);
        }
      } catch {
        /* ignore */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [data?.state]);

  if (busy === 'load' && !data) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Scanning…</Text>
      </Inline>
    );
  }
  if (err && !data) {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="error" title="Airlock couldn't read this item">
          <Text>{err}</Text>
        </SectionMessage>
        <Button onClick={() => call('trust.get', 'load')}>Retry</Button>
      </Stack>
    );
  }
  if (!data) return null;

  if (data.state === 'not-scanned') {
    return (
      <Stack space="space.100">
        <LabelLozenge label="unscanned" />
        <Text>Not scanned yet. Airlock labels items when they are created or edited; this one may be older than the install.</Text>
        <Button appearance="primary" isDisabled={busy === 'rescan'} onClick={() => call('trust.rescan', 'rescan')}>
          Scan now
        </Button>
        {err ? <Text>{err}</Text> : null}
      </Stack>
    );
  }
  if (data.state === 'error') {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="error" title="Airlock couldn't scan this item">
          <Text>The error is in the findings feed. Until it is scanned, agents treat a customer-written item as External.</Text>
        </SectionMessage>
        <Button isDisabled={busy === 'rescan'} onClick={() => call('trust.rescan', 'rescan')}>
          Retry
        </Button>
      </Stack>
    );
  }

  const findings: any[] = data.findings ?? [];
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <LabelLozenge label={data.label} />
        {data.tainted ? <TaintedLozenge /> : null}
        <Text>
          <Strong>Score {data.score}/100</Strong>
        </Text>
      </Inline>
      <Text>Last scan {timeAgo(data.scannedAt)}. Author: {data.provenance === 'customer' ? 'outside customer' : data.provenance === 'app' ? 'app or agent' : 'internal'}.</Text>

      {findings.length === 0 && !data.tainted ? <Text>No risky content found.</Text> : null}

      {findings.length ? (
        <Stack space="space.100">
          <Heading size="xsmall">Why</Heading>
          {findings.map((f) => (
            <Box key={f.id}>
              <Text>
                <Strong>{f.name}</Strong> ({f.ruleId}, {f.severity}): {f.reason}
              </Text>
              {f.excerpt ? <Code>{f.excerpt}</Code> : null}
            </Box>
          ))}
        </Stack>
      ) : null}

      {data.tainted ? (
        <Stack space="space.050">
          <Heading size="xsmall">Tainted via</Heading>
          {data.taint.map((t: any) => (
            <Text key={t.sourceKey}>
              {t.sourceKey}, {t.linkType}, {t.hops} hop{t.hops > 1 ? 's' : ''} ({t.sourceLabel})
            </Text>
          ))}
        </Stack>
      ) : null}

      {err ? (
        <SectionMessage appearance="warning">
          <Text>{err}</Text>
        </SectionMessage>
      ) : null}

      <Inline space="space.100" shouldWrap>
        <Button isDisabled={busy === 'rescan'} onClick={() => call('trust.rescan', 'rescan')}>
          Rescan
        </Button>
        {rovoOn && issueKey ? (
          <Button
            onClick={() =>
              rovo.open({ type: 'forge', agentKey: 'airlock-sentinel', agentName: 'Airlock Sentinel', prompt: `Is ${issueKey} safe to hand to an AI agent? Why was it flagged?` })
            }
          >
            Investigate with Sentinel
          </Button>
        ) : null}
        <Button appearance="warning" isDisabled={busy === 'quarantine'} onClick={() => call('trust.quarantine', 'quarantine')}>
          Quarantine
        </Button>
        {data.isAdmin ? (
          <Button appearance="subtle" isDisabled={busy === 'notThreat'} onClick={() => call('trust.notThreat', 'notThreat')}>
            Mark as not a threat
          </Button>
        ) : null}
      </Inline>
      {!rovoOn ? <Text>Rovo isn't enabled on this site, so the Sentinel button is hidden.</Text> : null}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
