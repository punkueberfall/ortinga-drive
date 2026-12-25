import { afterEach, describe, expect, it } from 'vitest';
import {
  isSessionExpiredMessage,
  sessionExpiredMessage,
  unauthorizedMessage,
  unreachableMessage,
} from '../src/lib/apiClient';
import { localeTag, localized, setLanguage } from '../src/lib/i18n';

afterEach(() => {
  setLanguage('de');
});

describe('English UI texts outside components', () => {
  it('returns English messages in English and keeps the session-expired check working', () => {
    setLanguage('en');
    expect(localized('Neu laden', 'Reload')).toBe('Reload');
    expect(localeTag()).toBe('en-GB');
    expect(sessionExpiredMessage()).toBe('Sign-in expired. Please sign in again.');
    expect(isSessionExpiredMessage(sessionExpiredMessage())).toBe(true);
    expect(unreachableMessage()).toMatch(/^Server unreachable/);
    expect(unauthorizedMessage()).toMatch(/access token/);

    setLanguage('de');
    expect(localeTag()).toBe('de-AT');
    expect(sessionExpiredMessage()).toBe('Anmeldung abgelaufen. Bitte neu anmelden.');
    expect(isSessionExpiredMessage(sessionExpiredMessage())).toBe(true);
    expect(isSessionExpiredMessage('Irgendein Fehler')).toBe(false);
    expect(isSessionExpiredMessage(null)).toBe(false);
  });
});
