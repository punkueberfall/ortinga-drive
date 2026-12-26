import type { StyleSpecification } from 'maplibre-gl';

const COLOR = /#[\da-f]{3,6}\b|(rgb|hsl)a?\(([^)]*)\)/gi;

/** OpenFreeMap's dark style is nearly black and all grey: lift every colour to anthracite. */
function lift(color: string, fn: string | undefined, args: string | undefined): string {
  let grey: number;
  let alpha = '1';
  if (fn && args) {
    const parts = args.split(',').map((p) => p.trim());
    grey = fn.toLowerCase() === 'hsl' ? parseFloat(parts[2]) * 2.55 : parseFloat(parts[0]);
    alpha = parts[3] ?? '1';
  } else {
    grey = parseInt(color.length < 7 ? color[1].repeat(2) : color.slice(1, 3), 16);
  }
  const v = Math.min(250, Math.round(30 + grey * 1.35));
  return `rgba(${v},${v + 2},${v + 5},${alpha})`;
}

/**
 * Enhance administrative borders in OpenFreeMap's dark style so country borders
 * (e.g. AT/DE/SI/IT) stand out crisply against anthracite roads without clashing
 * with green/blue/amber SoC route segments.
 */
function enhanceBoundaryPaint(
  layerId: string,
  paint: Record<string, unknown>,
): Record<string, unknown> {
  if (layerId.startsWith('boundary_country')) {
    return {
      ...paint,
      'line-color': 'rgba(198, 184, 240, 0.84)',
      'line-opacity': 1,
      'line-blur': 0.3,
      'line-width': ['interpolate', ['exponential', 1.2], ['zoom'], 3, 1.4, 7, 2.2, 12, 3.5, 18, 6],
    };
  }
  if (layerId === 'boundary_state') {
    return {
      ...paint,
      'line-color': 'rgba(156, 168, 188, 0.48)',
      'line-opacity': 1,
      'line-blur': 0.3,
    };
  }
  return paint;
}

export function softenDarkStyle(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((layer) => {
      if (!layer.paint) return layer;
      const lifted = JSON.parse(JSON.stringify(layer.paint).replace(COLOR, lift)) as Record<
        string,
        unknown
      >;
      return {
        ...layer,
        paint: enhanceBoundaryPaint(layer.id, lifted),
      } as typeof layer;
    }),
  };
}
