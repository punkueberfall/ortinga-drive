import { readFileSync, appendFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import process from 'node:process';

// Follow static imports, including any newly introduced vendor chunks.
const manifest = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'));
const eager = new Set();
function visit(id) {
  if (eager.has(id)) return;
  eager.add(id);
  for (const dep of manifest[id].imports ?? []) visit(dep);
}
visit('index.html');
const rows = Object.entries(manifest)
  .filter(([, m]) => m.file.endsWith('.js'))
  .map(([id, m]) => {
    const bytes = readFileSync('dist/' + m.file);
    return {
      name: m.name,
      load: eager.has(id) ? 'static' : 'dynamic',
      bytes: bytes.length,
      gzip: gzipSync(bytes).length,
    };
  });
const table =
  [
    '### JavaScript payload',
    '| Chunk | Import | Bytes | Gzip bytes |',
    '|---|---|---:|---:|',
    ...rows.map((r) => `| ${r.name} | ${r.load} | ${r.bytes} | ${r.gzip} |`),
  ].join('\n') + '\n';
process.stdout.write(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table);
const entry = rows.find((r) => r.name === manifest['index.html'].name);
const map = rows.find((r) => r.name === 'vendor-maplibre');
const initial = rows.filter((r) => r.load === 'static' && r !== map);
if (
  !entry ||
  entry.bytes >= 500000 ||
  !map ||
  map.bytes > 1100000 ||
  initial.reduce((sum, r) => sum + r.gzip, 0) > 160000 ||
  rows.find((r) => r.name === 'ResultPanel')?.load !== 'dynamic'
) {
  throw Error(
    'JavaScript budget exceeded or a required chunk is missing. See docs/build-budget.md.',
  );
}
