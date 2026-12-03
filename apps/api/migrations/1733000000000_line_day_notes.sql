-- Up Migration
-- Keterangan manual "kenapa line tidak jalan": satu baris per line per tanggal produksi.
-- Hanya untuk hari ketika line punya target tetapi tidak ada output; aturan itu dijaga di UI/API (packages/shared/noOutputReason.ts).
-- day disimpan sebagai teks YYYY-MM-DD (sama dengan sync_commands) agar bebas zona waktu.
-- Kode alasan sengaja tanpa CHECK agar daftar alasan bisa bertambah tanpa migrasi; divalidasi zod di API.

CREATE TABLE line_day_notes (
  line_code   text NOT NULL REFERENCES lines(line_code),
  day         text NOT NULL CHECK (length(day) = 10),
  reason      text NOT NULL,
  note        text NOT NULL DEFAULT '',
  version     integer NOT NULL DEFAULT 1,
  updated_by  integer REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (line_code, day)
);
CREATE INDEX line_day_notes_day_idx ON line_day_notes (day);

-- Down Migration
DROP TABLE IF EXISTS line_day_notes;
