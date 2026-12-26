import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SyncErrorPanel } from '../src/components/SyncErrorPanel';
import { LOGIN_PATH, offlineMessage, sessionExpiredMessage } from '../src/lib/apiClient';

const render = (error: string | null) =>
  renderToStaticMarkup(
    createElement(SyncErrorPanel, { error, onRetry: () => {}, onClose: () => {} }),
  );

describe('sync error panel', () => {
  it('offers the login only when the sign-in has expired', () => {
    expect(render(sessionExpiredMessage())).toContain(`href="${LOGIN_PATH}"`);
    const offline = render(offlineMessage());
    expect(offline).toContain(offlineMessage());
    expect(offline).toContain('Erneut versuchen');
    expect(offline).not.toContain(LOGIN_PATH);
  });

  it('shows progress instead of the actions while a retry is running', () => {
    const html = render(null);
    expect(html).toContain('Synchronisierung läuft');
    expect(html).not.toContain('Erneut versuchen');
  });
});
