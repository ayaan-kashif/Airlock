import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/lib/store';
import { overBudget } from '../src/lib/rate';
import { purgeOld } from '../src/lib/retention';
import { FakeJira } from './fake-jira';

test('flood cap trips after the per-minute budget and resets next minute', async () => {
  const s = new MemoryStore();
  const t = 10 * 60_000;
  for (let i = 0; i < 3; i++) assert.equal(await overBudget(s, 'SUP', t, 3), false);
  assert.equal(await overBudget(s, 'SUP', t, 3), true);
  assert.equal(await overBudget(s, 'DEV', t, 3), false); // other projects unaffected
  assert.equal(await overBudget(s, 'SUP', t + 60_000, 3), false); // next minute
});

test('retention removes findings and audit records older than 90 days only', async () => {
  const s = new MemoryStore();
  const day = 86_400_000;
  const now = 200 * day;
  const f = (id: string, age: number) => ({ id, ruleId: 'R-01', name: 'x', severity: 'high' as const, weight: 35, reason: '', excerpt: '', start: 0, end: 0, source: 'text' as const, itemKey: 'SUP-1', projectKey: 'SUP', itemType: 'issue' as const, createdAt: now - age * day, status: 'open' as const, origin: 'scan' as const });
  await s.addFindings([f('old', 100), f('new', 10)]);
  await s.addAction({ id: 'a1', itemKey: 'SUP-1', projectKey: 'SUP', kind: 'label', actor: 'x', trigger: 'x', before: null, after: null, createdAt: now - 95 * day });
  await s.addAction({ id: 'a2', itemKey: 'SUP-1', projectKey: 'SUP', kind: 'label', actor: 'x', trigger: 'x', before: null, after: null, createdAt: now - 1 * day });
  const out = await purgeOld({ jira: new FakeJira(), store: s, now: () => now, log: () => {} });
  assert.deepEqual(out, { findings: 1, actions: 1 });
  assert.deepEqual((await s.listFindings({})).map((x) => x.id), ['new']);
  assert.equal((await s.listActions()).length, 1);
});
