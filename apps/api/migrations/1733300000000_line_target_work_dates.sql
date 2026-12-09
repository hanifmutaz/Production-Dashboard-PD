-- Up Migration
-- Hari kerja per line per bulan berdasarkan tanggal (mis. line hanya direncanakan jalan di akhir bulan).
-- work_dates kosong = data lama: hanya jumlah hari (work_days) yang diketahui, hari kerja mengikuti kalender lokasi.
-- work_dates terisi = work_days selalu sama dengan jumlah tanggal (dijaga oleh API).

ALTER TABLE line_targets ADD COLUMN work_dates text[] NOT NULL DEFAULT '{}';

-- Down Migration
ALTER TABLE line_targets DROP COLUMN IF EXISTS work_dates;
