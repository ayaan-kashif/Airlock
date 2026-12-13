import { labelFor, scan, type Finding, type ScanResult, type TrustLabel } from '../detector';
import { findingSummary } from './comments';
import type { JiraApi, Issue } from './jira';
import { provenanceOf } from './jira';
import { ALL_AIRLOCK_LABELS, LABEL_FOR, TAINT_LABEL, type StoredFinding, type TrustRecord } from './model';
import { getPolicy, uid, type Store } from './store';

export interface Deps {
  jira: JiraApi;
  store: Store;
  now: () => number;
  log: (...a: unknown[]) => void;
}

export const hashOf = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
};

export const isRisky = (label: TrustLabel) => label === 'suspicious' || label === 'quarantined';
const findingId = (itemKey: string, f: Finding, commentId?: string) => hashOf(`${itemKey}|${commentId ?? ''}|${f.ruleId}|${f.excerpt}`) + hashOf(f.excerpt + f.ruleId);

/** Sum of distinct rule weights over findings that are not marked "not a threat". */
export function scoreFrom(findings: Array<Pick<StoredFinding, 'ruleId' | 'weight' | 'status'>>, provenanceWeight: number): number {
  const byRule = new Map<string, number>();
  for (const f of findings) if (f.status !== 'not_a_threat') byRule.set(f.ruleId, Math.max(byRule.get(f.ruleId) ?? 0, f.weight));
  const sum = [...byRule.values()].reduce((a, b) => a + b, 0);
  return Math.min(100, sum + (sum > 0 ? provenanceWeight : 0));
}

export function overallLabel(rec: TrustRecord): TrustLabel {
  if (rec.quarantinedByAdmin) return 'quarantined';
  const top = Math.max(rec.score, ...Object.values(rec.commentScores));
  return labelFor(top, rec.provenance);
}

/** Write label, property and Jira labels so they match the trust record. Skips writes that are not needed. */
export async function syncJira(deps: Deps, issue: Issue, rec: TrustRecord): Promise<void> {
  const want = new Set<string>();
  const l = LABEL_FOR[rec.label];
  if (l) want.add(l);
  if (rec.taintSources.length) want.add(TAINT_LABEL);
  const have = new Set(issue.labels.filter((x) => ALL_AIRLOCK_LABELS.includes(x)));
  const add = [...want].filter((x) => !have.has(x));
  const remove = [...have].filter((x) => !want.has(x));
  await deps.jira.updateLabels(issue.key, add, remove);
  await deps.jira.setIssueProperty(issue.key, 'airlock.trust', {
    label: rec.label,
    score: Math.max(rec.score, ...Object.values(rec.commentScores)),
    findingCount: rec.findingCount,
    taintSources: rec.taintSources.map((t) => ({ sourceKey: t.sourceKey, hops: t.hops })),
    scannedAt: rec.scannedAt,
  });
}

async function persistFindings(deps: Deps, rec: TrustRecord, itemType: StoredFinding['itemType'], res: ScanResult, commentId?: string) {
  const existing = await deps.store.listFindings({ itemKey: rec.itemKey, limit: 500 });
  const mine = existing.filter((f) => f.origin === 'scan' && (f.commentId ?? null) === (commentId ?? null));
  const prevStatus = new Map(mine.map((f) => [f.id, f.status]));
  await deps.store.deleteFindings(mine.map((f) => f.id));
  const stored: StoredFinding[] = res.findings.map((f) => {
    const id = findingId(rec.itemKey, f, commentId);
    return { ...f, id, itemKey: rec.itemKey, projectKey: rec.projectKey, itemType, commentId, createdAt: deps.now(), status: prevStatus.get(id) ?? 'open', origin: 'scan' };
  });
  await deps.store.addFindings(stored);
  return stored;
}

export interface ScanOutcome {
  record: TrustRecord;
  skipped: boolean;
  becameRisky: boolean;
  wasRisky: boolean;
}

