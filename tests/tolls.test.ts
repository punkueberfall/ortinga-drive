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
