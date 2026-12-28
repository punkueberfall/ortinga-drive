# Identifying a build and recovering a self-hosted store

## Which version is installed?

| Identifier | Meaning |
| --- | --- |
| Settings → Web-Build | First eight characters of the Cloudflare Pages, Workers CI or GitHub commit variable, in that order. Without those variables the build shows its UTC build time. For a local image record its digest and source revision too. |
| Android versionCode | ANDROID_VERSION_CODE, set to the workflow run number for signed CI releases. Local default is 1. |
| Android versionName | 1.0 followed by the version code as the third component. |
| package.json | Private npm package metadata. It does not identify a deployed PWA. |
| [Roadmap](ROADMAP.md) | Feature milestones, including the v2.0 catalog. A milestone alone does not establish a deployed build or store release. |

The engineering and architecture reviews dated 2026-12-26 are historical assessments.
The [2026-12-28 main baseline](https://github.com/punkueberfall/ortinga-drive/commit/6230f013495ea31244c6838946e93af219caa4c1)
includes the replan, speed and FileKV fixes. Its [CI run](https://github.com/punkueberfall/ortinga-drive/actions/runs/52269375799)
passed. Use the [latest main runs](https://github.com/punkueberfall/ortinga-drive/actions/workflows/ci.yml?query=branch%3Amain)
for subsequent revisions. PRs run Android debug checks. A signed bundle requires the main branch and configured signing secrets.
[Vehicle field validation](https://github.com/punkueberfall/ortinga-drive/issues/117) remains outstanding.
A browser test with simulated providers cannot establish on-road accuracy.

## Backup for Docker Compose or Synology

The bundled Compose service mounts the named volume ortinga_data at /data.
The store is /data/ortinga-kv.json. With standalone Node, use the directory
configured by DATA_DIR. Without DATA_DIR the in-memory store cannot be
recovered after stopping. This procedure applies to FileKV only. Keep browser
storage, deployment configuration and Cloudflare data on separate backup plans.

1. Schedule downtime outside an active trip. Use the same Compose project and
   volume as the running instance. Check free space and access permissions.
   Never remove the volume. Stop all writers before copying.
2. On the Docker host, use a private, new directory for each snapshot. Run
   these commands in the Compose directory. Stop on any error.

```sh
umask 077
backup=$(mktemp -d "$HOME/ortinga-backup.XXXXXXXX")
docker compose stop ortinga-drive
docker compose cp ortinga-drive:/data/ortinga-kv.json "$backup/ortinga-kv.json"
(cd "$backup" && sha256sum ortinga-kv.json > SHA256SUMS)
docker compose start ortinga-drive
```

3. Keep the snapshot and checksum together in protected storage outside the
   volume. They can contain vehicle locations, history and profile data. Keep
   multiple generations. A successful copy of a corrupt file is still corrupt.

## Restore

1. Stop all writers. Set the shell variable backup to the chosen snapshot
   directory. Verify its checksum before touching the volume. Save the current
   file separately even if it is corrupt. If the file is absent, skip only
   the copy of the damaged original.

```sh
(cd "$backup" && sha256sum -c SHA256SUMS)
docker compose stop ortinga-drive
recovery=$(mktemp -d "$HOME/ortinga-recovery.XXXXXXXX")
docker compose cp ortinga-drive:/data/ortinga-kv.json "$recovery/damaged.json"
```

2. Stage the backup in the same volume. The one-off container below uses
   the service image and user. It validates the JSON shape before atomic
   replacement. If it fails, leave the service stopped and check the snapshot,
   available space, permissions and volume binding.

```sh
docker compose run --rm -T --no-deps --entrypoint node ortinga-drive -e '
  const fs = require("node:fs");
  const file = "/data/ortinga-kv.json";
  const bytes = fs.readFileSync(0);
  const data = JSON.parse(bytes);
  if (!data || Array.isArray(data) || typeof data !== "object" ||
      !Object.values(data).every(v => v && typeof v.value === "string" &&
        (v.expiresAtMs === undefined || Number.isFinite(v.expiresAtMs)))) {
    throw Error("Unexpected FileKV backup format");
  }
  const stage = file + ".restore-" + process.pid;
  fs.writeFileSync(stage, bytes, {flag:"wx",mode:0o600});
  fs.renameSync(stage, file);
' < "$backup/ortinga-kv.json"
```

3. After successful replacement, start the service with `docker compose start ortinga-drive`.
   Inspect logs, check /api/health and verify expected favorites and vehicle
   settings before reconnecting other clients. Expired entries may be absent.
   Verify a reversible change survives a restart. If validation fails, stop
   writers again and use another verified snapshot. Keep the damaged original.

## Rehearsal

Run `npm test -- tests/fileKvRestore.test.ts tests/fileKv.test.ts` on Node 24.
The rehearsal creates a disposable store, checks a failed rename, corrupts
the disposable file, restores a verified snapshot and tests persistence after
restart. It does not access a running NAS or production volume.
