import { afterEach, expect, it, vi } from 'vitest';
import { applyUpdate } from '../src/lib/applyUpdate';

afterEach(() => vi.useRealTimers());

const container = (waiting: unknown) => ({ getRegistration: async () => ({ waiting }) }) as never;

it('reloads once the waiting version is active, whether or not the page was controlled', async () => {
  vi.useFakeTimers();
  const worker = Object.assign(new EventTarget(), { state: 'installed', postMessage: vi.fn() });
  const reload = vi.fn();
  await applyUpdate(container(worker), reload);
  expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  expect(reload).not.toHaveBeenCalled();
  worker.state = 'activated';
  worker.dispatchEvent(new Event('statechange'));
  expect(reload).toHaveBeenCalledTimes(1);
});

it('reloads anyway when the switch hangs or another tab already did it', async () => {
  vi.useFakeTimers();
  const reload = vi.fn();
  await applyUpdate(container(null), reload);
  expect(reload).toHaveBeenCalledTimes(1);
  await applyUpdate(
    container(Object.assign(new EventTarget(), { state: 'installed', postMessage: vi.fn() })),
    reload,
  );
  vi.advanceTimersByTime(3000);
  expect(reload).toHaveBeenCalledTimes(2);
});
