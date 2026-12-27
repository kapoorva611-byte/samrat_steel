# Private backups

Run commands from the backend folder. Install PostgreSQL client tools matching the server. Set PG_BIN to their absolute bin folder if they are outside PATH. Create a private, encrypted directory outside the repository and uploads. Give only the backup account and authorised administrators access, including Windows folder permissions. Set BACKUP_DIR to its absolute path. Keep a second protected copy off the application machine.

Run `npm run backup` during a quiet window with writes paused. The compressed database dump and private images and catalogue-imports folders are saved with checksums. If object storage is enabled, the account needs list and read access to both prefixes. This reads the objects, so consider bandwidth before scheduling. Each snapshot is a full copy. Keep database and upload settings consistent. Confirm the last backup date on the admin dashboard. Check exit codes and investigate incomplete folders manually.

For nightly runs, schedule `node src/scripts/backup.mjs backup` with Windows Task Scheduler or cron, using an absolute Node executable, the backend working directory and a protected environment. Prevent overlapping runs. BACKUP_RETENTION_DAYS defaults to 14. Expiry runs only after a successful backup and targets only completed snapshots owned by this script. No schedule is enabled automatically.

## Restore drill

1. Use only a trusted snapshot on a separate, non-production host. Check that the manifest belongs to the intended backup. Checksums detect corruption, not malicious changes.
2. Create a fresh empty local database named samrat_restore_drill. Set RESTORE_DATABASE_URL to its connection URL and RESTORE_UPLOAD_DIR to a new absolute folder that does not exist. Keep DATABASE_URL pointing at a different database. Never put credentials in command history.
3. Run `npm run restore -- samrat-<timestamp>-<id>` with the exact snapshot folder name. The script uses one database transaction, never drops existing tables and restores files locally. On error use a fresh test destination. Start a separate test instance with the restored database and uploads, disabling object storage in that instance. Verify users, stock, invoices, images and permissions before any planned cutover. Re-upload files to an isolated bucket separately if needed. No cutover or cloud writes happen automatically.
4. For a synthetic round trip on the local test database run `npm run backup:test` with PG_BIN set in the shell. The drill uses only its own randomly named test schema and temporary files.
