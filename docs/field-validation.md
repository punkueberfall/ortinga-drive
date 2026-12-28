# Charging and arrival field validation

Issue #117 remains open for real-world validation. No field measurements have been collected or evaluated here. The parity vectors in [charging-parity.json](../tests/fixtures/charging-parity.json) check implementation agreement for specified vehicles and temperatures. They are synthetic reference expectations and cannot establish accuracy on the road.

## Optional field procedure

Invite volunteers to record paired predictions and measurements locally, only with their informed consent. Explain the purpose, what will be shared, who can access it and how to withdraw before aggregation. Participation is optional. Do not collect names, account IDs, locations, routes, timestamps, vehicle identifiers or raw telemetry. Keep any working records on the participant's device and delete them after the agreed review period. Share only aggregated reports with consent. Review small groups for reidentification risk and withhold them when appropriate.

Record the catalog model and predictions before the trip or charging session. Compare arrival SoC at the same endpoint in percentage points. For energy, use the same boundary for both values, preferably battery energy added in kWh. Charger-meter energy includes losses and should be identified separately and excluded if the prediction uses battery energy. Compare charging time using the same start and end events. The parity fixture's remainingMinutes excludes the web planner's 1.5-minute DC handshake. Apply that convention only when the observed interval matches it. Record relevant conditions such as temperature, charger limits and preconditioning separately in a consented, non-identifying study design if needed. Avoid mixing incompatible definitions.

Collect a range of models, temperatures and charging ranges where practical. Note selection bias, measurement uncertainty and missing data. Compare results with the intended use before setting acceptance thresholds. Small samples and repeated sessions from the same vehicle limit inference. No accuracy or calibration claim follows from fixture parity alone.

## Local reporting

Create a JSON array with one record per comparable session or trip. Use a catalog model ID and numeric values. Omit unavailable values or use null. The following numbers are illustrative only.

```json
[
  {
    "modelId": "vw-id3-neo-life-50-lfp",
    "planned": { "energyKwh": 35, "arrivalSocPct": 12, "chargingMinutes": 24 },
    "measured": { "energyKwh": 34, "arrivalSocPct": 11, "chargingMinutes": 26 }
  }
]
```

Run locally with `node --import tsx scripts/field-validation.ts /path/to/records.json` or pass `-` to read standard input. The report goes to standard output. The script does not write files or upload records. Unknown model IDs and non-record rows are counted as rejected. Extra fields are ignored. Do not include private fields in the input.

Each model reports paired counts, missing and invalid counts per metric, bias (measured minus planned), mean absolute error, and distributions of paired planned values, measured values and absolute errors. Distributions contain minimum, median, nearest-rank 95th percentile and maximum. Missing pairs are excluded from statistics. Invalid values take precedence over missing values. Accepted ranges are 0–1000 kWh, 0–100 percent and 0–10080 minutes. Empty statistics are null. Reports are not automatically safe to publish, especially for small groups.

## Comparison matrix and tolerances

Keep trip energy (battery consumption over the predicted leg) separate from charging energy (battery energy added). Use separate input files per definition and separate simulations from measurements. Cover small and large usable batteries, cold and mild battery temperatures, flat and mountain routes, and both charger-limited and vehicle-limited sessions. Run reports separately for each condition group. Publish the group definitions and paired counts with the aggregate results. Set field tolerances before examining measured errors, accounting for instrument precision and the intended use.

The web and Android tests use the same ID.3 and IONIQ 5 charging curves at 10–80% SoC, 150 kW and battery temperatures of −5 °C and 20 °C. Web charging minutes after the handshake deduction must match the fixture to six decimal places. Android allows an absolute difference of 0.000001 minutes before whole-minute display rounding. These are numerical regression tolerances only. The shared vectors do not validate route consumption, arrival SoC or actual charger performance.
