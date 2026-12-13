import type { Deps } from './scanner';
import { isTaintSource, scanItem, syncJira } from './scanner';
import { uid } from './store';
import type { TaintSource, TrustRecord } from './model';

export const MAX_TAINT_ITEMS = 50;
export const MAX_HOPS = 2;

export interface TaintRun {
  sourceKey: string;
  reached: string[];
  removed: string[];
  limitHit: boolean;
}

interface Reach {
  key: string;
  hops: 1 | 2;
  linkType: string;
  path: string[];
}

async function walk(deps: Deps, sourceKey: string): Promise<{ reached: Reach[]; limitHit: boolean }> {
  const seen = new Set([sourceKey]);
  const out: Reach[] = [];
  let frontier: Array<{ key: string; path: string[]; linkType: string }> = [{ key: sourceKey, path: [sourceKey], linkType: '' }];
  let limitHit = false;
  for (let hop = 1 as 1 | 2; hop <= MAX_HOPS && frontier.length; hop = (hop + 1) as 1 | 2) {
    const next: typeof frontier = [];
    for (const f of frontier) {
      let links;
      try {
        links = (await deps.jira.getIssue(f.key)).links;
      } catch (e) {
        deps.log('taint: cannot read', f.key, String(e));
        continue;
      }
      for (const l of links) {
        if (seen.has(l.key)) continue;
        if (out.length >= MAX_TAINT_ITEMS) {
          limitHit = true;
          break;
        }
        seen.add(l.key);
        const linkType = hop === 1 ? l.linkType : f.linkType;
        out.push({ key: l.key, hops: hop, linkType, path: [...f.path, l.key] });
        next.push({ key: l.key, path: [...f.path, l.key], linkType });
      }
    }
    frontier = next;
  }
  return { reached: out, limitHit };
}

async function setTaint(deps: Deps, itemKey: string, source: TaintSource | null, sourceKey: string) {
  let rec: TrustRecord | undefined = await deps.store.getTrust(itemKey);
  if (!rec) rec = (await scanItem(deps, itemKey)).record;
  rec.taintSources = rec.taintSources.filter((t) => t.sourceKey !== sourceKey);
  if (source) rec.taintSources.push(source);
  await deps.store.putTrust(rec);
  const issue = await deps.jira.getIssue(itemKey);
  await syncJira(deps, issue, rec);
  await deps.store.addAction({ id: uid(), itemKey, projectKey: rec.projectKey, kind: 'taint', actor: 'airlock', trigger: `taint:${sourceKey}`, before: null, after: source ? { sourceKey, hops: source.hops } : { cleared: sourceKey }, createdAt: deps.now() });
}

/** Recompute the taint caused by one source: add to everything reached, remove from everything that no longer is. */
export async function runTaint(deps: Deps, sourceKey: string): Promise<TaintRun> {
  const src = await deps.store.getTrust(sourceKey);
  const previous = await deps.store.getTaintedBy(sourceKey);
  let reached: Reach[] = [];
  let limitHit = false;
  if (isTaintSource(src)) {
    ({ reached, limitHit } = await walk(deps, sourceKey));
  }
  const reachedKeys = new Set(reached.map((r) => r.key));
  const removed = previous.filter((k) => !reachedKeys.has(k));
  for (const r of reached) await setTaint(deps, r.key, { sourceKey, linkType: r.linkType, hops: r.hops, path: r.path }, sourceKey);
  for (const k of removed) {
    try {
      await setTaint(deps, k, null, sourceKey);
    } catch (e) {
      deps.log('taint: remove failed', k, String(e));
    }
  }
  await deps.store.setTaintedBy(sourceKey, [...reachedKeys]);
  if (limitHit && src) {
    await deps.store.addFindings([
      { id: uid(), ruleId: 'TAINT-LIMIT', name: 'Taint limit reached', severity: 'low', weight: 0, reason: `Taint spread stopped at ${MAX_TAINT_ITEMS} items.`, excerpt: sourceKey, start: 0, end: 0, source: 'text', itemKey: sourceKey, projectKey: src.projectKey, itemType: 'issue', createdAt: deps.now(), status: 'open', origin: 'scan' },
    ]);
  }
  return { sourceKey, reached: [...reachedKeys], removed, limitHit };
}

/** Which taint sources should be recomputed after a link changed between these items? */
export async function affectedSources(deps: Deps, keys: string[]): Promise<string[]> {
  const out = new Set<string>();
  for (const k of keys) {
    const r = await deps.store.getTrust(k);
    if (isTaintSource(r)) out.add(k);
    for (const t of r?.taintSources ?? []) out.add(t.sourceKey);
  }
  return [...out];
}
