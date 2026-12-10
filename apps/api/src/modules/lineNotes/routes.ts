// Keterangan "kenapa line tidak jalan" (Monitoring → Target vs Actual): alasan manual per line per tanggal.
// shift = 0 → seluruh hari (tidak ada output sama sekali); shift 1..3 → hanya shift itu yang tidak jalan (shift lain jalan).
// Baca (alasan, riwayat, saran ketik): dashboard.view — semua yang melihat dashboard boleh tahu alasannya.
// Isi/ubah: linenote.edit. Hapus: linenote.delete (default hanya Admin). Keduanya hanya untuk line di lokasi dalam
// cakupan akunnya. Setiap isi/ubah/hapus ditulis ke line_day_note_history (append-only, satu transaksi dengan perubahannya).
import { Router } from 'express';
import { NO_OUTPUT_NOTE_MAX, noOutputReasonError } from '@v3/shared';
import { z } from 'zod';
import { canSeeLocation, requireMenu, requirePermission } from '../../http/auth.js';
import { badRequest, conflict, forbidden, notFound, parseInput } from '../../http/errors.js';
import { isoDate, lineCode, rangeQuery, versionField } from '../../http/schemas.js';
import { withTransaction, type DbPool } from '../../db/pool.js';
import { saveVersioned } from '../../db/optimistic.js';
import { recordAudit } from '../audit/auditService.js';
import { loadNoOutputReasons } from '../settings/settingsService.js';

const WIB_OFFSET_MS = 7 * 3600000;

const serialize = (row: Record<string, unknown>) => ({
  line_code: String(row['line_code']),
  day: String(row['day']),
  shift: Number(row['shift'] ?? 0),
  reason: String(row['reason']),
  note: String(row['note'] ?? ''),
  version: Number(row['version']),
  ...(row['updated_by_name'] !== undefined ? { updated_by: row['updated_by_name'] === null ? null : String(row['updated_by_name']) } : {}),
  ...(row['updated_at'] !== undefined ? { updated_at: new Date(String(row['updated_at'])).toISOString() } : {}),
});

const serializeHistory = (row: Record<string, unknown>) => ({
  id: Number(row['id']),
  line_code: String(row['line_code']),
  day: String(row['day']),
  shift: Number(row['shift'] ?? 0),
  action: String(row['action']),
  reason: String(row['reason']),
  note: String(row['note'] ?? ''),
  prev_reason: row['prev_reason'] === null || row['prev_reason'] === undefined ? null : String(row['prev_reason']),
  prev_note: row['prev_note'] === null || row['prev_note'] === undefined ? null : String(row['prev_note']),
  actor: String(row['actor_name']),
  at: new Date(String(row['at'])).toISOString(),
});

const shiftQuery = z.coerce.number().int().min(0).max(3);

const SUGGESTION_SOURCE_ROWS = 3000;
const SUGGESTION_LIMIT = 200;

