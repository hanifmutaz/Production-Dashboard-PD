# Kontrak API v3

Sukses: `{ data, status, meta? }`. "Tidak ada data" = **200** + `data: null` + `status` (`no_data`, `shift_not_found`, `on_hold`, `waiting`, `not_running`). Error: `{ error: { code, message, requestId } }`. Request tulis berbasis cookie wajib header `x-v3-csrf: 1`.

**Konvensi angka (keputusan OQ):** stoptime = menit; deviasi = Plan − Actual (positif = kurang); reject = M107 saja; `reject_ppm` = Σreject/(Σoutput+Σreject)×1e6; `oee` gabungan = berbobot jam_target tanpa anomali, `oee_anomaly_count` = jumlah report OEE di luar 0–100.

| Method & path | Izin | Keterangan |
|---|---|---|
| `POST /api/v3/auth/login` · `POST /logout` · `GET /me` | publik / login | cookie `v3_session`; `/me` → `today`, `now`, `menus`, `line` |
| `POST /api/v3/auth/pair` | publik (rate limit) | `{code,name}` → `{device, token}` |
| `GET /api/v3/reporting/line-detail?line=&date?&shift?` | dashboard.view | `LineDetail` + `missing_fields` |
| `GET /api/v3/reporting/summary/current?location?` | dashboard.view | + `lines[].status`, `lines[].missing_fields` |
| `GET /api/v3/reporting/summary/daily?date=` · `/summary/monthly?year=&month=` · `/summary/range?start=&end=` | dashboard.view | `SummaryTotals` (+ `stoptime_4m`) |
| `GET /api/v3/reporting/line-metrics?start=&end=&line?&perDay=1?` | dashboard.view | `{lines, rows: LineDayMetrics[]}` |
| `GET /api/v3/reporting/trend/range?start=&end=&line?` | dashboard.view | `days[].hasData` |
| `GET /api/v3/reporting/breakdown?start=&end=` | dashboard.view | + `reject_ppm` per line |
| `GET /api/v3/reporting/reject` · `/stoptime` | dashboard.view | |
| `GET /api/v3/reporting/reports?start=&end=` | dashboard.investigate | + `anomaly`, `sogo/shugyo/kikai`, `reject_ppm` |
| `GET /api/v3/executive/month?year=&month=` | dashboard.view | `locations[].achievement` (lama) + `locations[].split` + `totalSplit` |
| `GET /api/v3/executive/trend` · `PUT /target` · `GET/PUT /calendar` | view / config.edit | |
| `GET /api/v3/lines` · `PUT/DELETE /lines/:code` · `GET /lines/discover` · `POST /lines/sync` | view / config.edit | sync memakai `line_discovery` |
| `GET /api/v3/settings` · `GET /settings/effective` · `PUT /settings/:key` | view / config.edit | `line_status` & `line_discovery` divalidasi ketat |
| `/api/v3/access/*` (roles, users, devices, audit) | users/devices.manage, audit.view | |
| `POST /api/v3/export/preview?limit=` · `POST /api/v3/export` | export.run | body `{ds, format, start, end, period?, locations[], lines, shift, agg, columns[], name}`; 8 dataset sesuai `EXPORT_DATASETS` |
| `GET/POST /api/v3/export/templates` · `PUT/DELETE /templates/:id` | export.run | template per akun |
| `GET /api/v3/planning?year=&month=` · `PUT /api/v3/planning/line` | view / config.edit | target lokasi + target line |
| `GET /api/v3/line-notes?start=&end=&line?&location?` | dashboard.view | alasan manual "kenapa line tidak jalan", hanya lokasi dalam cakupan akun |
| `PUT /api/v3/line-notes` | linenote.edit | body `{line_code, day, reason, note?, version?}`; `reason` ∈ daftar alasan Settings; `other` wajib catatan; tanggal masa depan ditolak (400); baris yang ada tanpa `version` → 409; hanya line di lokasi akun; tercatat di audit (`lineNote.save`) **dan** `line_day_note_history` |
| `DELETE /api/v3/line-notes?line=&day=&version=` | linenote.delete (default hanya Admin) | `version` wajib; versi usang → 409; hanya line di lokasi akun; nilai terakhir disimpan di riwayat; audit `lineNote.delete` |
| `GET /api/v3/line-notes/history?start=&end=&line=&location=` | dashboard.view | riwayat isi/ubah/hapus (terbaru dulu, maks 500): `{id, line_code, day, action: create\|update\|delete, reason, note, prev_reason, prev_note, actor, at}`; hanya lokasi dalam cakupan akun |
| `GET /api/v3/line-notes/suggestions` | dashboard.view | saran ketik: `[{text, count}]` catatan yang pernah diisi (tanpa duplikat, paling sering dulu, maks 200); hanya lokasi dalam cakupan akun |
| `GET /api/v3/lines/all` | config.edit | termasuk nonaktif |
| `DELETE /api/v3/access/roles/:code` | users.manage | 409 bila masih dipakai |
| `POST /api/sync` · `GET /api/sync/status` | x-sync-key / view | PUSH subcont; 503 saat off |
| `GET /healthz` · `GET /readyz` | publik | |
