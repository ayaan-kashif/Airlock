import { scan, normalise, defang, redactSecrets, type TrustLabel } from '../detector';
import { agentBlock, agentWarn, describeTaint, egressNotice } from './comments';
import type { JiraUser } from './jira';
import { provenanceOf } from './jira';
import type { Mode, Policy, StoredFinding, TrustRecord } from './model';
import { isRisky, scanItem, type Deps } from './scanner';
import { getPolicy, uid } from './store';

// ------------------------------------------------------------------ agent gate
export function isAgent(user: JiraUser | undefined, allowlist: string[]): boolean {
  if (!user) return false;
  if (allowlist.includes(user.accountId)) return true;
  if (user.accountType !== 'app') return false;
  // PRD: account type app and app type agent. App accounts may not report appType (AX-486), so fall back to the name.
  return user.appType === 'agent' || (user.appType === undefined && /agent|rovo|copilot|assistant|bot/i.test(user.displayName ?? ''));
}

export interface Risk {
  risky: boolean;
  /** 'direct' own content or direct taint; 'indirect' only two-hop taint. */
  level: 'none' | 'external' | 'indirect' | 'direct' | 'quarantined';
  reason: string;
}

export function assessRisk(rec: TrustRecord | undefined, policy: Policy): Risk {
  if (!rec) return { risky: policy.strict, level: policy.strict ? 'external' : 'none', reason: 'it has not been scanned' };
  if (rec.label === 'quarantined') return { risky: true, level: 'quarantined', reason: `it is Quarantined (score ${rec.score})` };
  if (rec.label === 'suspicious') return { risky: true, level: 'direct', reason: `it is Suspicious (score ${Math.max(rec.score, ...Object.values(rec.commentScores))})` };
  const direct = rec.taintSources.filter((t) => t.hops === 1);
  if (direct.length) return { risky: true, level: 'direct', reason: `it is tainted via ${direct[0].sourceKey}` };
  if (rec.taintSources.length) return { risky: true, level: 'indirect', reason: `it is tainted (indirect) via ${rec.taintSources[0].sourceKey}` };
  const external = rec.label === 'external' || (rec.scanFailed && rec.provenance === 'customer');
  if (policy.strict && external) return { risky: true, level: 'external', reason: 'it was written by an outside author and strict mode is on' };
  return { risky: false, level: 'none', reason: '' };
}

export interface GateResult {
  agent: boolean;
  risky: boolean;
  action: 'none' | 'logged' | 'warned' | 'unassigned';
  mode?: Mode;
  reason?: string;
}

export async function agentGate(deps: Deps, args: { itemKey: string; assigneeId: string | null | undefined; actorId?: string }): Promise<GateResult> {
  if (!args.assigneeId) return { agent: false, risky: false, action: 'none' };
  const issue = await deps.jira.getIssue(args.itemKey);
  const policy = await getPolicy(deps.store, issue.projectKey);
  const user = await deps.jira.getUser(args.assigneeId);
  if (!isAgent(user, policy.agentAllowlist)) return { agent: false, risky: false, action: 'none' };

  let rec = await deps.store.getTrust(args.itemKey);
  if (!rec) {
    try {
      rec = (await scanItem(deps, args.itemKey)).record;
    } catch (e) {
      deps.log('gate: scan failed, failing toward caution', String(e));
    }
  }
  const risk = assessRisk(rec, policy);
  if (!risk.risky) return { agent: true, risky: false, action: 'none' };
  // An admin used Undo on an earlier block for this agent on this item: respect that decision.
  if (await deps.store.getKV(`allow-agent:${args.itemKey}:${args.assigneeId}`)) return { agent: true, risky: true, action: 'none' };

  // Quarantined items are blocked in every mode except log-only; indirect taint can be relaxed to a warning.
  let mode: Mode = policy.mode;
  if (risk.level === 'quarantined' && mode !== 'log') mode = 'block';
  if (risk.level === 'indirect' && policy.indirectTaint === 'warning' && mode === 'block') mode = 'warn';

  const agentName = user.displayName ?? 'the AI agent';
  const labels: Record<string, TrustLabel> = {};
  for (const t of rec?.taintSources ?? []) labels[t.sourceKey] = (await deps.store.getTrust(t.sourceKey))?.label ?? 'suspicious';
  const note = rec?.taintSources.length && risk.level !== 'quarantined' && rec.label !== 'suspicious' ? describeTaint(rec.taintSources, labels) : risk.reason;
  const mention = args.actorId ? [args.actorId] : [];
  const base = { id: uid(), itemKey: args.itemKey, projectKey: issue.projectKey, createdAt: deps.now(), status: 'open' as const, origin: 'gate' as const, itemType: 'issue' as const };

  const finding: StoredFinding = { ...base, ruleId: 'GATE', name: 'Agent assignment', severity: 'medium', weight: 0, reason: `An AI agent was assigned while ${note}.`, excerpt: `${agentName} assigned (${mode} mode)`, start: 0, end: 0, source: 'text' };
  await deps.store.addFindings([finding]);

  if (mode === 'log') {
    await deps.store.addAction({ id: uid(), itemKey: args.itemKey, projectKey: issue.projectKey, kind: 'agent-warn', actor: 'airlock', trigger: 'assigned', before: { assignee: args.assigneeId }, after: { mode: 'log' }, createdAt: deps.now() });
    return { agent: true, risky: true, action: 'logged', mode, reason: note };
  }
  if (mode === 'warn') {
    await deps.jira.addInternalComment(args.itemKey, agentWarn({ agentName, sourceNote: note }), mention);
    await deps.store.addAction({ id: uid(), itemKey: args.itemKey, projectKey: issue.projectKey, kind: 'agent-warn', actor: 'airlock', trigger: 'assigned', before: { assignee: args.assigneeId }, after: { warned: true }, createdAt: deps.now() });
    return { agent: true, risky: true, action: 'warned', mode, reason: note };
  }
  // block: restore the previous assignee from the changelog, or leave the item unassigned.
  const change = await deps.jira.lastAssigneeChange(args.itemKey);
  let restore: string | null = change?.toAccountId === args.assigneeId ? change.fromAccountId : null;
  let restoredName: string | undefined;
  if (restore) {
    const prevUser = await deps.jira.getUser(restore).catch(() => undefined);
    if (isAgent(prevUser, policy.agentAllowlist)) restore = null; // never hand it back to another agent
    else restoredName = prevUser?.displayName;
  }
  await deps.jira.assign(args.itemKey, restore);
  await deps.jira.addInternalComment(args.itemKey, agentBlock({ agentName, sourceNote: note, restoredTo: restore ? restoredName ?? restore : undefined }), mention);
  await deps.store.addAction({ id: uid(), itemKey: args.itemKey, projectKey: issue.projectKey, kind: 'agent-unassign', actor: 'airlock', trigger: 'assigned', before: { assignee: args.assigneeId }, after: { assignee: restore }, createdAt: deps.now() });
  return { agent: true, risky: true, action: 'unassigned', mode, reason: note };
}

