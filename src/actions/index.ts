import { makeDeps, isItemKey } from '../runtime';
import { getFindings as getFindingsImpl, preflight as preflightImpl, reportSuspicious } from '../lib/preflight';
import { blastRadius as blastImpl } from '../lib/graph';

/** Rovo actions receive their inputs at the top level of the payload (some runtimes nest them under `inputs`). */
const input = (p: any, name: string) => p?.[name] ?? p?.inputs?.[name] ?? (name === 'itemKey' ? p?.context?.jira?.issueKey : undefined);
const cloudIdOf = (p: any, ctx: any) => ctx?.cloudId ?? p?.context?.cloudId;

async function guard(p: any) {
  const key = input(p, 'itemKey');
  if (!isItemKey(key)) return { error: 'itemKey must be a Jira issue key such as SUP-12.' } as const;
  const deps = makeDeps();
  // Follow the caller's own Jira permissions: do not reveal verdicts for items they cannot see.
  if (!(await deps.jira.canView(key))) return { error: `You do not have access to ${key}, or it does not exist.` } as const;
  return { key, deps } as const;
}

export async function preflight(p: any) {
  const g = await guard(p);
  if ('error' in g) return g;
  return preflightImpl(g.deps, g.key);
}

export async function getFindings(p: any) {
  const g = await guard(p);
  if ('error' in g) return g;
  return getFindingsImpl(g.deps, g.key);
}

export async function blastRadius(p: any, ctx?: any) {
  const g = await guard(p);
  if ('error' in g) return g;
  const issue = await g.deps.jira.getIssue(g.key);
  return blastImpl(g.deps, issue, cloudIdOf(p, ctx));
}

export async function report(p: any) {
  const g = await guard(p);
  if ('error' in g) return g;
  const reason = String(input(p, 'reason') ?? '').slice(0, 500);
  if (!reason.trim()) return { error: 'reason is required.' };
  return reportSuspicious(g.deps, g.key, reason);
}
