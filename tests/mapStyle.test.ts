import { expect, it } from 'vitest';
import { softenDarkStyle } from '../src/lib/mapStyle';

it('lifts the near-black map colours in every notation and keeps the rest', () => {
  const layers = [
    { id: 'a', type: 'background', paint: { 'background-color': 'rgb(12,12,12)' } },
    { id: 'b', type: 'fill', source: 's', paint: { 'fill-color': 'rgb(27 ,27 ,29)' } },
    { id: 'c', type: 'line', source: 's', paint: { 'line-color': '#000', 'line-width': 2 } },
    {
      id: 'd',
      type: 'line',
      source: 's',
      paint: {
        'line-color': [
          'interpolate',
          ['linear'],
          ['zoom'],
          5.8,
          'hsla(0,0%,85%,0.53)',
          6,
          '#181818',
        ],
      },
    },
    { id: 'e', type: 'symbol', source: 's' },
  ];
  const style = { version: 8, sources: {}, layers } as never;
  expect(softenDarkStyle(style).layers.map((l) => l.paint)).toEqual([
    { 'background-color': 'rgba(46,48,51,1)' },
    { 'fill-color': 'rgba(66,68,71,1)' },
    { 'line-color': 'rgba(30,32,35,1)', 'line-width': 2 },
    {
      'line-color': [
        'interpolate',
        ['linear'],
        ['zoom'],
        5.8,
        'rgba(250,252,255,0.53)',
        6,
        'rgba(62,64,67,1)',
      ],
    },
    undefined,
  ]);
});
