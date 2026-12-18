import { kvs, Sort } from '@forge/kvs';
import type { ActionRecord, FindingStatus, Policy, StoredFinding, TrustRecord } from './model';
import { DEFAULT_POLICY } from './model';

export interface FindingQuery {
  itemKey?: string;
  projectKey?: string;
  status?: FindingStatus;
  limit?: number;
}

/** Everything Airlock persists. Forge implementation below, plus an in-memory twin for tests. */
export interface Store {
  getTrust(itemKey: string): Promise<TrustRecord | undefined>;
  putTrust(rec: TrustRecord): Promise<void>;
  listTrustByLabel(label: string, limit?: number): Promise<TrustRecord[]>;
  addFindings(f: StoredFinding[]): Promise<void>;
  listFindings(q: FindingQuery): Promise<StoredFinding[]>;
  setFindingStatus(id: string, itemKey: string, status: FindingStatus): Promise<void>;
  deleteFindings(ids: string[]): Promise<void>;
  addAction(a: ActionRecord): Promise<void>;
  listActions(projectKey?: string, limit?: number): Promise<ActionRecord[]>;
  getKV<T>(key: string): Promise<T | undefined>;
  setKV<T>(key: string, value: T): Promise<void>;
  delKV(key: string): Promise<void>;
  /** Delete findings and actions created before `cutoff` (at most `limit` of each per call). */
  purgeOlderThan(cutoff: number, limit?: number): Promise<{ findings: number; actions: number }>;
  /** Items that list `sourceKey` in their taint sources. */
  getTaintedBy(sourceKey: string): Promise<string[]>;
  setTaintedBy(sourceKey: string, items: string[]): Promise<void>;
}

/** Forge KVS allows at most 100 results per query page; fetch pages with the cursor until `limit` is reached. */
export const KVS_PAGE = 100;
export async function collect<T>(start: () => any, limit: number): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    let q = start().limit(Math.min(KVS_PAGE, limit - out.length));
    if (cursor) q = q.cursor(cursor);
    const r = await q.getMany();
    out.push(...(r.results as Array<{ value: T }>).map((x) => x.value));
    cursor = r.nextCursor;
  } while (cursor && out.length < limit);
  return out;
}

export const uid = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

// -------------------------------------------------------------------------------------
// Policy helpers shared by both stores
export async function getPolicy(store: Store, projectKey?: string): Promise<Policy> {
  const global = (await store.getKV<Partial<Policy>>('policy:global')) ?? {};
  const proj = projectKey ? ((await store.getKV<Partial<Policy>>(`policy:${projectKey}`)) ?? {}) : {};
  return { ...DEFAULT_POLICY, ...global, ...proj };
}

// -------------------------------------------------------------------------------------
export class ForgeStore implements Store {
  private trust = kvs.entity<TrustRecord & { feed: string }>('trust');
  private finding = kvs.entity<StoredFinding & { feed: string }>('finding');
  private action = kvs.entity<ActionRecord & { feed: string }>('action');

