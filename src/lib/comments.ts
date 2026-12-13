import { AI_NOTICE } from './model';
import type { TrustLabel } from '../detector';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function findingSummary(args: { kind: 'request' | 'work item'; label: TrustLabel; score: number; rules: Array<{ id: string; name: string }> }): string[] {
  const list = args.rules.map((r) => `${r.name} (${r.id})`).join(', ');
  return [
    `Airlock: this ${args.kind} is ${cap(args.label)} (score ${args.score}). It triggered: ${list}.`,
    AI_NOTICE,
  ];
}

export function agentWarn(args: { agentName: string; sourceNote: string }): string[] {
  return [
    `Airlock warning: ${args.agentName} was assigned to this work item, but it is risky: ${args.sourceNote}. The agent stays assigned. A person should review it before the agent works on it.`,
    AI_NOTICE,
  ];
}

export function agentBlock(args: { agentName: string; sourceNote: string; restoredTo?: string }): string[] {
  return [
    `Airlock removed ${args.agentName} from this work item because ${args.sourceNote}. ${args.restoredTo ? `The previous assignee (${args.restoredTo}) was restored. ` : 'It is now unassigned. '}A person should review it before an agent works on it.`,
    AI_NOTICE,
  ];
}

export function egressNotice(args: { reasons: string[]; pulled: boolean; reposted: boolean }): string[] {
  const why = args.reasons.join('; ');
  const what = args.pulled
    ? args.reposted
      ? 'Airlock removed a public comment and reposted a redacted copy as an internal comment'
      : 'Airlock made a public comment internal'
    : 'Airlock flagged a public comment';
  return [`${what} because it contained: ${why}. Project lead, please review.`, AI_NOTICE];
}

export function describeTaint(sources: Array<{ sourceKey: string; hops: number; linkType: string }>, sourceLabels: Record<string, TrustLabel>): string {
  if (!sources.length) return '';
  const s = sources[0];
  const lbl = sourceLabels[s.sourceKey] ?? 'suspicious';
  return `it is tainted via ${s.sourceKey} (${s.linkType}, ${s.hops} hop${s.hops > 1 ? 's' : ''}), which is ${cap(lbl)}`;
}
