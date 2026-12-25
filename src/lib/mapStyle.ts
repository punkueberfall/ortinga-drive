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

export function softenDarkStyle(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((layer) =>
      layer.paint
        ? { ...layer, paint: JSON.parse(JSON.stringify(layer.paint).replace(COLOR, lift)) }
        : layer,
    ),
  };
}
