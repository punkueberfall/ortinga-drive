import { expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app';
it('distinguishes durable webhook writes from failed, retried and throttled readings (#142)', async () => {
  const store = new Map<string, string>();
  const kv = {
    get: async (key: string) => store.get(key) ?? null,
    put: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
  };
  const app = createApiApp(() => ({ TELEMETRY_KV: kv }));
  const push = async (soc: number) => {
    const res = await app.request('/api/telemetry/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ soc }),
    });
    expect(res.status).toBe(200);
    return res.json();
  };
  kv.put.mockRejectedValueOnce(new Error('unavailable'));
  expect(await push(70)).toMatchObject({ ok: true, persistence: 'failed', persistedToKv: false });
  expect(store.size).toBe(0);
  expect(await push(70)).toMatchObject({ persistence: 'persisted', persistedToKv: true });
  expect(await push(69)).toMatchObject({ persistence: 'throttled', persistedToKv: false });
  expect(kv.put).toHaveBeenCalledTimes(2);
  expect(JSON.parse([...store.values()][0]).socPct).toBe(70);
  vi.resetModules();
  const { getLatestWebhookTelemetry } = await import('../server/services/liveSoc');
  expect((await getLatestWebhookTelemetry(kv))?.socPct).toBe(70);
});