export async function scanItem(deps: Deps, itemKey: string, opts: { force?: boolean; commentId?: string } = {}): Promise<ScanOutcome> {
  const issue = await deps.jira.getIssue(itemKey);
  const policy = await getPolicy(deps.store, issue.projectKey);
  const demo = await deps.jira.getIssueProperty<{ external?: boolean }>(itemKey, 'airlock.demo');
  const provenance = provenanceOf(issue.reporter ?? issue.creator, !!demo?.external);
  const itemType = issue.projectTypeKey === 'service_desk' ? 'request' : 'issue';
  const prev = await deps.store.getTrust(itemKey);
  const wasRisky = !!prev && isRisky(prev.label);
  const opt = { disabledRules: policy.disabledRules, internalHosts: policy.internalHosts };

  const rec: TrustRecord =
    prev ?? {
      itemKey,
      projectKey: issue.projectKey,
      itemType,
      label: provenance === 'customer' ? 'external' : 'trusted',
      score: 0,
      findingCount: 0,
      taintSources: [],
      scannedAt: 0,
      contentHash: '',
      provenance,
      commentScores: {},
    };
  rec.provenance = provenance;
  rec.projectKey = issue.projectKey;
  rec.itemType = itemType;
  rec.scanFailed = false;

  if (opts.commentId) {
    const c = await deps.jira.getComment(itemKey, opts.commentId);
    const cProv = provenanceOf({ accountId: c.authorAccountId ?? '', accountType: c.authorAccountType }, !!demo?.external && c.authorAccountType !== 'atlassian');
    const res = scan({ content: c.body, provenance: cProv, scope: 'inbound' }, opt);
    const stored = await persistFindings(deps, rec, 'comment', res, opts.commentId);
    rec.commentScores[opts.commentId] = scoreFrom(stored, res.provenanceWeight);
  } else {
    const hash = hashOf(issue.summary + '\n' + JSON.stringify(issue.description ?? ''));
    if (prev && prev.contentHash === hash && !opts.force && prev.scannedAt > 0) {
      return { record: prev, skipped: true, becameRisky: false, wasRisky };
    }
    const res = scan({ content: [issue.summary, issue.description], provenance, scope: 'inbound' }, opt);
    const stored = await persistFindings(deps, rec, itemType, res);
    rec.score = scoreFrom(stored, res.provenanceWeight);
    rec.contentHash = hash;
  }

  const all = await deps.store.listFindings({ itemKey, limit: 500 });
  rec.findingCount = all.filter((f) => f.status !== 'not_a_threat').length;
  const manual = all.some((f) => f.origin === 'manual' && f.status === 'open');
  if (manual) rec.score = Math.max(rec.score, 40);
  rec.label = overallLabel(rec);
  rec.scannedAt = deps.now();
  await deps.store.putTrust(rec);
  await syncJira(deps, issue, rec);

  // One internal summary comment per escalation. Never public.
  if (isRisky(rec.label) && rec.notedLabel !== rec.label && (rec.notedLabel !== 'quarantined')) {
    const open = all.filter((f) => f.status === 'open' && f.origin !== 'gate');
    const rules = [...new Map(open.map((f) => [f.ruleId, { id: f.ruleId, name: f.name }])).values()];
    if (rules.length) {
      await deps.jira.addInternalComment(itemKey, findingSummary({ kind: itemType === 'request' ? 'request' : 'work item', label: rec.label, score: Math.max(rec.score, ...Object.values(rec.commentScores)), rules }));
      rec.notedLabel = rec.label;
      await deps.store.putTrust(rec);
      await deps.store.addAction({ id: uid(), itemKey, projectKey: rec.projectKey, kind: 'summary-comment', actor: 'airlock', trigger: opts.commentId ? 'comment' : 'item', before: null, after: { label: rec.label }, createdAt: deps.now() });
    }
  }
  return { record: rec, skipped: false, becameRisky: isRisky(rec.label) && !wasRisky, wasRisky };
}

/** Item is a taint source when its own label is Suspicious or Quarantined and it was not cleared. */
export const isTaintSource = (r?: TrustRecord) => !!r && isRisky(r.label) && !r.clearedByAdmin;

export async function markScanFailed(deps: Deps, itemKey: string, projectKey: string, error: unknown) {
  const prev = await deps.store.getTrust(itemKey);
  const rec: TrustRecord = prev ?? { itemKey, projectKey, itemType: 'issue', label: 'external', score: 0, findingCount: 0, taintSources: [], scannedAt: 0, contentHash: '', provenance: 'customer', commentScores: {} };
  rec.scanFailed = true;
  await deps.store.putTrust(rec);
  await deps.store.addFindings([
    { id: uid(), ruleId: 'SCAN-ERROR', name: 'Scan error', severity: 'low', weight: 0, reason: 'Airlock could not scan this item.', excerpt: String((error as Error)?.message ?? error).slice(0, 120), start: 0, end: 0, source: 'text', itemKey, projectKey, itemType: 'issue', createdAt: deps.now(), status: 'open', origin: 'scan' },
  ]);
}
