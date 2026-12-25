import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../src/lib/i18n';
import { SERVER_TEXTS, serverText } from '../src/lib/serverTexts';

const files = ['server', 'shared'].flatMap((dir) =>
  (fs.readdirSync(dir, { recursive: true }) as string[])
    .filter((name) => name.endsWith('.ts'))
    .map((name) => path.join(dir, name)),
);
/** Source without comments, with every template value as "{}". */
const source = files
  .map((file) => fs.readFileSync(file, 'utf8'))
  .join('\n')
  .replace(/^\s*(\/\/|\/?\*).*$/gm, '')
  .replace(/\$\{[^}]*\}/g, '{}');

afterEach(() => setLanguage('de'));

describe('texts from the server', () => {
  it('are all still in the source as listed', () => {
    expect(Object.keys(SERVER_TEXTS).filter((german) => !source.includes(german))).toEqual([]);
  });

  it('are listed when they are German sentences', () => {
    const literals = [...source.matchAll(/'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)]
      .map((m) => m[1] ?? m[2])
      .filter((text) => /[äöüÄÖÜß]/.test(text) && / .* /.test(text) && !/ PS • /.test(text));
    expect(literals.length).toBeGreaterThan(40);
    // Log and exception texts that never reach the user.
    const internal = ['{} vorübergehend deaktiviert'];
    expect(literals.filter((t) => !(t in SERVER_TEXTS) && !internal.includes(t))).toEqual([]);
  });

  it('keep their values and translate nested parts', () => {
    const text =
      'Ladeziel an „Ionity (Nord)“ auf 48 % angehoben (reale Strecke braucht mehr Energie als geschätzt).';
    expect(serverText(text)).toBe(text);
    setLanguage('en');
    expect(serverText(text)).toBe(
      'Charge target at “Ionity (Nord)” raised to 48% (the real route needs more energy than estimated).',
    );
    expect(
      serverText(
        'Der Routingdienst OSRM kann folgende Vorgaben nicht umsetzen: Mautstraßen meiden, Fähren meiden. Die Route wurde ohne sie berechnet.',
      ),
    ).toContain('does not support: avoid toll roads, avoid ferries.');
    expect(serverText('0,20 €/Min (≈0,31 €/kWh)')).toBe('€0.20/min (≈€0.31/kWh)');
    expect(serverText('EWE Go Schnelllader')).toBe('EWE Go fast charger');
    expect(serverText('Something else')).toBe('Something else');
  });
});
