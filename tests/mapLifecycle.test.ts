import { describe, expect, it, vi } from 'vitest';
import { mountRouteMap } from '../src/components/map/useMapLifecycle';
import { installRouteInteractions } from '../src/components/map/routeInteractions';
import { installPinInteraction } from '../src/components/map/pinInteraction';
import { progressPlan } from '../e2e/fixtures/progress-plan';

vi.mock('maplibre-gl', () => {
  class Map {
    listeners = new globalThis.Map<string, Set<() => void>>();
    getLayer = () => true;
    addControl = vi.fn();
    remove = vi.fn();
    on(type: string, layer: string | (() => void), listener?: () => void) {
      const key = typeof layer === 'string' ? `${type}:${layer}` : type;
      const listeners = this.listeners.get(key) ?? new Set();
      listeners.add(typeof layer === 'string' ? listener! : layer);
      this.listeners.set(key, listeners);
    }
    off(type: string, layer: string | (() => void), listener?: () => void) {
      const key = typeof layer === 'string' ? `${type}:${layer}` : type;
      this.listeners.get(key)?.delete(typeof layer === 'string' ? listener! : layer);
    }
  }

  return { default: { Map, NavigationControl: class {} } };
});

describe('map listener lifecycle', () => {
  it('detaches delegated and map-wide listeners on route and map replacement', () => {
    const onDrag = vi.fn();
    const onStyle = vi.fn();
    const onSelectAlternative = vi.fn();
    const styleLoaded = vi.fn();
    type Listener = (event: { features: Array<{ properties: { altId: string } }> }) => void;

    for (let mount = 0; mount < 2; mount++) {
      let removeInteractions: (() => void) | undefined;
      const { map, dispose } = mountRouteMap({} as HTMLElement, onDrag, onStyle, (map) => {
        const removePin = installPinInteraction(
          map,
          () => ({ driving: false }),
          () => 0,
          vi.fn(),
        );
        return () => {
          removeInteractions?.();
          removePin();
        };
      });
      const { listeners } = map as unknown as { listeners: Map<string, Set<Listener>> };
      expect(listeners.get('click')?.size).toBe(1);
      expect(listeners.get('style.load')?.size).toBe(1);
      expect(listeners.get('dragstart')?.size).toBe(1);
      for (let update = 0; update < 2; update++) {
        removeInteractions?.();
        removeInteractions = installRouteInteractions(
          map,
          progressPlan,
          false,
          () => ({ onSelectAlternative }),
          vi.fn(),
          styleLoaded,
        );
        const select = listeners.get('click:alt-routes-line');
        expect(select?.size).toBe(1);
        select?.forEach((fn) => fn({ features: [{ properties: { altId: 'other' } }] }));
      }

      dispose();
      expect([...listeners.values()].every((set) => set.size === 0)).toBe(true);
      expect(map.remove).toHaveBeenCalledOnce();
    }
    expect(onSelectAlternative).toHaveBeenCalledTimes(4);
    expect(onSelectAlternative).toHaveBeenLastCalledWith('other');
  });
});
