import maplibregl from 'maplibre-gl';
import type { RoutePlanResponse } from '../../../shared/types';
import { availabilityInfo } from '../../lib/availability';
import { serverText } from '../../lib/serverTexts';
import { domEl, markerElement } from './markerElement';
import type { RouteMapProps } from './types';

type ChargerActions = Pick<RouteMapProps, 'onLockCharger' | 'onExcludeCharger'>;

export function renderRouteMarkers(
  map: maplibregl.Map,
  plan: RoutePlanResponse,
  showCorridorChargers: boolean,
  en: boolean,
  actions: () => ChargerActions,
) {
  const markers: maplibregl.Marker[] = [];
  const createDotMarker = (lng: number, lat: number, bg: string, label: string, title: string) => {
    const el = document.createElement('div');
    el.className =
      'flex items-center justify-center w-8 h-8 rounded-full text-xs font-extrabold text-white shadow-xl border-2 border-slate-950 cursor-pointer ring-4 ring-black/20';
    el.style.backgroundColor = bg;
    el.textContent = label;
    const popupEl = domEl('div', 'text-xs');
    popupEl.appendChild(domEl('div', 'font-semibold text-slate-100', title));
    const popup = new maplibregl.Popup({ offset: 16 }).setDOMContent(popupEl);
    const marker = new maplibregl.Marker({ element: el })
      .setLngLat([lng, lat])
      .setPopup(popup)
      .addTo(map);
    markers.push(marker);
  };

  createDotMarker(
    plan.origin.lng,
    plan.origin.lat,
    '#10b981',
    'A',
    `${en ? 'Start' : 'Start'}: ${serverText(plan.origin.label)} (${plan.summary.startSocPct}%)`,
  );
  createDotMarker(
    plan.destination.lng,
    plan.destination.lat,
    '#38bdf8',
    'B',
    `${en ? 'Destination' : 'Ziel'}: ${serverText(plan.destination.label)}${
      plan.roundTrip
        ? en
          ? ' (Turnaround)'
          : ' (Wendepunkt)'
        : ` (${en ? 'Arrival' : 'Ankunft'} ~${Math.round(plan.summary.arrivalSocPct)}%)`
    }`,
  );

  (plan.waypoints ?? []).forEach((wp, idx) => {
    createDotMarker(
      wp.lng,
      wp.lat,
      '#a855f7',
      `${idx + 1}`,
      `${en ? 'Via stop' : 'Via-Stopp'} ${idx + 1}: ${serverText(wp.label ?? '')}`,
    );
  });

  const plannedIds = new Set(plan.chargingStops.map((s) => s.station.id));

  if (showCorridorChargers) {
    for (const ch of plan.corridorChargers) {
      if (plannedIds.has(ch.id)) continue;
      // MapLibre moves markers with `transform` on this element; a CSS transition here makes
      // pins slide around whenever the map pans (e.g. when a popup opens). Effects go inside.
      const el = markerElement(
        'w-3 h-3 rounded-full bg-slate-800/95 border-2 border-emerald-400/80 hover:scale-150 transition cursor-pointer shadow',
      );
      el.title = `${serverText(ch.name)} (${ch.maxPowerKw} kW)`;

      const live = availabilityInfo(ch.availability);
      const popupEl = domEl('div', 'text-xs min-w-[190px]');
      popupEl.appendChild(domEl('div', 'font-semibold text-slate-100', serverText(ch.name)));
      popupEl.appendChild(
        domEl('div', 'text-slate-300 mt-0.5', `${ch.operator} • ${ch.maxPowerKw} kW CCS`),
      );
      popupEl.appendChild(
        domEl(
          'div',
          'text-slate-400',
          `km ${Math.round(ch.routeKm)} • ${ch.distanceFromRouteKm.toFixed(1)} km ${en ? 'off route' : 'abseits'}`,
        ),
      );
      if (live) {
        popupEl.appendChild(
          domEl(
            'div',
            `mt-1 text-[11px] font-medium ${live.full ? 'text-rose-400' : 'text-emerald-400'}`,
            `${live.text} · ${live.detail}`,
          ),
        );
      }

      if (actions().onLockCharger) {
        const btn = document.createElement('button');
        btn.className =
          'mt-2.5 w-full rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/40 px-2.5 py-1.5 text-xs font-semibold cursor-pointer';
        btn.textContent = en ? 'Plan as charging stop' : 'Als Ladestopp einplanen';
        btn.onclick = () => actions().onLockCharger?.(ch.id);
        popupEl.appendChild(btn);
      }

      const popup = new maplibregl.Popup({ offset: 10 }).setDOMContent(popupEl);
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([ch.lng, ch.lat])
        .setPopup(popup)
        .addTo(map);
      markers.push(marker);
    }
  }

  // Prominent charging stop pins
  plan.chargingStops.forEach((stop, idx) => {
    const el = markerElement(
      'flex items-center gap-1 rounded-full bg-amber-400 text-slate-950 font-extrabold text-xs px-3 py-1.5 shadow-2xl border-2 border-slate-950 cursor-pointer hover:scale-105 transition ring-4 ring-amber-400/20',
    );
    const pinInner = el.firstElementChild!;
    pinInner.appendChild(domEl('span', undefined, `⚡${idx + 1}`));
    pinInner.appendChild(domEl('span', undefined, `${Math.round(stop.chargeTimeMin)}m`));

    const avail = availabilityInfo(stop.station.availability);
    const popupEl = domEl('div', 'text-xs w-[248px] max-w-full space-y-1.5');

    const headerRow = domEl('div', 'flex items-center justify-between gap-2 pr-5');
    headerRow.appendChild(
      domEl(
        'span',
        'font-bold text-amber-400',
        `${en ? 'Charging stop' : 'Ladestopp'} #${idx + 1}`,
      ),
    );
    if (avail) {
      headerRow.appendChild(
        domEl(
          'span',
          `inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
            avail.full ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'
          }`,
          avail.text,
        ),
      );
    }
    popupEl.appendChild(headerRow);
    popupEl.appendChild(
      domEl('div', 'font-bold text-white text-sm leading-snug', serverText(stop.station.name)),
    );
    popupEl.appendChild(
      domEl(
        'div',
        'text-slate-300',
        `${stop.station.operator} • max. ${stop.station.maxPowerKw} kW`,
      ),
    );

    const hasPullThrough = Boolean(stop.station.pullThrough || stop.nearbyAmenities?.pullThrough);
    const busyPct =
      stop.station.congestionRisk && Number.isFinite(stop.station.congestionRisk.busyPct)
        ? Math.round(stop.station.congestionRisk.busyPct)
        : null;
    if (hasPullThrough || (busyPct !== null && busyPct >= 65)) {
      const badgesRow = domEl('div', 'flex flex-wrap gap-1');
      if (hasPullThrough) {
        badgesRow.appendChild(
          domEl(
            'span',
            'inline-block rounded-full bg-sky-500/15 text-sky-300 px-2 py-0.5 text-[10px] font-semibold',
            `🚐 ${en ? 'Pull-through' : 'Durchfahrt'}`,
          ),
        );
      }
      if (busyPct !== null && busyPct >= 65) {
        badgesRow.appendChild(
          domEl(
            'span',
            'inline-block rounded-full bg-amber-500/15 text-amber-300 px-2 py-0.5 text-[10px] font-semibold',
            `📊 ${en ? 'Often busy' : 'Oft belegt'} (${busyPct}%)`,
          ),
        );
      }
      popupEl.appendChild(badgesRow);
    }

    const statsGrid = domEl('div', 'grid grid-cols-2 gap-2 pt-1 text-[11px]');
    const battBox = domEl('div', 'min-w-0 rounded-xl bg-slate-800/90 px-2.5 py-1.5');
    battBox.appendChild(domEl('div', 'text-slate-400', en ? 'Battery' : 'Akku'));
    battBox.appendChild(
      domEl(
        'div',
        'font-bold text-emerald-300',
        `${Math.round(stop.arrivalSocPct)}% → ${Math.round(stop.departureSocPct)}%`,
      ),
    );
    statsGrid.appendChild(battBox);

    const timeBox = domEl('div', 'min-w-0 rounded-xl bg-slate-800/90 px-2.5 py-1.5');
    timeBox.appendChild(domEl('div', 'text-slate-400', en ? 'Charging time' : 'Ladedauer'));
    timeBox.appendChild(
      domEl(
        'div',
        'font-bold text-amber-300',
        `~${Math.round(stop.chargeTimeMin)} ${en ? 'min' : 'Min'}`,
      ),
    );
    timeBox.appendChild(
      domEl(
        'div',
        'text-slate-300',
        `~${en ? `€${stop.estimatedCostEur.toFixed(2)}` : `${stop.estimatedCostEur.toFixed(2).replace('.', ',')} €`}`,
      ),
    );
    statsGrid.appendChild(timeBox);
    popupEl.appendChild(statsGrid);

    if (actions().onExcludeCharger) {
      const btn = document.createElement('button');
      btn.className =
        'mt-1 w-full rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/35 px-2.5 py-1.5 text-xs font-semibold cursor-pointer';
      btn.textContent = en ? 'Avoid this charger & replan' : 'Diesen Lader meiden & neu berechnen';
      btn.onclick = () => actions().onExcludeCharger?.(stop.station.id);
      popupEl.appendChild(btn);
    }

    // MapLibre caps popups at 240px by default, narrower than this content plus padding.
    const popup = new maplibregl.Popup({ offset: 16, maxWidth: '300px' }).setDOMContent(popupEl);
    const marker = new maplibregl.Marker({ element: el })
      .setLngLat([stop.station.lng, stop.station.lat])
      .setPopup(popup)
      .addTo(map);
    markers.push(marker);
  });

  return () => markers.forEach((marker) => marker.remove());
}
