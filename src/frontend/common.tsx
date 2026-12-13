import React from 'react';
import { Lozenge, Text } from '@forge/react';

export type Label = 'trusted' | 'external' | 'suspicious' | 'quarantined' | 'unscanned';

// Every lozenge carries a text label, so colour is never the only signal.
const APPEARANCE: Record<Label, 'success' | 'inprogress' | 'moved' | 'removed' | 'default'> = {
  trusted: 'success',
  external: 'inprogress',
  suspicious: 'moved',
  quarantined: 'removed',
  unscanned: 'default',
};
const TEXT: Record<Label, string> = { trusted: 'Trusted', external: 'External', suspicious: 'Suspicious', quarantined: 'Quarantined', unscanned: 'Not scanned' };

export const LabelLozenge = ({ label }: { label: Label }) => (
  <Lozenge appearance={APPEARANCE[label] ?? 'default'} isBold>
    {TEXT[label] ?? String(label)}
  </Lozenge>
);
export const TaintedLozenge = () => (
  <Lozenge appearance="new" isBold>
    Tainted
  </Lozenge>
);

export function timeAgo(ms?: number): string {
  if (!ms) return 'never';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
}

export const errText = (e: unknown) => String((e as any)?.message ?? e ?? 'Something went wrong').replace(/^Error:\s*/, '');
export const Muted = ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>;
