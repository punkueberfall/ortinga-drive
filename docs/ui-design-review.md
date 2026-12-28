# Ortinga Drive — UI/UX Design Review

> Historical review. See [current build evidence and open limitations](release-and-recovery.md).

> **Audit Date:** 2026-12-26 · **Reference Standards:** Vercel Web Interface Guidelines, Apple Human Interface Guidelines (Maps & Sheets), Material Design 3, Linear / Refactoring UI

---

## Audit Summary & Actionable Findings

| # | Guideline Principle | Current Finding in Ortinga Drive | Fix Plan |
| --- | --- | --- | --- |
| 1 | **44px Touch Targets & Zero Tap Delay** (Apple HIG, Vercel HIG) | Floating toolbar & map action buttons are 40px (`h-10`), Home/Work edit pencils are 24px (`h-6 w-6`), and `touch-action: manipulation` / tap-highlight reset are missing globally. | Raise floating toolbar & map buttons to `44px` (`h-11`), enlarge Home/Work edit buttons to `36px` (`h-9 w-9`), add `touch-action: manipulation` & `-webkit-tap-highlight-color: transparent`. |
| 2 | **Scroll Containment & Zero Layout Jitter** (Apple HIG Sheets, Vercel HIG) | Scrollable sheet/panel container lacks `overscroll-behavior: contain` and `scrollbar-gutter: stable`, allowing mobile rubber-banding and desktop scrollbar width jumps between short/long views. | Apply `overscroll-contain` and desktop `scrollbar-gutter: stable` on the planner scroll container and modals. |
| 3 | **Tactile Micro-Interactions & Reduced Motion** (Linear, Material 3) | Buttons only change hover colour with no tactile active press state; transitions lack unified snappy easing; raw `<details>` summaries use inconsistent spacing. | Add subtle active press feedback (`active:scale-[0.985]`) with crisp `150ms cubic-bezier(0.2, 0, 0, 1)` transitions (disabled under `prefers-reduced-motion: reduce`), plus polished disclosure rows. |
| 4 | **Semantic Surface Ladder & Frosted Glass Consistency** (Linear, Apple HIG) | `TripSummary.tsx` hero/stop cards and `RouteMap.tsx` pin bar mix hardcoded `slate-900`/`slate-950` colours with semantic tokens (`bg-surface`, `bg-field`, `bg-card`), causing inconsistent elevation contrast across Anthracite Dark and Light themes. | Align `TripSummary`, `RouteMap` pin bar, and `Toolbar` floating pills onto the unified semantic surface ladder (`bg-surface/95`, `bg-field`, `bg-card`) with crisp hairline borders. |
| 5 | **Typographic Polish & Indeterminate Progress** (Vercel HIG, Refactoring UI) | Several loading states use ASCII `...` instead of typographic ellipsis `…`, and route calculation lacks a smooth top indeterminate progress accent line across views. | Standardize typographic ellipsis (`…`) across loading states, tighten headline tracking (`tracking-tight`), and add a sleek top shimmer progress bar on the planner card during active route calculation. |
