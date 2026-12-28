import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');

describe('Sprint C — UI/UX, Light Mode, Accessibility & Perf (#59)', () => {
  it('U1: mobile sheet defaults result & drive views to level 1 and App renders collapsed live-drive HUD + ChevronUp at level 1', () => {
    const sheetSrc = read('src/lib/useSheet.ts');
    expect(sheetSrc).toContain("view === 'home' || view === 'result' || view === 'drive' ? 1 : 2");

    const appSrc = read('src/App.tsx');
    expect(appSrc).toContain("cardView === 'drive' && !mobileSheetExpanded");
    expect(appSrc).toContain('sheet.level === 1 ? (');
  });

  it('U2: Light Mode defines contrast overrides, VehicleModal uses dark scrim, and ElevationSocChart uses theme variables + touch scrubbing', () => {
    const css = read('src/index.css');
    expect(css).toContain('--color-emerald-400: #047857;');
    expect(css).toContain('--color-violet-100: #4c1d95;');
    expect(css).toContain('--color-rose-400: #be123c;');
    expect(css).toContain('.text-always-white');
    expect(css).toContain('.bg-white\\/8');

    const vehicleModal = read('src/components/VehicleModal.tsx');
    expect(vehicleModal).not.toContain('bg-slate-950/80');
    expect(vehicleModal).toContain('bg-black/70');

    const chart = read('src/components/ElevationSocChart.tsx');
    expect(chart).toContain('onPointerDown');
    expect(chart).toContain('onPointerMove');
    expect(chart).toContain('fill="var(--subtle)"');
  });

  it('U3 & U4: PlanOptionsModal has single cargo control + sticky Apply bar + cleared chargeAtDestination, and TripSummary renders all speed options', () => {
    const optionsModal = [
      read('src/components/PlanOptionsModal.tsx'),
      ...fs
        .readdirSync('src/components/options')
        .map((file) => read('src/components/options/' + file)),
    ].join('\n');
    expect(optionsModal).not.toContain("t('Fahrradträger montiert'");
    expect(optionsModal).toContain('chargeAtDestination: undefined');
    expect(optionsModal).toContain('sticky bottom-0');

    const summary = read('src/components/TripSummary.tsx');
    expect(summary).not.toContain('plan.speedOptions.slice(0, 3)');
    expect(summary).toContain('<TripAdvisories');
    expect(read('src/components/trip/TripAdvisories.tsx')).toContain('expandedTollId');
  });

  it('U5: accessibility labels, localized Panorama/Bewertungen, and memoized planningVehicle', () => {
    expect(read('src/panels/SavedPanel.tsx')).toContain("aria-label={t('Zurück', 'Back')}");
    expect(read('src/panels/DestinationsPanel.tsx')).toContain("t('Panorama', 'Scenic')");
    expect(read('src/components/trip/ChargingStopCard.tsx')).toContain(
      "t('Bewertungen', 'Reviews')",
    );
    expect(read('src/features/planning.ts')).toContain('useMemo(');
    expect(read('src/panels/ResultPanel.tsx')).toContain('useMemo(');
  });
});
