# Web build budget

Run `BUNDLE_REPORT=1 npm run build && node scripts/check-bundle.mjs` on Node 24.
The web job records raw and gzip bytes per JavaScript file in the Actions summary.
Limits use decimal bytes. The entry must stay below 500,000 bytes, all non-map
static imports together at or below 160,000 gzip bytes, and MapLibre at or
below 1,100,000 raw bytes. These limits prevent shifting code to another eager file.

Before splitting results, the entry was 503.79 kB (155.02 kB gzip). The first
split measured 432.72 kB (134.96 kB gzip). The home screen needs the map and
React immediately, but the result panel loads only when viewing a route.
Restoring a saved result also loads this panel. The browser test checks initial
script requests independently of the manifest.

Workbox still precaches the result panel for offline use. The full precache
(about 1.83 MiB at the split, including styles and icons) is reported by the
PWA build step. Static imports measure execution dependencies, not all network
traffic. Dynamic imports can include the service worker registration library.
Gzip sizes are estimates, not measured transfer times.