export function lineNotesRoutes(pool: DbPool, clock: () => number): Router {
  const r = Router();
  r.use(requireMenu('monitoring-output'));
  const todayWib = (): string => new Date(clock() + WIB_OFFSET_MS).toISOString().slice(0, 10);

  r.get('/', requirePermission('dashboard.view'), async (req, res, next) => {
    try {
      const q = parseInput(rangeQuery, req.query);
      const scope = req.principal?.locations ?? [];
      if (q.location && !canSeeLocation(scope, q.location)) throw forbidden('Lokasi di luar cakupan akun Anda');
      const params: unknown[] = [q.start, q.end];
      let extra = '';
      if (q.line) {
        params.push(q.line);
        extra += ` AND n.line_code = $${params.length}`;
      }
      if (q.location) {
        params.push(q.location);
        extra += ` AND l.location = $${params.length}`;
      }
      const { rows } = await pool.query(
        `SELECT n.line_code, n.day, n.shift, n.reason, n.note, n.version, n.updated_at, u.display_name AS updated_by_name, l.location
         FROM line_day_notes n
         JOIN lines l ON l.line_code = n.line_code
         LEFT JOIN users u ON u.id = n.updated_by
         WHERE n.day >= $1 AND n.day <= $2${extra}
         ORDER BY n.day, n.line_code, n.shift`,
        params,
      );
      const visible = rows.filter((row) => canSeeLocation(scope, String(row['location'])));
      res.json({ data: visible.map(serialize), status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  // Riwayat isi/ubah/hapus. Terbaru dulu. Hanya lokasi dalam cakupan akun (sama seperti GET /).
  r.get('/history', requirePermission('dashboard.view'), async (req, res, next) => {
    try {
      const q = parseInput(rangeQuery, req.query);
      const scope = req.principal?.locations ?? [];
      if (q.location && !canSeeLocation(scope, q.location)) throw forbidden('Lokasi di luar cakupan akun Anda');
      const params: unknown[] = [q.start, q.end];
      let extra = '';
      if (q.line) {
        params.push(q.line);
        extra += ` AND h.line_code = $${params.length}`;
      }
      if (q.location) {
        params.push(q.location);
        extra += ` AND l.location = $${params.length}`;
      }
      if (req.query['shift'] !== undefined) {
        params.push(parseInput(shiftQuery, req.query['shift']));
        extra += ` AND h.shift = $${params.length}`;
      }
      const { rows } = await pool.query(
        `SELECT h.id, h.line_code, h.day, h.shift, h.action, h.reason, h.note, h.prev_reason, h.prev_note, h.actor_name, h.at, l.location
         FROM line_day_note_history h
         JOIN lines l ON l.line_code = h.line_code
         WHERE h.day >= $1 AND h.day <= $2${extra}
         ORDER BY h.id DESC
         LIMIT 500`,
        params,
      );
      const visible = rows.filter((row) => canSeeLocation(scope, String(row['location'])));
      res.json({ data: visible.map(serializeHistory), status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  // Saran ketik: catatan yang pernah diisi (dari riwayat), paling sering dipakai dulu. Hanya lokasi dalam cakupan akun,
  // supaya catatan lokasi lain tidak bocor. Dihitung di aplikasi (bukan SQL) agar sama di Postgres asli dan pg-mem.
  r.get('/suggestions', requirePermission('dashboard.view'), async (req, res, next) => {
    try {
      const scope = req.principal?.locations ?? [];
      const { rows } = await pool.query(
        `SELECT h.note, l.location
         FROM line_day_note_history h
         JOIN lines l ON l.line_code = h.line_code
         WHERE h.action <> 'delete' AND h.note <> ''
         ORDER BY h.id DESC
         LIMIT ${SUGGESTION_SOURCE_ROWS}`,
      );
      const byKey = new Map<string, { text: string; count: number; order: number }>();
      rows.forEach((row, order) => {
        if (!canSeeLocation(scope, String(row['location']))) return;
        const text = String(row['note']).trim();
        if (!text) return;
        const key = text.toLocaleLowerCase('id');
        const hit = byKey.get(key);
        if (hit) hit.count += 1;
        else byKey.set(key, { text, count: 1, order }); // baris pertama = pemakaian terbaru → ejaan terbaru dipakai
      });
      const data = [...byKey.values()]
        .sort((a, b) => b.count - a.count || a.order - b.order)
        .slice(0, SUGGESTION_LIMIT)
        .map(({ text, count }) => ({ text, count }));
      res.json({ data, status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  r.put('/', requirePermission('linenote.edit'), async (req, res, next) => {
    try {
      const b = parseInput(
        z.object({
          line_code: lineCode,
          day: isoDate,
          shift: shiftQuery.default(0),
          reason: z.string().trim().min(1).max(70),
          note: z.string().trim().max(NO_OUTPUT_NOTE_MAX).default(''),
          version: versionField,
        }),
        req.body,
      );
      const invalid = noOutputReasonError(b.reason, b.note, await loadNoOutputReasons(pool));
      if (invalid) throw badRequest(invalid);
      if (b.day > todayWib()) throw badRequest('Alasan hanya bisa diisi untuk hari ini atau tanggal yang sudah lewat.');
      const userId = req.principal?.id ?? null;
      const saved = await withTransaction(pool, async (tx) => {
        const line = await tx.query('SELECT location, shift_scheme FROM lines WHERE line_code = $1 FOR SHARE', [b.line_code]);
        if (!line.rows.length) throw notFound('Line tidak terdaftar');
        if (!canSeeLocation(req.principal?.locations ?? [], String(line.rows[0]?.['location']))) throw forbidden();
        const scheme = Number(line.rows[0]?.['shift_scheme'] ?? 2);
        if (b.shift > scheme) throw badRequest(`Line ini hanya ${scheme} shift.`);
        const before = (
          await tx.query('SELECT reason, note FROM line_day_notes WHERE line_code = $1 AND day = $2 AND shift = $3', [
            b.line_code,
            b.day,
            b.shift,
          ])
        ).rows[0];
        const row = await saveVersioned(tx, {
          version: b.version,
          insertSql: `INSERT INTO line_day_notes (line_code, day, shift, reason, note, updated_by) VALUES ($1, $2, $3, $4, $5, $6)
                      RETURNING line_code, day, shift, reason, note, version`,
          insertParams: [b.line_code, b.day, b.shift, b.reason, b.note, userId],
          updateSql: `UPDATE line_day_notes SET reason = $4, note = $5, updated_by = $6, version = version + 1, updated_at = now()
                      WHERE line_code = $1 AND day = $2 AND shift = $3 AND version = $7 RETURNING line_code, day, shift, reason, note, version`,
          updateParams: [b.line_code, b.day, b.shift, b.reason, b.note, userId],
        });
        await tx.query(
          `INSERT INTO line_day_note_history (line_code, day, shift, action, reason, note, prev_reason, prev_note, actor_id, actor_name)
           VALUES ($1, $2, $10, $3, $4, $5, $6, $7, $8, $9)`,
          [
            b.line_code,
            b.day,
            before ? 'update' : 'create',
            b.reason,
            b.note,
            before ? String(before['reason']) : null,
            before ? String(before['note'] ?? '') : null,
            userId,
            req.principal?.name ?? '(tidak diketahui)',
            b.shift,
          ],
        );
        await recordAudit(tx, req, {
          action: 'lineNote.save',
          target: `${b.line_code}/${b.day}${b.shift ? `/shift${b.shift}` : ''}`,
          detail: { reason: b.reason, shift: b.shift },
        });
        return row;
      });
      res.json({ data: serialize(saved), status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  r.delete('/', requirePermission('linenote.delete'), async (req, res, next) => {
    try {
      // version wajib: menghapus berdasarkan tampilan lama tidak boleh membuang perubahan orang lain.
      const q = parseInput(
        z.object({ line: lineCode, day: isoDate, shift: shiftQuery.default(0), version: z.coerce.number().int().positive() }),
        req.query,
      );
      await withTransaction(pool, async (tx) => {
        const line = await tx.query('SELECT location FROM lines WHERE line_code = $1 FOR SHARE', [q.line]);
        if (!line.rows.length) throw notFound('Line tidak terdaftar');
        if (!canSeeLocation(req.principal?.locations ?? [], String(line.rows[0]?.['location']))) throw forbidden();
        const del = await tx.query(
          'DELETE FROM line_day_notes WHERE line_code = $1 AND day = $2 AND shift = $3 AND version = $4 RETURNING reason, note',
          [q.line, q.day, q.shift, q.version],
        );
        if (!del.rows.length) {
          const still = await tx.query('SELECT 1 FROM line_day_notes WHERE line_code = $1 AND day = $2 AND shift = $3', [
            q.line,
            q.day,
            q.shift,
          ]);
          throw still.rows.length ? conflict() : notFound('Alasan untuk tanggal ini tidak ada');
        }
        // Nilai yang dihapus disimpan di riwayat (reason/note = nilai terakhir) agar penghapusan bisa ditelusuri.
        await tx.query(
          `INSERT INTO line_day_note_history (line_code, day, shift, action, reason, note, prev_reason, prev_note, actor_id, actor_name)
           VALUES ($1, $2, $7, 'delete', $3, $4, $3, $4, $5, $6)`,
          [
            q.line,
            q.day,
            String(del.rows[0]?.['reason']),
            String(del.rows[0]?.['note'] ?? ''),
            req.principal?.id ?? null,
            req.principal?.name ?? '(tidak diketahui)',
            q.shift,
          ],
        );
        await recordAudit(tx, req, {
          action: 'lineNote.delete',
          target: `${q.line}/${q.day}${q.shift ? `/shift${q.shift}` : ''}`,
          detail: { reason: String(del.rows[0]?.['reason']), shift: q.shift },
        });
      });
      res.json({ data: null, status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  return r;
}
