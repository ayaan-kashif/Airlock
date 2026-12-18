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
