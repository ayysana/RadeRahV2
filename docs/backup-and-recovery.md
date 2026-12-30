# Backup and recovery

## What is backed up

| Data | Method | Frequency (recommended) | RPO |
| --- | --- | --- | --- |
| PostgreSQL (all business data) | `pg_dump -Fc` via `scripts/backup.sh` | nightly + **before every deploy** (deploy.sh runs it) | ≤ 24 h (streaming PITR is optional, see §5) |
| Object storage (Garage volume: uploaded files, images) | `tar` of the `raderah_garage-data` volume, taken with Garage **stopped** (a consistent copy: its LMDB metadata must not change mid-copy; downloads are unavailable for the seconds it takes) | nightly | ≤ 24 h |
| Secrets / env file | **not** in backups — keep an offline copy of `infra/.env.prod` | on change | – |

Backups land in `./backups` (`BACKUP_DIR`), which must be on **another disk** or synced off the server
(rsync/restic to another host or object storage). A backup on the same failing disk is not a backup.

## Schedule (cron on the host)

```bash
# /etc/cron.d/raderah-backup — nightly at 03:30 Tehran time
30 3 * * * raderah  cd /opt/raderah && SKIP_STORAGE=0 /opt/raderah/scripts/backup.sh >> /var/log/raderah-backup.log 2>&1
```

`BACKUP_RETENTION_DAYS` (default 14) prunes old dumps/archives automatically.

Integrity by construction: `pg_dump` writes to `<name>.partial`; only after it succeeded and its table of
contents parsed (`pg_restore --list` inside the postgres container — nothing to install on the host) is the file
renamed to `raderah-db-<stamp>.dump` (mode 600). The object-storage archive follows the same rule. A backup that
exists under its final name is therefore a readable one. `SKIP_STORAGE=1` skips the object-storage archive
(e.g. for an extra ad-hoc database dump during the day).

## Restore

```bash
# Safe (default): restores into a NEW database and leaves the live one untouched
./scripts/restore.sh backups/raderah-db-20260101T033000Z.dump
# Destructive: overwrites the live database (stops api/web, asks you to type the database name;
# every table in it is dropped and recreated from the dump)
./scripts/restore.sh backups/raderah-db-20260101T033000Z.dump --in-place
# Object storage (stops Garage first: the metadata and the data directories must change together)
C="docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod"
$C stop garage
docker run --rm -v raderah_garage-data:/data -v "$PWD/backups:/backup:ro" alpine:3.21 sh -c 'rm -rf /data/* && tar xzf /backup/raderah-storage-<stamp>.tgz -C /data'
$C start garage
```

A restored database carries its own `_prisma_migrations` history: after an in-place restore of an **older** dump,
redeploy the release that matches it (`git checkout <commit> && ./scripts/deploy.sh --skip-backup`) — never run
`prisma migrate deploy` on top of a newer schema dump blindly; `rollback.sh` prints the same advice.
`restore.sh` (default mode) leaves the live database untouched and prints how to switch over.

After a restore, restart the API (`docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d --force-recreate api`)
so caches (settings) reload. SpotPlayer licences and payment records are part of the database; external
providers keep their own state — reconcile with `docs/deployment.md → Troubleshooting` if needed.

## Verification drills

- Weekly: `ls backups/` shows a fresh pair every day (the script already verified each archive's table of contents).
- Monthly: restore the latest dump on a staging server and run `scripts/smoke.sh` plus the storage smoke
  (`docker compose … exec -T api node /app/scripts/storage-smoke.mjs`).

## Retention & personal data

OTP codes are hashed and expire in minutes; sessions expire; audit logs and payment records are kept
indefinitely (legal/financial). Personal data removal requests are handled by the admin (account
suspension + anonymisation procedure documented in `docs/security.md`).