  async getTrust(itemKey: string) {
    return this.trust.get(itemKey);
  }
  async putTrust(rec: TrustRecord) {
    await this.trust.set(rec.itemKey, { ...rec, feed: 'all' });
  }
  async listTrustByLabel(label: string, limit = 50) {
    return collect<TrustRecord>(() => this.trust.query().index('by-label', { partition: [label] }).sort(Sort.DESC), limit);
  }
  async addFindings(fs: StoredFinding[]) {
    for (const f of fs) await this.finding.set(f.id, { ...f, feed: 'all' });
  }
  async listFindings(q: FindingQuery) {
    const limit = q.limit ?? 100;
    const start = () => {
      const b = this.finding.query();
      const idx = q.itemKey
        ? b.index('by-item', { partition: [q.itemKey] })
        : q.projectKey
          ? b.index('by-project', { partition: [q.projectKey] })
          : b.index('by-feed', { partition: ['all'] });
      return idx.sort(Sort.DESC);
    };
    return (await collect<StoredFinding>(start, limit)).filter((f) => !q.status || f.status === q.status);
  }
  async setFindingStatus(id: string, _itemKey: string, status: FindingStatus) {
    const cur = await this.finding.get(id);
    if (cur) await this.finding.set(id, { ...cur, status });
  }
  async deleteFindings(ids: string[]) {
    for (const id of ids) await this.finding.delete(id);
  }
  async addAction(a: ActionRecord) {
    await this.action.set(a.id, { ...a, feed: 'all' });
  }
  async listActions(projectKey?: string, limit = 100) {
    const start = () => {
      const b = this.action.query();
      return (projectKey ? b.index('by-project', { partition: [projectKey] }) : b.index('by-feed', { partition: ['all'] })).sort(Sort.DESC);
    };
    return collect<ActionRecord>(start, limit);
  }
  getKV<T>(key: string) {
    return kvs.get<T>(key);
  }
  async setKV<T>(key: string, value: T) {
    await kvs.set(key, value);
  }
  async delKV(key: string) {
    await kvs.delete(key);
  }
  async purgeOlderThan(cutoff: number, limit = 500) {
    const old = async <T extends { id: string; createdAt: number }>(e: any) => {
      return (await collect<T>(() => e.query().index('by-feed', { partition: ['all'] }).sort(Sort.ASC), limit)).filter((v) => v.createdAt < cutoff);
    };
    const fs = await old<StoredFinding>(this.finding);
    const as = await old<ActionRecord>(this.action);
    for (const f of fs) await this.finding.delete(f.id);
    for (const a of as) await this.action.delete(a.id);
    return { findings: fs.length, actions: as.length };
  }
  async getTaintedBy(sourceKey: string) {
    return (await kvs.get<string[]>(`taintedBy:${sourceKey}`)) ?? [];
  }
  async setTaintedBy(sourceKey: string, items: string[]) {
    if (items.length) await kvs.set(`taintedBy:${sourceKey}`, items);
    else await kvs.delete(`taintedBy:${sourceKey}`);
  }
}

// -------------------------------------------------------------------------------------
export class MemoryStore implements Store {
  trust = new Map<string, TrustRecord>();
  findings = new Map<string, StoredFinding>();
  actions: ActionRecord[] = [];
  kv = new Map<string, unknown>();

  async getTrust(k: string) {
    const r = this.trust.get(k);
    return r ? structuredClone(r) : undefined;
  }
  async putTrust(r: TrustRecord) {
    this.trust.set(r.itemKey, structuredClone(r));
  }
  async listTrustByLabel(label: string, limit = 50) {
    return [...this.trust.values()].filter((t) => t.label === label).slice(0, limit);
  }
  async addFindings(fs: StoredFinding[]) {
    for (const f of fs) this.findings.set(f.id, structuredClone(f));
  }
  async listFindings(q: FindingQuery) {
    return [...this.findings.values()]
      .filter((f) => (!q.itemKey || f.itemKey === q.itemKey) && (!q.projectKey || f.projectKey === q.projectKey) && (!q.status || f.status === q.status))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, q.limit ?? 100);
  }
  async setFindingStatus(id: string, _k: string, status: FindingStatus) {
    const f = this.findings.get(id);
    if (f) f.status = status;
  }
  async deleteFindings(ids: string[]) {
    for (const id of ids) this.findings.delete(id);
  }
  async addAction(a: ActionRecord) {
    this.actions.push(structuredClone(a));
  }
  async listActions(projectKey?: string, limit = 100) {
    return this.actions.filter((a) => !projectKey || a.projectKey === projectKey).sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
  }
  async getKV<T>(k: string) {
    return this.kv.get(k) as T | undefined;
  }
  async setKV<T>(k: string, v: T) {
    this.kv.set(k, structuredClone(v));
  }
  async delKV(k: string) {
    this.kv.delete(k);
  }
  async purgeOlderThan(cutoff: number) {
    const f = [...this.findings.values()].filter((x) => x.createdAt < cutoff);
    f.forEach((x) => this.findings.delete(x.id));
    const before = this.actions.length;
    this.actions = this.actions.filter((a) => a.createdAt >= cutoff);
    return { findings: f.length, actions: before - this.actions.length };
  }
  async getTaintedBy(s: string) {
    return (this.kv.get(`taintedBy:${s}`) as string[] | undefined) ?? [];
  }
  async setTaintedBy(s: string, items: string[]) {
    if (items.length) this.kv.set(`taintedBy:${s}`, items);
    else this.kv.delete(`taintedBy:${s}`);
  }
}
