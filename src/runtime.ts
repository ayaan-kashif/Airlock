import { ForgeJira } from './lib/jira';
import type { Deps } from './lib/scanner';
import { ForgeStore } from './lib/store';

export const makeDeps = (): Deps => ({
  jira: new ForgeJira(),
  store: new ForgeStore(),
  now: () => Date.now(),
  log: (...a) => console.log('[airlock]', ...a),
});

export const ITEM_KEY_RE = /^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/;
export const isItemKey = (s: unknown): s is string => typeof s === 'string' && ITEM_KEY_RE.test(s);

export type Job =
  | { kind: 'scan'; itemKey: string; commentId?: string; force?: boolean; attempt?: number }
  | { kind: 'egress'; itemKey: string; commentId: string; attempt?: number }
  | { kind: 'gate'; itemKey: string; assigneeId?: string; actorId?: string; attempt?: number };
export type TaintJob = { sourceKey?: string; linkIds?: string[]; attempt?: number };
