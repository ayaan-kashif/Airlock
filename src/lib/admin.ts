import type { Deps } from './scanner';
import { isRisky, scanItem, syncJira } from './scanner';
import { runTaint } from './taint';
import { uid, getPolicy, type Store } from './store';
import { DEFAULT_POLICY, type Policy } from './model';
import { RULES } from '../detector';

export const SETTINGS_RULES = RULES.filter((r) => r.id !== 'R-06e').map((r) => ({ id: r.id, name: r.name, scope: r.scope, weight: r.weight, reason: r.reason, example: r.example }));

async function audit(deps: Deps, itemKey: string, projectKey: string, kind: 'quarantine' | 'mark-not-threat' | 'undo', actor: string, before: unknown, after: unknown) {
  await deps.store.addAction({ id: uid(), itemKey, projectKey, kind, actor, trigger: 'admin', before, after, createdAt: deps.now() });
}

/** Anyone who can edit may quarantine (it only raises protection). */
export async function quarantine(deps: Deps, itemKey: string, actor: string) {
  const issue = await deps.jira.getIssue(itemKey);
  const rec = (await deps.store.getTrust(itemKey)) ?? (await scanItem(deps, itemKey)).record;
  const before = rec.label;
  rec.quarantinedByAdmin = true;
  rec.clearedByAdmin = false;
  rec.label = 'quarantined';
  await deps.store.putTrust(rec);
  await syncJira(deps, issue, rec);
  await audit(deps, itemKey, rec.projectKey, 'quarantine', actor, { label: before }, { label: 'quarantined' });
  return runTaint(deps, itemKey);
}

/** Admin only (caller checks). Marks open findings as not a threat, rescans, and removes the taint it caused. */
export async function markNotThreat(deps: Deps, itemKey: string, actor: string) {
  const fs = await deps.store.listFindings({ itemKey, limit: 500 });
  for (const f of fs) if (f.status === 'open' && f.weight > 0) await deps.store.setFindingStatus(f.id, itemKey, 'not_a_threat');
  const rec = (await deps.store.getTrust(itemKey)) ?? (await scanItem(deps, itemKey)).record;
  const before = rec.label;
  rec.quarantinedByAdmin = false;
  rec.clearedByAdmin = true;
  // Comment scores are rebuilt from the findings that remain open.
  rec.commentScores = {};
  rec.notedLabel = undefined;
  await deps.store.putTrust(rec);
  const out = await scanItem(deps, itemKey, { force: true });
  // Rescan after an admin clear: the not-a-threat status survives via deterministic finding ids.
  const now = await deps.store.listFindings({ itemKey, limit: 500 });
  const open = now.filter((f) => f.status === 'open' && f.weight > 0);
  if (!open.length) out.record.clearedByAdmin = true;
  await deps.store.putTrust(out.record);
  await audit(deps, itemKey, rec.projectKey, 'mark-not-threat', actor, { label: before }, { label: out.record.label });
  await runTaint(deps, itemKey);
  return out.record;
}

export async function rescan(deps: Deps, itemKey: string) {
  const out = await scanItem(deps, itemKey, { force: true });
  await runTaint(deps, itemKey);
  return out.record;
}

export async function overview(deps: Deps, days = 7) {
  const since = deps.now() - days * 86_400_000;
  const [findings, actions] = await Promise.all([deps.store.listFindings({ limit: 500 }), deps.store.listActions(undefined, 500)]);
  const recent = findings.filter((f) => f.createdAt >= since && f.weight > 0);
  const topRules = Object.entries(recent.reduce<Record<string, number>>((m, f) => ((m[f.ruleId] = (m[f.ruleId] ?? 0) + 1), m), {}))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([ruleId, count]) => ({ ruleId, count, name: findings.find((f) => f.ruleId === ruleId)?.name ?? ruleId }));
  const labels: Record<string, number> = { suspicious: 0, quarantined: 0 };
  for (const l of ['suspicious', 'quarantined']) labels[l] = (await deps.store.listTrustByLabel(l, 500)).length;
  const gate = actions.filter((a) => a.createdAt >= since && ['agent-warn', 'agent-unassign', 'egress-internal', 'egress-repost', 'egress-flag'].includes(a.kind));
  const counts: Record<string, number> = {};
  for (const a of gate) counts[a.kind] = (counts[a.kind] ?? 0) + 1;
  return { days, labels, topRules, gateActions: counts, totalFindings: recent.length };
}

export async function savePolicy(store: Store, scope: string, patch: Partial<Policy>) {
  const allowed = Object.keys(DEFAULT_POLICY) as Array<keyof Policy>;
  const clean: Partial<Policy> = {};
  for (const k of allowed) if (k in patch) (clean as any)[k] = (patch as any)[k];
  if (clean.mode && !['log', 'warn', 'block'].includes(clean.mode)) delete clean.mode;
  if (clean.egress && !['off', 'flag', 'pull'].includes(clean.egress)) delete clean.egress;
  if (clean.indirectTaint && !['risky', 'warning'].includes(clean.indirectTaint)) delete clean.indirectTaint;
  for (const k of ['internalHosts', 'agentAllowlist', 'disabledRules'] as const) {
    if (clean[k]) clean[k] = (clean[k] as string[]).map((s) => String(s).trim()).filter(Boolean).slice(0, 100);
  }
  const key = scope === 'global' ? 'policy:global' : `policy:${scope}`;
  const cur = (await store.getKV<Partial<Policy>>(key)) ?? {};
  await store.setKV(key, { ...cur, ...clean });
  return getPolicy(store, scope === 'global' ? undefined : scope);
}

export { isRisky };

export const UNDOABLE = ['agent-unassign', 'egress-internal'] as const;

/**
 * Admin only (caller checks). Reverses an automatic gate action and remembers the decision so the gate does not
 * immediately repeat it: a blocked agent is assigned back, a comment made internal is made public again.
 * A deleted-and-reposted comment cannot be restored, so `egress-repost` is not undoable.
 */
export async function undoAction(deps: Deps, actionId: string, actor: string): Promise<{ ok: true; kind: string }> {
  const a = (await deps.store.listActions(undefined, 500)).find((x) => x.id === actionId);
  if (!a) throw new Error('Action not found.');
  if (!(UNDOABLE as readonly string[]).includes(a.kind)) throw new Error('This action cannot be undone.');
  if (await deps.store.getKV(`undone:${a.id}`)) throw new Error('This action was already undone.');
  const before = (a.before ?? {}) as { assignee?: string; commentId?: string };
  if (a.kind === 'agent-unassign') {
    if (!before.assignee) throw new Error('No assignee recorded.');
    await deps.store.setKV(`allow-agent:${a.itemKey}:${before.assignee}`, { by: actor, at: deps.now() });
    await deps.jira.assign(a.itemKey, before.assignee);
  } else {
    if (!before.commentId) throw new Error('No comment recorded.');
    await deps.store.setKV(`allow-comment:${before.commentId}`, { by: actor, at: deps.now() });
    await deps.jira.setCommentPublic(a.itemKey, before.commentId);
  }
  await deps.store.setKV(`undone:${a.id}`, true);
  await audit(deps, a.itemKey, a.projectKey, 'undo', actor, { actionId: a.id, kind: a.kind }, before);
  return { ok: true, kind: a.kind };
}
