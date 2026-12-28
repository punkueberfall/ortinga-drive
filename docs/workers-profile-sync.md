# Profile sync on Cloudflare Workers

Profile reads and writes go through the `ProfileSync` Durable Object when the Worker has a
`PROFILE_SYNC` binding. The object merges each edit with the current profile and commits the
merged value and its new revision in one storage transaction. Separate Worker isolates use the
same object. The HTTP response fields `kvEnabled` and `persistedToKv` still indicate persistent
storage and a successful commit for existing web clients.

## Configure an existing deployment

1. Copy the `durable_objects` binding and the `profile-sync-v1` SQLite migration from
   [wrangler.example.jsonc](../wrangler.example.jsonc) into your deployment configuration.
   Preserve any existing migrations and append this one with a unique tag. If you deploy named
   Wrangler environments, add the binding to each environment that uses profile sync.
2. Keep the existing `TELEMETRY_KV` namespace bound during the upgrade. Stop traffic to older
   Worker versions that can still write profiles or routes directly to KV and allow their recent KV writes
   to propagate before directing profile traffic to the new version. Use a single deployment for
   the changeover.
3. On the first profile access, the Durable Object imports `user_profile_sync_v1` from that
   namespace. If KV is unreadable, the profile API returns HTTP 503 and retries the import on the
   next access. After a successful import, profile operations use the Durable Object and leave
   the legacy key intact. Verify the migrated profile and its revision with a profile read.

An updated Worker with legacy KV and no `PROFILE_SYNC` binding can read the legacy profile. Profile
writes return HTTP 503 and name the missing binding. Installations with both bindings omitted use
the local-only, in-memory profile path. A fresh deployment can use the Durable Object independently
of KV. Telemetry stays in KV.

## Active route handoff

The same binding hosts a separate object named `active-route`. No additional migration
tag is needed. Stop old writers during cutover. The object can import the unexpired
`active_car_route_v1` snapshot from KV on first access. New handoffs and car replans
commit there with a 48-hour lifetime. The legacy KV key is not updated. Avoid rolling
back to a KV-only route writer after cutover. A Worker without `PROFILE_SYNC` cannot
coordinate these writes and returns HTTP 503 on handoff. Node and Docker use local storage.

A replan checks the trip revision again inside the write transaction. HTTP 409 with
`route_changed` means a newer handoff or another replan won. Reload the current trip.

The legacy KV key is a pre-migration snapshot. Roll back only to a version that uses the same
Durable Object for profiles. Preserve the binding and namespace when changing environments.
Deployments use one synced profile each. Use the existing API authentication or Cloudflare Access
to control who can reach it.

See the [Cloudflare Durable Objects storage documentation](https://developers.cloudflare.com/durable-objects/best-practices/access-durable-objects-storage/)
and the [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/).

## Concurrent edits

The existing merge rules still resolve competing changes to the same entry by item timestamp or
tombstone. Replaying a known deletion leaves later additions intact.
The browser reports edits in `changedFields` for vehicles, active vehicle, preferences,
home and work. These are five separate fields. Two explicit edits to the same field
resolve in server commit order. The server tracks `fieldRevisions` so older clients
with a base revision cannot overwrite fields changed since that revision by resending
a snapshot. Clients without a base revision still rely on timestamps.
Older clients without a matching revision must send explicit tombstones
to delete entries on Workers. An omitted item may have been added by a different device.

The Durable Object stores the profile as a single value. A write that exceeds the SQLite-backed
storage value size fails and leaves the previous revision in place. If a legacy profile is too
large to import, reduce the profile size in the legacy store before retrying the import.

## Local integration test

Run this from the repository root with its dependencies installed.

```sh
node --test tests/workers/profileSync.integration.mjs
```

The test bundles the production Worker and runs it against Miniflare's local workerd runtime
with disposable KV and SQLite Durable Object bindings. Two independent front Workers take
matching revision snapshots and submit concurrent additions, edits and tombstones. A third
Worker checks the final state. The test also covers retry after an unreadable legacy profile
and the behavior of deployments that have only the legacy binding.
