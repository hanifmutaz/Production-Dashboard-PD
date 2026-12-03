# Model data DB dashboard

Migrasi: `apps/api/migrations/1732400000000_init.sql` (node-pg-migrate, SQL). 23 tabel: `locations, roles, role_permissions, role_menus, users, user_site_scope, sessions, devices, device_pairing_codes, audit_log, export_templates, settings, lines, machines, products, targets, calendar_exceptions, shifts, loss_causes, defects, alerts, push_snapshots, push_status`.

- Tabel yang bisa diedit punya `version` + `updated_at`.
- Seed: 3 lokasi (internal aktif; sgp/systech on_hold), 3 role bawaan + permission, 5 definisi shift.
- Token sesi/perangkat/kode pairing disimpan sebagai hash SHA-256.
- Settings yang dipakai logika (disimpan di tabel `settings`, tanpa migrasi baru):
  - `line_status` = `{ requiredFields: RunningField[], staleEnabled, staleThresholdMin (15–1440), staleInSummary }`
  - `line_discovery` = `{ shift_scheme: 2|3, location }`
  - Belum disimpan → default (7 field wajib, stale aktif 120 menit, juga di ringkasan; line baru 2 shift internal).

Status uji: migrasi dijalankan di **pg-mem**. **Belum di Postgres asli** (BLK-001). Backup/restore belum dibuat.

## Migrasi 2 — `1732500000000_planning_lines.sql` (sesi 4)
- `lines` + `product`, `external_code`, `cycle_time` (Settings → Line).
- Tabel baru `line_targets(line_code, year, month, target, work_days, note, version, …)` — target per line (Monitoring Output).
- `device_pairing_codes` + `line_code`, `device_name`; `devices` + `line_code` — iPad terikat ke satu line.
- Settings `config.*` (tanpa migrasi): `config.general`, `config.kpi` (ketat), `config.display` (ketat), `config.source`, `config.machines|products|causes|defects|alerts` (`{rows}` ketat).

## Migrasi — `1733000000000_line_day_notes.sql`
- Tabel baru `line_day_notes(line_code, day, reason, note, version, updated_by, updated_at)`, PK `(line_code, day)`, FK `line_code → lines`, indeks `day`. Satu alasan manual per line per tanggal produksi ("kenapa line tidak jalan").
- `day` = teks `YYYY-MM-DD` (bebas zona waktu, sama dengan `sync_commands`). `reason` tanpa CHECK agar daftar alasan (`NO_OUTPUT_REASONS` di `packages/shared`) bisa bertambah tanpa migrasi; divalidasi di API.
- Rollback: `npm run db:migrate:down` menghapus tabel (catatan alasan hilang).
