import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

// Use the same bundler and Workers runtime that the project's pinned Wrangler uses.
const require = createRequire(import.meta.url);
const requireFromWrangler = createRequire(require.resolve('wrangler/package.json'));
const { build } = requireFromWrangler('esbuild');
const { convertV4MiniflareOptions, Miniflare } = requireFromWrangler('miniflare');

const legacyKey = 'user_profile_sync_v1';
const stamp = (minute) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const place = (id, label, minute) => ({
  id,
  label,
  address: label,
  lat: 47,
  lng: 15,
  updatedAt: stamp(minute),
});

function device(worker) {
  async function send(method, payload) {
    const reply = await worker.fetch('http://localhost/api/profile', {
      method,
      ...(payload && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    });
    return { status: reply.status, data: await reply.json() };
  }
  return {
    read: () => send('GET'),
    write: (payload) => send('PUT', payload),
  };
}

function assertPersisted(receipts, baseRevision) {
  for (const { status, data } of receipts) {
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.kvEnabled, true);
    assert.equal(data.persistedToKv, true);
  }
  assert.deepEqual(
    receipts.map(({ data }) => data.profile.revision).sort((a, b) => a - b),
    receipts.map((_, i) => baseRevision + i + 1),
  );
}

test('Workers merge overlapping profile snapshots in one durable transaction per write', async (t) => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../../server/cf-entry.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    write: false,
  });
  const worker = (name, durableObjects) => ({
    name,
    modules: [{ type: 'ESModule', path: name + '.mjs', contents: bundle.outputFiles[0].text }],
    compatibilityDate: '2026-12-20',
    kvNamespaces: { TELEMETRY_KV: 'legacy-profile' },
    durableObjects,
  });
  const binding = { PROFILE_SYNC: { className: 'ProfileSync', useSQLite: true } };
  const sharedBinding = { PROFILE_SYNC: { ...binding.PROFILE_SYNC, scriptName: 'device-a' } };
  const local = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        worker('device-a', binding),
        worker('device-b', sharedBinding),
        worker('reader', sharedBinding),
        worker('legacy'),
        { ...worker('fresh', binding), kvNamespaces: undefined },
      ],
    }),
  );
  t.after(() => local.dispose());
  const [a, b, reader, legacy] = await Promise.all(
    ['device-a', 'device-b', 'reader', 'legacy'].map(async (name) =>
      device(await local.getWorker(name)),
    ),
  );
  const kv = await local.getKVNamespace('TELEMETRY_KV', 'device-a');
  // The same namespace hosts a separate route instance, even when the profile is unreadable.
  const routeA = {
    originLabel: 'Graz',
    destinationLabel: 'A',
    totalDistanceKm: 240,
    etaMinutes: 120,
    sentAt: new Date().toISOString(),
  };
  await kv.put('active_car_route_v1', JSON.stringify(routeA));
  const readRoute = async () =>
    (
      await (
        await (await local.getWorker('reader')).fetch('http://localhost/api/active-route')
      ).json()
    ).route;
  assert.equal((await readRoute()).destinationLabel, 'A');
  const routeReply = await (
    await local.getWorker('device-b')
  ).fetch('http://localhost/api/active-route', {
    method: 'PUT',
    body: JSON.stringify({ ...routeA, destinationLabel: 'B' }),
  });
  assert.equal(routeReply.status, 200);
  const routeB = await readRoute();
  assert.equal(routeB.destinationLabel, 'B');
  const ns = await local.getDurableObjectNamespace('PROFILE_SYNC', 'device-a');
  const conditional = (expected, destinationLabel) =>
    ns
      .get(ns.idFromName('active-route'))
      .fetch('https://profile.internal/active-route', {
        method: 'PUT',
        body: JSON.stringify({ expected, route: { ...routeA, destinationLabel } }),
      });
  assert.equal((await conditional(routeA.sentAt, 'late A')).status, 409);
  assert.equal((await readRoute()).destinationLabel, 'B');
  const attempts = await Promise.all(['C', 'D'].map((name) => conditional(routeB.sentAt, name)));
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await readRoute()).destinationLabel, attempts[0].status === 200 ? 'C' : 'D');
  const fresh = device(await local.getWorker('fresh'));
  assert.deepEqual(await fresh.read(), { status: 200, data: { profile: null, kvEnabled: true } });
  assertPersisted(
    [await fresh.write({ vehicles: [], activeVehicleId: '', updatedAt: stamp(1), deleted: {} })],
    0,
  );
  const original = {
    vehicles: [],
    activeVehicleId: '',
    favorites: [place('home', 'Original favorite', 1)],
    updatedAt: stamp(1),
    revision: 7,
  };

  // A corrupted legacy source blocks initialization and writes until it can be read.
  await kv.put(legacyKey, '{corrupt');
  assert.equal((await a.read()).status, 503);
  assert.equal((await b.write(original)).status, 503);
  assert.equal(await kv.get(legacyKey), '{corrupt');

  await kv.put(legacyKey, JSON.stringify(original));
  assert.deepEqual((await legacy.read()).data.profile, original);
  const legacyWrite = await legacy.write({ ...original, favorites: [] });
  assert.equal(legacyWrite.status, 503);
  assert.equal(legacyWrite.data.persistedToKv, false);
  assert.match(legacyWrite.data.error, /PROFILE_SYNC/);

  async function snapshots() {
    // Both clients take the same base snapshot before either client's write is dispatched.
    const [left, right] = await Promise.all([a.read(), b.read()]);
    assert.equal(left.status, 200);
    assert.deepEqual(left, right);
    const { profile } = left.data;
    const baseRevision = profile.revision;
    return [
      { ...profile, baseRevision, deleted: profile.deleted ?? {} },
      { ...right.data.profile, baseRevision, deleted: right.data.profile.deleted ?? {} },
      baseRevision,
    ];
  }

  const [one, two, rev] = await snapshots();
  assert.equal(rev, 7);
  assertPersisted(
    await Promise.all([
      a.write({
        ...one,
        updatedAt: stamp(2),
        favorites: [...one.favorites, place('graz', 'Graz', 2)],
      }),
      b.write({
        ...two,
        updatedAt: stamp(3),
        favorites: [...two.favorites, place('wien', 'Wien', 3)],
      }),
    ]),
    rev,
  );
  assert.deepEqual((await reader.read()).data.profile.favorites.map(({ id }) => id).sort(), [
    'graz',
    'home',
    'wien',
  ]);

  const [beforeEditA, beforeEditB, editRev] = await snapshots();
  assertPersisted(
    await Promise.all([
      a.write({
        ...beforeEditA,
        updatedAt: stamp(4),
        favorites: beforeEditA.favorites.map((fav) =>
          fav.id === 'graz' ? place('graz', 'Graz Hbf', 4) : fav,
        ),
      }),
      b.write({
        ...beforeEditB,
        updatedAt: stamp(5),
        favorites: beforeEditB.favorites.map((fav) =>
          fav.id === 'wien' ? place('wien', 'Wien Hbf', 5) : fav,
        ),
      }),
    ]),
    editRev,
  );
  assert.deepEqual((await reader.read()).data.profile.favorites.map(({ label }) => label).sort(), [
    'Graz Hbf',
    'Original favorite',
    'Wien Hbf',
  ]);

  const [beforeDeleteA, beforeDeleteB, deleteRev] = await snapshots();
  assertPersisted(
    await Promise.all([
      a.write({
        ...beforeDeleteA,
        updatedAt: stamp(6),
        favorites: beforeDeleteA.favorites.filter(({ id }) => id !== 'graz'),
        deleted: { favorites: { graz: stamp(6) } },
      }),
      b.write({
        ...beforeDeleteB,
        updatedAt: stamp(7),
        favorites: beforeDeleteB.favorites.map((fav) =>
          fav.id === 'wien' ? place('wien', 'Wien Süd', 7) : fav,
        ),
      }),
    ]),
    deleteRev,
  );
  const final = (await reader.read()).data.profile;
  assert.equal(final.revision, 13);
  assert.deepEqual(final.favorites.map(({ label }) => label).sort(), [
    'Original favorite',
    'Wien Süd',
  ]);
  assert.deepEqual(final.deleted.favorites, { graz: stamp(6) });

  // Even an older client which omits revision and tombstones cannot erase unseen additions.
  const legacyPayload = { vehicles: [], activeVehicleId: '', updatedAt: stamp(10) };
  assertPersisted(
    await Promise.all([
      a.write({ ...legacyPayload, favorites: [place('linz', 'Linz', 8)] }),
      b.write({ ...legacyPayload, favorites: [place('st-poelten', 'St. Pölten', 9)] }),
    ]),
    final.revision,
  );
  const finalLegacy = (await reader.read()).data.profile;
  assert.equal(finalLegacy.revision, 15);
  assert.deepEqual(finalLegacy.favorites.map(({ id }) => id).sort(), [
    'home',
    'linz',
    'st-poelten',
    'wien',
  ]);
  const [officeSnapshot, carSnapshot, fieldRev] = await snapshots();
  const office = place('office', 'Office', 11);
  assertPersisted(
    [
      await a.write({
        ...officeSnapshot,
        changedFields: ['workPlace'],
        workPlace: office,
        updatedAt: stamp(11),
      }),
      await b.write({
        ...carSnapshot,
        changedFields: ['activeVehicleId', 'options'],
        activeVehicleId: 'car-b',
        options: { minDestinationSocPct: 25 },
        updatedAt: stamp(12),
      }),
    ],
    fieldRev,
  );
  const fieldMerged = (await reader.read()).data.profile;
  assert.deepEqual(fieldMerged.workPlace, office);
  assert.equal(fieldMerged.activeVehicleId, 'car-b');
  assert.equal(fieldMerged.options.minDestinationSocPct, 25);

  // The reader replays the deletion from its own latest snapshot after re-creation.
  const cleared = await a.write({
    ...fieldMerged,
    baseRevision: fieldMerged.revision,
    deleted: { ...fieldMerged.deleted, recentClearedAt: stamp(13) },
    updatedAt: stamp(13),
  });
  assertPersisted([cleared], fieldMerged.revision);
  const recent = { id: 'graz', label: 'Graz', lat: 47, lng: 15, usedAt: stamp(14) };
  const reCreated = await b.write({
    ...cleared.data.profile,
    baseRevision: cleared.data.profile.revision,
    recentPlaces: [recent],
    favorites: [...cleared.data.profile.favorites, place('graz', 'Graz', 14)],
    updatedAt: stamp(14),
  });
  assertPersisted([reCreated], cleared.data.profile.revision);
  const replayed = await reader.write({
    ...reCreated.data.profile,
    baseRevision: reCreated.data.profile.revision,
    updatedAt: stamp(15),
  });
  assertPersisted([replayed], reCreated.data.profile.revision);
  assert.deepEqual(replayed.data.profile.recentPlaces, [recent]);
  assert.ok(replayed.data.profile.favorites.some(({ id }) => id === 'graz'));

  assert.deepEqual(JSON.parse(await kv.get(legacyKey)), original);
});
