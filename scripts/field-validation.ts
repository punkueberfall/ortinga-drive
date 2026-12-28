import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { VEHICLE_CATALOG } from '../shared/vehicleCatalog.js';

const metrics = {
  energyKwh: { min: 0, max: 1000 },
  arrivalSocPct: { min: 0, max: 100 },
  chargingMinutes: { min: 0, max: 10080 },
} as const;
type Metric = keyof typeof metrics;
type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function distribution(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    min: sorted[0],
    p50:
      (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) /
      2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    max: sorted[sorted.length - 1],
  };
}

/** Aggregate only recognized catalog models and the three explicitly supported metrics. */
export function summarizeFieldValidation(input: unknown) {
  if (!Array.isArray(input)) throw new Error('Expected a JSON array of records.');
  const ids = new Set(VEHICLE_CATALOG.map((vehicle) => vehicle.id));
  const groups = new Map<string, RecordValue[]>();
  let rejectedRecords = 0;
  for (const row of input) {
    if (!isRecord(row) || typeof row.modelId !== 'string' || !ids.has(row.modelId)) {
      rejectedRecords++;
      continue;
    }
    const group = groups.get(row.modelId) ?? [];
    group.push(row);
    groups.set(row.modelId, group);
  }
  const models = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([modelId, rows]) => {
      const results = {} as Record<Metric, unknown>;
      for (const metric of Object.keys(metrics) as Metric[]) {
        const planned: number[] = [];
        const measured: number[] = [];
        const errors: number[] = [];
        let missing = 0;
        let invalid = 0;
        const { min, max } = metrics[metric];
        for (const row of rows) {
          const p = isRecord(row.planned) ? row.planned[metric] : undefined;
          const m = isRecord(row.measured) ? row.measured[metric] : undefined;
          const valid = (v: unknown): v is number =>
            typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
          if ((p != null && !valid(p)) || (m != null && !valid(m))) {
            invalid++;
          } else if (p == null || m == null) {
            missing++;
          } else if (valid(p) && valid(m)) {
            planned.push(p);
            measured.push(m);
            errors.push(m - p);
          }
        }
        results[metric] = {
          count: errors.length,
          missing,
          invalid,
          bias: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : null,
          mae: errors.length ? errors.reduce((a, b) => a + Math.abs(b), 0) / errors.length : null,
          planned: distribution(planned),
          measured: distribution(measured),
          absoluteError: distribution(errors.map(Math.abs)),
        };
      }
      return { modelId, records: rows.length, metrics: results };
    });
  return { inputRecords: input.length, rejectedRecords, models };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3)
      throw new Error('Usage: node --import tsx scripts/field-validation.ts <json-file|->');
    const input: unknown = JSON.parse(
      readFileSync(process.argv[2] === '-' ? 0 : process.argv[2], 'utf8'),
    );
    process.stdout.write(JSON.stringify(summarizeFieldValidation(input), null, 2) + '\n');
  } catch {
    // Never echo input, file paths or parser messages, which may contain private data.
    process.stderr.write(
      'Could not read validation input. Usage: node --import tsx scripts/field-validation.ts <json-file|->\n',
    );
    process.exitCode = 1;
  }
}
