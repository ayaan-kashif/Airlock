import { kvs } from '@forge/kvs';
import { Queue } from '@forge/events';

export interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

const describe = (e: any) =>
  [e?.code, e?.message, e?.responseDetails?.status, e?.context && JSON.stringify(e.context)].filter(Boolean).join(' | ').slice(0, 300);

/** Live self-test of the platform features Airlock depends on: storage shapes and the scan queue. */
export async function selfTest(): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  const check = async (name: string, fn: () => Promise<unknown>) => {
    try {
      const r = await fn();
      out.push({ name, ok: true, detail: r === undefined ? 'ok' : JSON.stringify(r).slice(0, 200) });
    } catch (e) {
      out.push({ name, ok: false, detail: describe(e) });
    }
  };
  const now = Math.floor(Date.now() / 1000);
  const base = { itemKey: 'SELFTEST-1', projectKey: 'SELFTEST', feed: 'all', status: 'open', createdAt: now };
  const finding = kvs.entity<any>('finding');
  await check('key-value store', async () => {
    await kvs.set('selftest:kv', { at: now });
    const v = await kvs.get('selftest:kv');
    await kvs.delete('selftest:kv');
    return v ? undefined : Promise.reject(new Error('read back failed'));
  });
  await check('entity: indexed attributes only', () => finding.set('selftest1', base));
  await check('entity: + data string', () => finding.set('selftest2', { ...base, data: 'x' }));
  await check('entity: + data number', () => finding.set('selftest3', { ...base, data: 1 }));
  await check('entity: + data flat object', () => finding.set('selftest4', { ...base, data: { a: 'b', n: 1 } }));
  await check('entity: + data nested object', () => finding.set('selftest5', { ...base, data: { a: { b: [1, 2] }, s: 'x' } }));
  await check('entity: + data array', () => finding.set('selftest6', { ...base, data: [1, 2] }));
  await check('entity: + data with empty string', () => finding.set('selftest8', { ...base, data: { a: '' } }));
  await check('entity: + data with null', () => finding.set('selftest9', { ...base, data: { a: null } }));
  // Forge rejects attributes not declared in the manifest; Airlock relies on that staying true, so a rejection passes.
  await check('entity: undeclared attribute is rejected (expected)', async () => {
    try {
      await finding.set('selftest7', { ...base, extra: 'x' });
    } catch {
      return 'rejected as expected';
    }
    throw new Error('accepted an undeclared attribute');
  });
  for (const k of ['selftest1', 'selftest2', 'selftest3', 'selftest4', 'selftest5', 'selftest6', 'selftest7', 'selftest8', 'selftest9']) await finding.delete(k).catch(() => {});
  await check('queue: push no-op job', () => new Queue({ key: 'scan-queue' }).push({ body: { kind: 'noop' } }));
  await check('queue: push gate-shaped job', () => new Queue({ key: 'scan-queue' }).push({ body: { kind: 'noop', itemKey: 'SELFTEST-1', assigneeId: 'x' } }));
  return out;
}
