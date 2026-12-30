# Backup and recovery

## What is backed up

| Data | Method | Frequency (recommended) | RPO |
| --- | --- | --- | --- |
| PostgreSQL (all business data) | `pg_dump -Fc` via `scripts/backup.sh` | nightly + **before every deploy** (deploy.sh runs it) | ≤ 24 h (streaming PITR is optional, see §5) |
| Object storage (Garage volume: uploaded files, images) | `tar` of the `raderah_garage-data` volume, taken with Garage **stopped** (a consistent copy: its LMDB metadata must not change mid-copy; downloads are unavailable for the seconds it takes) | nightly | ≤ 24 h |
| Secrets / env file | **not** in backups — keep an offline copy of `infra/.env.prod` | on change | – |

Backups land in `./backups` (`BACKUP_DIR`) and must leave the host: set `BACKUP_OFFSITE_CMD` (per-artifact
command, the file path arrives as `$1` — e.g. `rsync -a "$1" backup@example.org:/srv/raderah/`), or sync the
directory out any other way. A backup on the same failing disk is not a backup; ransomware encrypts both
copies equally. `backup.sh` writes a small `raderah-manifest-<stamp>.txt` beside every dump, recording the git
revision and image ids that produced the state — `restore.sh` uses it to warn when you are about to restore
under different (newer) images than the backup came from.

## Encryption (personal data leaves the host)

Dumps contain names, sealed phone/e-mail columns, invoices and wallet balances; the storage archive contains
every uploaded file. Generate a key **on the machine that will decrypt** (not on the server), and set
`BACKUP_GPG_RECIPIENT` in `infra/.env.prod`:

```bash
gpg --quick-generate-key "raderah-backups" rsa3072 encr 1y   # on the admin workstation
gpg --export-secret-keys -a "raderah-backups" > raderah-backup-key.asc   # offline copy → gpg --import where needed
```
`backup.sh` then encrypts every artifact (mode 600, plaintext removed) and `restore.sh` decrypts
`.gpg` dumps transparently. Test the round trip **before** relying on it: an untested encrypted backup
is a rumor.

## Schedule (cron on the host — the deploy user, not root)

```bash
# /etc/cron.d/raderah-backup — nightly at 03:30 Tehran time; runs as the 'deploy' user (docker group,
# read access to infra/.env.prod through the script itself — no root, no world-readable log)
sudo tee /etc/cron.d/raderah-backup <<'EOF'
30 3 * * * deploy cd /opt/raderah && SKIP_STORAGE=0 ./scripts/backup.sh >> /var/log/raderah-backup.log 2>&1
EOF
sudo touch /var/log/raderah-backup.log && sudo chown deploy:deploy /var/log/raderah-backup.log
```
`BACKUP_RETENTION_DAYS` (default 14) prunes old dumps/archives automatically — including abandoned
`.partial`/`.gpg` debris from interrupted runs.

Integrity by construction: `pg_dump` writes to `<name>.partial`; only after it succeeded and its table of
contents parsed (`pg_restore --list` inside the postgres container — nothing to install on the host) is the file
renamed to `raderah-db-<stamp>.dump` (mode 600). The object-storage archive follows the same rule with an
explicit failure check — a failing archive step now *fails the backup* instead of printing "backup complete"
over a missing file. `SKIP_STORAGE=1` skips the object-storage archive (e.g. for an extra ad-hoc database dump
during the day). Set `HEALTHCHECK_PING_URL` (see `docs/monitoring.md`) so a backup that stops running alerts by
its silence; `backup.sh` also refuses to write into a filesystem with less than `BACKUP_MIN_FREE_MB` free
(default 2048) without a loud warning.

## Restore

```bash
# Safe (default): restores into a NEW database and leaves the live one untouched
./scripts/restore.sh backups/raderah-db-20260101T033000Z.dump          # .gpg files are decrypted on the fly
# Destructive: overwrites the live database (stops api/web, asks you to type the database name;
# every object contained in the dump replaces the live database's contents)
./scripts/restore.sh backups/raderah-db-20260101T033000Z.dump --in-place
# Object storage (stops Garage first: the metadata and the data directories must change together)
C="docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod"
$C stop garage
docker run --rm -v raderah_garage-data:/data -v "$PWD/backups:/backup:ro" alpine:3.21 sh -c 'rm -rf /data/* && tar xzf /backup/raderah-storage-<stamp>.tgz -C /data'
$C start garage
```

A restored database carries its own `_prisma_migrations` history: after an in-place restore of an **older**
dump, redeploy the release that matches it (`git checkout <commit> && ./scripts/deploy.sh --skip-backup`) —
never run `prisma migrate deploy` on top of a newer schema dump blindly; `rollback.sh` prints the same advice,
and `restore.sh` warns up front when the running images do not match the backup's manifest.
`restore.sh` (default mode) leaves the live database untouched and prints how to switch over.

After a restore, restart the API (`docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d --force-recreate api`)
so caches (settings) reload. SpotPlayer licences and payment records are part of the database; external
providers keep their own state — reconcile with `docs/deployment.md → Troubleshooting` if needed.

## Restore drill — run one **before launch**, and monthly afterwards

A backup that was never been restored is a hope, not a procedure. On the staging host (or a scratch compose
project on the production host, different `POSTGRES_DB`):

1. `./scripts/backup.sh`
2. `./scripts/restore.sh backups/raderah-db-<stamp>.dump` → new database created, no errors
3. `C=… ; $C exec postgres psql -U raderah -d <restored-db> -c 'select count(*) from system_settings'` → sane
4. restore the object-storage archive into a scratch Garage volume and run the storage smoke against it
5. **record it**: append a line to the runbook (date, dump name, what you verified). This section is the
   procedure the privacy notice and `docs/security.md` point at — a data-loss event is not the moment to
   discover the drill never ran.

## Retention & personal data

OTP codes are hashed and expire in minutes; sessions expire; audit logs and payment records are kept
indefinitely (legal/financial). Personal data removal requests are handled by the admin (account
suspension + anonymisation procedure documented in `docs/security.md`).
