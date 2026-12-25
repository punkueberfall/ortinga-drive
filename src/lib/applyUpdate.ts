/**
 * Activates the waiting app version and reloads. The PWA plugin only reloads pages that a service
 * worker already controlled when they opened, so after a hard reload its button did nothing.
 */
export async function applyUpdate(
  container: Pick<ServiceWorkerContainer, 'getRegistration'> = navigator.serviceWorker,
  reload: () => void = () => window.location.reload(),
): Promise<void> {
  const waiting = (await container.getRegistration())?.waiting;
  // Another tab may have activated it already: a reload is all that is missing.
  if (!waiting) return reload();
  waiting.addEventListener('statechange', () => {
    if (waiting.state === 'activated') reload();
  });
  waiting.postMessage({ type: 'SKIP_WAITING' });
  // Open requests of the old version can hold up the switch; the reload ends them.
  setTimeout(reload, 3000);
}
