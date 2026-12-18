import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, KVS_PAGE } from '../src/lib/store';

/** Fake Forge KVS query that, like the real one, rejects page sizes above 100. */
function fakeQuery(total: number) {
  const data = Array.from({ length: total }, (_, i) => ({ value: i }));
  const calls: number[] = [];
  const make = (lim = 10, cur = 0): any => ({
    limit: (n: number) => make(n, cur),
    cursor: (c: string) => make(lim, Number(c)),
    getMany: async () => {
      if (lim < 1 || lim > KVS_PAGE) throw new Error(`Page limit value (${lim}) should be >=1 and <=100`);
      calls.push(lim);
      const results = data.slice(cur, cur + lim);
      const next = cur + lim < total ? String(cur + lim) : undefined;
      return { results, nextCursor: next };
    },
  });
  return { start: () => make(), calls };
}

test('collect pages through KVS in chunks of at most 100', async () => {
  const q = fakeQuery(250);
  const out = await collect<number>(q.start, 500);
  assert.equal(out.length, 250);
  assert.deepEqual(q.calls, [100, 100, 100]);
});

test('collect stops at the requested limit', async () => {
  const q = fakeQuery(250);
  assert.equal((await collect<number>(q.start, 120)).length, 120);
  assert.deepEqual(q.calls, [100, 20]);
});

test('indexed timestamps are stored as 32-bit seconds and read back as milliseconds', async () => {
  const { timedIn, timedOut, trustIn, trustOut } = await import('../src/lib/store');
  const ms = 1_797_634_796_529; // Dec 2026
  const stored = timedIn({ id: 'a', createdAt: ms });
  assert.ok(stored.createdAt < 2 ** 31, 'fits Forge integer');
  assert.equal(timedOut<{ id: string; createdAt: number }>(stored).createdAt, Math.floor(ms / 1000) * 1000);
  assert.equal((timedOut(stored) as any).feed, undefined);
  const t = trustIn({ itemKey: 'X-1', scannedAt: ms } as any);
  assert.ok(t.scannedAt < 2 ** 31);
  assert.equal(trustOut(t).scannedAt, Math.floor(ms / 1000) * 1000);
});
