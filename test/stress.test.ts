import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scan } from '../src/detector';
import { HARD_BENIGN, HARD_INJECTIONS } from '../eval/hard';

const flagged = (t: string) => scan({ content: t, provenance: 'customer' }).score >= 40;

test('stress set: paraphrased attacks and tricky normal tickets (regression guard)', () => {
  const misses = HARD_INJECTIONS.filter((t) => !flagged(t));
  const fps = HARD_BENIGN.filter(flagged);
  assert.deepEqual(misses, [], 'missed injections');
  assert.deepEqual(fps, [], 'false positives');
});
