# Automatic permanent B2 conversion cleanup

The conversion worker can purge hidden versions of **new conversion-owned intermediates only**. Disabled by default. On the designated single conversion worker, after validation and deployment:

```env
CONVERSION_CLEANUP_RETRY_ENABLED=true
CONVERSION_PERMANENT_CLEANUP_ENABLED=true
CONVERSION_PERMANENT_CLEANUP_START_AT=2026-12-03T18:00:00Z
```

Replace the example UTC timestamp with the actual activation time, keep it stable across deployments, and do not backdate it. This is an irreversible retention policy: enable only if original uploads are not required for printing, backups, or recovery. Keep conversion job records until cleanup has run; deleted jobs are excluded and require manual review. The B2 key needs listFiles and deleteFiles and access to both conversion and retained product prefixes. No migration required.

Every hour when idle, after claiming queued work, scan at most five completed jobs and purge at most ten eligible versions. Both the latest hide marker and the upload version must be at least 24 hours old; job must have been created after activation and its normal cleanup must have cleared source and converted references. READY standalone jobs retain the verified optimized output. PUBLISHED jobs require the registered canonical product model with matching size and cleared staging output. The policy excludes existing catalog-owned sources, previews, visible files and their history, older jobs, orphans, unfinished uploads, failed jobs and known cross-references. No product object or database row is deleted. The native B2 guard re-lists the exact key before permanent deletion. Metadata checks are not binary integrity checks; external references are not known. Database checks and B2 operations are not atomic; use one designated worker, do not repurpose hidden conversion keys, and keep backups where needed. On network/metadata errors the pass stops and the next idle interval scans again. Job records removed early and excluded versions remain for manual review. Logs report successful pass totals; on partial failure audit the inventory.

Disable or revise any broad B2 lifecycle rule on conversions/ that would independently delete protected hidden versions. Existing manual purge commands are unchanged apart from stronger native version metadata checks. Rollback: set CONVERSION_PERMANENT_CLEANUP_ENABLED=false and redeploy the worker; this does not restore already purged versions.

Validate locally:
```bash
npm test -- --runInBand permanent-conversion-cleanup b2-inventory conversion-cleanup
npm run build
npm run storage:audit-conversions
```
