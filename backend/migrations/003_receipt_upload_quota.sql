-- Additive staging-only migration. One quota row per explicitly authorized uploader.
CREATE TABLE receipt_upload_quota (
    owner_uid TEXT PRIMARY KEY NOT NULL,
    minute_window INTEGER NOT NULL,
    minute_count INTEGER NOT NULL CHECK(minute_count >= 1),
    day_window INTEGER NOT NULL,
    day_count INTEGER NOT NULL CHECK(day_count >= 1)
);
