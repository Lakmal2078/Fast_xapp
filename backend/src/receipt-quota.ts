/** Atomic per-owner attempt limits. Fixed windows; not a substitute for edge/IP limits. */
export async function consumeReceiptUploadQuota(
  db: D1Database, ownerUid: string, now = Date.now()
): Promise<boolean> {
  const minute = Math.floor(now / 60_000);
  const day = Math.floor(now / 86_400_000);
  const result = await db.prepare(`
    INSERT INTO receipt_upload_quota(owner_uid,minute_window,minute_count,day_window,day_count)
    VALUES (?, ?, 1, ?, 1)
    ON CONFLICT(owner_uid) DO UPDATE SET
      minute_count=CASE WHEN minute_window=excluded.minute_window THEN minute_count+1 ELSE 1 END,
      minute_window=excluded.minute_window,
      day_count=CASE WHEN day_window=excluded.day_window THEN day_count+1 ELSE 1 END,
      day_window=excluded.day_window
    WHERE (minute_window<excluded.minute_window OR
           (minute_window=excluded.minute_window AND minute_count<10))
      AND (day_window<excluded.day_window OR
           (day_window=excluded.day_window AND day_count<50))
  `).bind(ownerUid,minute,day).run();
  return result.meta.changes === 1;
}
