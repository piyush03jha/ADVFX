# API operational scripts

- `release-migrate.sh` applies committed Prisma migrations.
- `../package.json:db:migrate:deploy` runs `prisma migrate deploy`.
- `../package.json:db:release` applies migrations and seeds the configured admin accounts.
- `cleanup-optimized-originals.ts` (`npm run storage:cleanup-originals`) is a one-time cleanup of originals and temporary copies left by 3D conversion jobs that were already optimized and published. It is a dry run unless `--apply` is passed, and it never deletes an optimized model that a product uses. Run the dry run first, review the list, then add `--apply`.

The production API should start with exactly one instance until rate limiting, CAPTCHA nonces and scheduled jobs are moved to shared infrastructure.

### Backblaze conversion storage audit

Run `npm run storage:audit-conversions` using the intended environment's DATABASE_URL and existing STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID and STORAGE_SECRET_ACCESS_KEY (B2 application key with listFiles; listBuckets if not bucket-restricted). This command is read-only; it lists all versions under conversions/, counts current versus hidden/superseded upload bytes, and reports visible objects without a matching conversion job or known catalog reference as review candidates, never as approved deletions. It also reports missing referenced output keys. Unfinished multipart part bytes are not included. Use a dedicated read-only application key if possible. Do not run an audit while uploads or publication are active if you need a consistent report. Backblaze lifecycle rules, not this command, remove hidden data. Keep the conversions/ rule with no upload-to-hide expiry and a one-day hidden-version retention if that is the desired policy. Never delete a prefix or an orphan report automatically. Existing cleanup apply should only be run after reviewing its dry run and pausing conversion/publication operations.

### Storage monitoring and retry

Admin → Storage shows cached native B2 inventory by prefix (not actual account quota or download usage). STORAGE_MONITOR_CAP_GB is a display threshold only. Native listings replace bulk HEAD checks in the cleanup CLI; errors abort the scan. Attach a Railway volume to the asset-serving API, e.g. /data, and set ASSET_CACHE_DIR=/data/asset-cache and ASSET_CACHE_MAX_MB=2048 (allow extra disk space for concurrent temporary files). The Railway mount path is also auto-detected. Cache keys are namespaced by endpoint and bucket. Use only a dedicated cache directory. To enable bounded hourly retries on a single conversion worker, set CONVERSION_CLEANUP_RETRY_ENABLED=true; it only retries conversion-owned source/converted objects for completed jobs with verified retained models and never deletes catalog objects or previews. Published staging output, orphan objects and catalog originals still require manual review. No migration needed.
