-- Up Migration
-- Riwayat keterangan "kenapa line tidak jalan": setiap isi baru / ubah / hapus ditulis sebagai baris baru (append-only),
-- di transaksi yang sama dengan perubahannya. Menyimpan nilai lama (prev_*) agar terlihat apa yang diubah dan oleh siapa.
-- actor_name disalin saat kejadian supaya riwayat tetap terbaca walau akun diganti nama / dinonaktifkan.
-- Tabel ini juga sumber saran ketik (catatan yang pernah diisi), sehingga catatan yang dihapus tetap bisa disarankan.

CREATE TABLE line_day_note_history (
  id           bigserial PRIMARY KEY,
  line_code    text NOT NULL REFERENCES lines(line_code),
  day          text NOT NULL CHECK (length(day) = 10),
  action       text NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  reason       text NOT NULL,
  note         text NOT NULL DEFAULT '',
  prev_reason  text,
  prev_note    text,
  actor_id     integer REFERENCES users(id),
  actor_name   text NOT NULL,
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX line_day_note_history_cell_idx ON line_day_note_history (line_code, day);
CREATE INDEX line_day_note_history_day_idx ON line_day_note_history (day);

-- Catatan yang sudah ada sebelum fitur ini dicatat sebagai kejadian 'create' awal.
INSERT INTO line_day_note_history (line_code, day, action, reason, note, actor_id, actor_name, at)
SELECT n.line_code, n.day, 'create', n.reason, n.note, n.updated_by, COALESCE(u.display_name, '(tidak diketahui)'), n.updated_at
FROM line_day_notes n LEFT JOIN users u ON u.id = n.updated_by;

-- Izin tulis dipisah dari dashboard.investigate (yang juga membuka laporan mentah):
--   linenote.edit   = isi baru & ubah keterangan
--   linenote.delete = hapus keterangan
-- Role yang selama ini boleh menulis (punya dashboard.investigate) tetap boleh isi/ubah; hapus hanya untuk Admin.
INSERT INTO role_permissions (role_id, permission)
SELECT rp.role_id, 'linenote.edit' FROM role_permissions rp WHERE rp.permission = 'dashboard.investigate';

INSERT INTO role_permissions (role_id, permission)
SELECT r.id, 'linenote.delete' FROM roles r WHERE r.code = 'admin';

-- Down Migration
DELETE FROM role_permissions WHERE permission IN ('linenote.edit', 'linenote.delete');
DROP TABLE IF EXISTS line_day_note_history;
