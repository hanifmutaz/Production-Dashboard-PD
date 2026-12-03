-- Up Migration
-- Kontrol sync dari Settings: perintah kirim-ulang (backfill) per lokasi + jejak terakhir pengirim membaca kontrol.
-- Tanggal disimpan sebagai teks YYYY-MM-DD (sama dengan type 'production-day-YYYY-MM-DD' di push_snapshots) agar bebas zona waktu.

CREATE TABLE sync_commands (
  id            serial PRIMARY KEY,
  source        text NOT NULL CHECK (source IN ('sgp', 'systech')),
  from_date     text NOT NULL,
  to_date       text NOT NULL,
  requested_by  integer REFERENCES users(id),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  delivered_at  timestamptz,
  completed_at  timestamptz,
  cancelled_at  timestamptz,
  CHECK (from_date <= to_date)
);
CREATE INDEX sync_commands_source_idx ON sync_commands (source, id);

ALTER TABLE push_status ADD COLUMN last_polled timestamptz;

-- Down Migration
ALTER TABLE push_status DROP COLUMN IF EXISTS last_polled;
DROP TABLE IF EXISTS sync_commands;
