/**
 * The backup's file name, dated by the LOCAL calendar day.
 *
 * Not `toISOString().slice(0, 10)`: that is the UTC day, so in Thailand every
 * backup made before 07:00 was named for the day before (seen in the 27.2
 * simulator: 00:12 on 8 December saved `coffee-brew-log-2026-12-07.json`). The
 * name is also how BackupFilePlugin keeps the newest five — it sorts by it — so
 * it must follow the day the user lives in. `getFullYear` is Gregorian whatever
 * the device calendar (a Thai phone shows BE 2569; the file still says 2026).
 */
export function backupFilename(now: Date = new Date()): string {
	const y = now.getFullYear();
	const m = String(now.getMonth() + 1).padStart(2, '0');
	const d = String(now.getDate()).padStart(2, '0');
	return `coffee-brew-log-${y}-${m}-${d}.json`;
}
