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

test('records are stored as declared index attributes plus data, with 32-bit second timestamps', async () => {
  const { findingIn, findingOut, trustIn, trustOut, actionIn, actionOut } = await import('../src/lib/store');
  const ms = 1_797_634_796_529; // Dec 2026
  const f = { id: 'f1', itemKey: 'ITS-1', projectKey: 'ITS', status: 'open', createdAt: ms, ruleId: 'R-01', excerpt: 'x', name: 'n', reason: 'r' } as any;
  const sf = findingIn(f);
  assert.deepEqual(Object.keys(sf).sort(), ['createdAt', 'data', 'feed', 'itemKey', 'projectKey', 'status']);
  assert.ok(sf.createdAt < 2 ** 31, 'fits a Forge integer');
  assert.deepEqual(findingOut({ ...sf, status: 'not_a_threat' }), { ...f, status: 'not_a_threat' });
  const t = { itemKey: 'ITS-1', projectKey: 'ITS', label: 'quarantined', scannedAt: ms, taintSources: [], commentScores: {} } as any;
  const st = trustIn(t);
  assert.deepEqual(Object.keys(st).sort(), ['data', 'itemKey', 'label', 'projectKey', 'scannedAt']);
  assert.deepEqual(trustOut(st), t);
  const a = { id: 'a1', itemKey: 'ITS-1', projectKey: 'ITS', kind: 'label', createdAt: ms, before: null, after: null } as any;
  assert.deepEqual(Object.keys(actionIn(a)).sort(), ['createdAt', 'data', 'feed', 'itemKey', 'projectKey']);
  assert.deepEqual(actionOut(actionIn(a)), a);
});

test('stored entity data never contains null or blank strings', async () => {
  const { clean, actionIn, actionOut, findingIn, findingOut } = await import('../src/lib/store');
  assert.deepEqual(clean({ a: null, b: '', c: ' ', d: 'x', e: [null, '', 1, { f: null, g: 0 }], h: { i: undefined } }), { d: 'x', e: [1, { g: 0 }], h: {} });
  const a = { id: 'a1', itemKey: 'ITS-1', projectKey: 'ITS', kind: 'demo', actor: 'admin', trigger: 'demo', before: null, after: { x: 1 }, createdAt: 1_797_634_796_529 } as any;
  assert.equal(JSON.stringify(actionIn(a)).includes('null'), false);
  assert.deepEqual(actionOut(actionIn(a)), a);
  const f = { id: 'f1', itemKey: 'ITS-1', projectKey: 'ITS', status: 'open', createdAt: 1_797_634_796_529, excerpt: '', reason: 'r', name: 'n' } as any;
  assert.deepEqual(findingOut(findingIn(f)), f);
});
