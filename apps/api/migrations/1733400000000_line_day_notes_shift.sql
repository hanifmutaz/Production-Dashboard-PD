-- Up Migration
-- Keterangan "kenapa tidak jalan" per shift: line 2/3 shift yang hanya menjalankan sebagian shift pada satu hari
-- (mis. hanya Shift 1 yang membuat PCB) perlu alasan untuk shift yang tidak jalan.
-- shift = 0 → seluruh hari (perilaku lama, semua catatan yang sudah ada); 1..3 → shift itu saja.

ALTER TABLE line_day_notes ADD COLUMN shift smallint NOT NULL DEFAULT 0 CHECK (shift BETWEEN 0 AND 3);
ALTER TABLE line_day_notes DROP CONSTRAINT line_day_notes_pkey;
ALTER TABLE line_day_notes ADD PRIMARY KEY (line_code, day, shift);

ALTER TABLE line_day_note_history ADD COLUMN shift smallint NOT NULL DEFAULT 0 CHECK (shift BETWEEN 0 AND 3);
DROP INDEX line_day_note_history_cell_idx;
CREATE INDEX line_day_note_history_cell_idx ON line_day_note_history (line_code, day, shift);

-- Down Migration
DELETE FROM line_day_notes WHERE shift <> 0;
DELETE FROM line_day_note_history WHERE shift <> 0;
DROP INDEX IF EXISTS line_day_note_history_cell_idx;
CREATE INDEX line_day_note_history_cell_idx ON line_day_note_history (line_code, day);
ALTER TABLE line_day_note_history DROP COLUMN IF EXISTS shift;
ALTER TABLE line_day_notes DROP CONSTRAINT line_day_notes_pkey;
ALTER TABLE line_day_notes DROP COLUMN IF EXISTS shift;
ALTER TABLE line_day_notes ADD PRIMARY KEY (line_code, day);