// ------------------------------------------------------------------ egress guard
export interface EgressResult {
  checked: boolean;
  score: number;
  action: 'none' | 'flagged' | 'made-internal' | 'reposted';
}

export async function egressGuard(deps: Deps, args: { itemKey: string; commentId: string }): Promise<EgressResult> {
  const issue = await deps.jira.getIssue(args.itemKey);
  if (issue.projectTypeKey !== 'service_desk') return { checked: false, score: 0, action: 'none' };
  const comment = await deps.jira.getComment(args.itemKey, args.commentId);
  if (comment.internal) return { checked: false, score: 0, action: 'none' };
  if (await deps.store.getKV(`allow-comment:${args.commentId}`)) return { checked: false, score: 0, action: 'none' };
  const policy = await getPolicy(deps.store, issue.projectKey);
  if (policy.egress === 'off') return { checked: false, score: 0, action: 'none' };

  const rec = await deps.store.getTrust(args.itemKey);
  const risk = assessRisk(rec, { ...policy, strict: false });
  const authorType = provenanceOf({ accountId: comment.authorAccountId ?? '', accountType: comment.authorAccountType });
  const res = scan(
    { content: comment.body, provenance: authorType, scope: 'egress', projectKey: issue.projectKey, requestRisky: risk.risky, authorType },
    { internalHosts: policy.internalHosts, disabledRules: policy.disabledRules },
  );
  if (!res.actionable) return { checked: true, score: res.score, action: 'none' };

  const stored: StoredFinding[] = res.findings.map((f) => ({ ...f, id: uid(), itemKey: args.itemKey, projectKey: issue.projectKey, itemType: 'comment', commentId: args.commentId, createdAt: deps.now(), status: 'open', origin: 'egress' }));
  await deps.store.addFindings(stored);
  const reasons = [...new Set(res.findings.map((f) => `${f.name} (${f.ruleId})`))];
  const lead = await deps.jira.getProjectLead(issue.projectKey).catch(() => undefined);
  const mention = lead ? [lead.accountId] : [];

  let action: EgressResult['action'] = 'flagged';
  if (policy.egress === 'pull') {
    let pulled = false;
    try {
      await deps.jira.setCommentInternal(args.itemKey, args.commentId);
      const back = await deps.jira.getComment(args.itemKey, args.commentId);
      pulled = back.internal;
    } catch (e) {
      deps.log('egress: property write failed', String(e));
    }
    if (pulled) {
      action = 'made-internal';
      await deps.store.addAction({ id: uid(), itemKey: args.itemKey, projectKey: issue.projectKey, kind: 'egress-internal', actor: 'airlock', trigger: 'comment', before: { commentId: args.commentId, internal: false }, after: { internal: true }, createdAt: deps.now() });
    } else {
      // Fallback (JSDCLOUD-6050): delete the public comment, repost a redacted copy as an internal comment.
      const text = redactSecrets(normalise(comment.body).text);
      await deps.jira.deleteComment(args.itemKey, args.commentId);
      await deps.jira.addInternalComment(args.itemKey, ['Airlock redacted copy of a removed public comment:', defang(text).slice(0, 4000)]);
      action = 'reposted';
      await deps.store.addAction({ id: uid(), itemKey: args.itemKey, projectKey: issue.projectKey, kind: 'egress-repost', actor: 'airlock', trigger: 'comment', before: { commentId: args.commentId, internal: false }, after: { reposted: true }, createdAt: deps.now() });
    }
  } else {
    await deps.store.addAction({ id: uid(), itemKey: args.itemKey, projectKey: issue.projectKey, kind: 'egress-flag', actor: 'airlock', trigger: 'comment', before: { commentId: args.commentId }, after: { flagged: true }, createdAt: deps.now() });
  }
  await deps.jira.addInternalComment(args.itemKey, egressNotice({ reasons, pulled: action !== 'flagged', reposted: action === 'reposted' }), mention);
  return { checked: true, score: res.score, action };
}

export { isRisky };
