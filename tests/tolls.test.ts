import { describe, expect, it } from 'vitest';
import { detectTollAdvisories } from '../shared/tolls.js';

describe('AT / EU Toll, Section-Toll & IG-L Detector', () => {
  it('detects A9 Gleinalm, Bosruck, AT Vignette and IG-L Graz on Graz -> Salzburg corridor', () => {
    const geom: Array<[number, number]> = [
      [15.4395, 47.0707], // Graz
      [15.041, 47.253], // Gleinalm
      [14.316, 47.624], // Bosruck
      [13.055, 47.8095], // Salzburg
    ];
    const adv = detectTollAdvisories(geom, false);
    const ids = adv.map((a) => a.id);
    expect(ids).toContain('at-a9-gleinalm');
    expect(ids).toContain('at-a9-bosruck');
    expect(ids).toContain('at-vignette');
    expect(ids).toContain('at-igl-graz');
  });

  it('detects SI E-Vinjeta when crossing south into Slovenia', () => {
    const geom: Array<[number, number]> = [
      [15.4395, 47.0707], // Graz
      [15.646, 46.554], // Maribor
      [14.505, 46.056], // Ljubljana
    ];
    const adv = detectTollAdvisories(geom, false);
    expect(adv.some((a) => a.id === 'si-evinjeta')).toBe(true);
  });

  it('omits toll/vignette advisories when avoidTolls is enabled', () => {
    const geom: Array<[number, number]> = [
      [15.4395, 47.0707],
      [15.041, 47.253],
      [13.055, 47.8095],
    ];
    const adv = detectTollAdvisories(geom, true);
    expect(adv.some((a) => a.kind === 'section-toll' || a.kind === 'vignette')).toBe(false);
  });

  it('names only countries the route really crosses', () => {
    const countries = (...places: Array<[number, number]>) => {
      // Straight lines between the places, one point about every kilometre.
      const geom = places.slice(1).flatMap((to, i) =>
        Array.from({ length: 101 }, (_, s): [number, number] => {
          const from = places[i];
          return [from[0] + ((to[0] - from[0]) * s) / 100, from[1] + ((to[1] - from[1]) * s) / 100];
        }),
      );
      const national = ['at-vignette', 'si-evinjeta', 'it-maut', 'ch-vignette', 'hr-maut'];
      return detectTollAdvisories(geom)
        .filter((a) => national.includes(a.id))
        .map((a) => a.country);
    };
    const klagenfurt: [number, number] = [14.31, 46.62];
    const villach: [number, number] = [13.85, 46.61];
    const ljubljana: [number, number] = [14.51, 46.06];
    expect(countries(klagenfurt, villach)).toEqual(['AT']);
    // Innsbruck - Steinach, Freiburg - Friedrichshafen, Dornbirn - Feldkirch
    expect(countries([11.4, 47.26], [11.47, 47.09])).toEqual(['AT']);
    expect(countries([7.85, 48.0], [8.85, 47.86], [9.48, 47.66])).toEqual([]);
    expect(countries([9.75, 47.41], [9.62, 47.27])).toEqual(['AT']);

    // Tarvisio, Pontebba, Gemona, Udine
    expect(
      countries(villach, [13.58, 46.51], [13.3, 46.5], [13.14, 46.28], [13.24, 46.06]),
    ).toEqual(['AT', 'IT']);
    expect(countries(ljubljana, [13.77, 45.65])).toEqual(['SI', 'IT']);
    expect(countries(ljubljana, [15.98, 45.81])).toEqual(['SI', 'HR']);
    expect(countries([8.54, 47.38], [7.45, 46.95])).toEqual(['CH']);
    // Rome, Palermo, Cagliari; Split, Dubrovnik
    for (const [lng, lat] of [
      [12.5, 41.9],
      [13.36, 38.1],
      [9.12, 39.24],
    ] as const) {
      expect(countries([lng, lat], [lng + 0.01, lat])).toEqual(['IT']);
    }
    for (const [lng, lat] of [
      [16.45, 43.52],
      [18.09, 42.65],
    ] as const) {
      expect(countries([lng, lat], [lng + 0.01, lat])).toEqual(['HR']);
    }
  });

  it('asks for the Austrian vignette only on routes through Austria', () => {
    const vignette = (...geom: Array<[number, number]>) =>
      detectTollAdvisories(geom).some((a) => a.id === 'at-vignette');
    // Munich - Ingolstadt - Nuremberg - Frankfurt
    expect(vignette([11.576, 48.137], [11.43, 48.77], [11.08, 49.45], [8.68, 50.11])).toBe(false);
    // Swiss A13 beside the border, Bratislava, Sopron, Maribor
    expect(vignette([9.638, 47.4548], [9.548, 47.2847], [9.54, 47.279])).toBe(false);
    expect(vignette([17.11, 48.15], [16.6, 47.68], [15.65, 46.55])).toBe(false);
    // Lindau - Bregenz - St. Margrethen, Munich - Salzburg, Vienna
    expect(vignette([9.69, 47.55], [9.74, 47.49], [9.63, 47.45])).toBe(true);
    expect(vignette([11.576, 48.137], [13.04, 47.8])).toBe(true);
    expect(vignette([16.37, 48.21], [16.4, 48.2])).toBe(true);
  });
});
