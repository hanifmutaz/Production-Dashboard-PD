// Kontrol sync dari menu Settings (dashboard pusat Hirose). Pengirim SGP/Systech hanya melakukan request KELUAR:
// tiap siklus ia membaca GET /api/sync/control (kunci sync yang sama dengan push) lalu menjalankan pengaturan & perintah di sana.
// Tidak ada port masuk di sisi subcont, dan pengirim lama (tanpa panggilan ini) tetap bekerja seperti biasa.
import { z } from 'zod';
import type { Queryable } from '../../db/pool.js';

export const SYNC_SOURCES = ['sgp', 'systech'] as const;
export type SyncSource = (typeof SYNC_SOURCES)[number];

export const MAX_COMMAND_DAYS = 62;
export const MAX_OPEN_COMMANDS = 5;
/** Perintah yang belum tuntas setelah ini dianggap kedaluwarsa (mis. pengirim mati atau jam server subcont tertinggal). */
export const COMMAND_TTL_MS = 24 * 3600 * 1000;

const sourceControl = z
  .object({
    paused: z.boolean(),
    intervalSec: z.number().int().min(10).max(3600),
  })
  .strict();

export const syncControlSchema = z
  .object({
    sgp: sourceControl,
    systech: sourceControl,
    nightly: z
      .object({
        enabled: z.boolean(),
        days: z.number().int().min(1).max(MAX_COMMAND_DAYS),
        /** Jam WIB. Kirim ulang N hari terakhir sekali per hari setelah jam ini. */
        hour: z.number().int().min(0).max(23),
      })
      .strict(),
  })
  .strict();

export type SyncControl = z.infer<typeof syncControlSchema>;

export const DEFAULT_SYNC_CONTROL: SyncControl = {
  sgp: { paused: false, intervalSec: 60 },
  systech: { paused: false, intervalSec: 60 },
  nightly: { enabled: true, days: 31, hour: 2 },
};

const WIB_MS = 7 * 3600 * 1000;
export const wibDate = (nowMs: number): string => new Date(nowMs + WIB_MS).toISOString().slice(0, 10);
export const addDays = (date: string, n: number): string =>
  new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000) + 1;
export const dayType = (date: string): string => 'production-day-' + date;

export type CommandState = 'pending' | 'running' | 'done' | 'cancelled' | 'expired';

export interface CommandView {
  readonly id: number;
  readonly source: SyncSource;
  readonly from: string;
  readonly to: string;
  readonly state: CommandState;
  readonly days: number;
  /** Hari dalam rentang yang sudah diterima SETELAH perintah dibuat (diukur dengan jam server Hirose). */
  readonly received: number;
  readonly requestedAt: string;
  readonly requestedBy: number | null;
}

const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

async function dbNow(db: Queryable): Promise<number> {
  const { rows } = await db.query('SELECT now() AS n');
  return new Date(String(rows[0]?.['n'] instanceof Date ? (rows[0]['n'] as Date).toISOString() : rows[0]?.['n'])).getTime();
}

/** Jumlah hari di rentang yang snapshot-nya diterima sejak `since` (jam DB Hirose, tidak bergantung jam subcont). */
async function receivedSince(db: Queryable, source: string, from: string, to: string, since: string): Promise<number> {
  const { rows } = await db.query(
    'SELECT COUNT(*) AS n FROM push_snapshots WHERE source = $1 AND type >= $2 AND type <= $3 AND received_at >= $4',
    [source, dayType(from), dayType(to), since],
  );
  return Number(rows[0]?.['n'] ?? 0);
}

function stateOf(row: Record<string, unknown>, now: number): CommandState {
  if (row['cancelled_at']) return 'cancelled';
  if (row['completed_at']) return 'done';
  const requested = new Date(iso(row['requested_at']) ?? 0).getTime();
  if (now - requested > COMMAND_TTL_MS) return 'expired';
  return row['delivered_at'] ? 'running' : 'pending';
}

async function view(db: Queryable, row: Record<string, unknown>, now: number): Promise<CommandView> {
  const source = String(row['source']) as SyncSource;
  const from = String(row['from_date']);
  const to = String(row['to_date']);
  const days = daysBetween(from, to);
  const state = stateOf(row, now);
  const requestedAt = iso(row['requested_at']) ?? '';
  return {
    id: Number(row['id']),
    source,
    from,
    to,
    state,
    days,
    received: state === 'done' ? days : await receivedSince(db, source, from, to, requestedAt),
    requestedAt,
    requestedBy: row['requested_by'] == null ? null : Number(row['requested_by']),
  };
}

export async function createCommands(
  db: Queryable,
  input: { readonly sources: readonly SyncSource[]; readonly from: string; readonly to: string; readonly userId: number | null },
): Promise<number[]> {
  const now = await dbNow(db);
  const ids: number[] = [];
  for (const source of input.sources) {
    const { rows } = await db.query(
      'SELECT id, requested_at, delivered_at, completed_at, cancelled_at FROM sync_commands WHERE source = $1',
      [source],
    );
    const open = rows.filter((r) => ['pending', 'running'].includes(stateOf(r, now))).length;
    if (open >= MAX_OPEN_COMMANDS) throw new RangeError(`Sudah ada ${open} perintah kirim-ulang yang belum selesai untuk ${source}.`);
    const ins = await db.query(
      'INSERT INTO sync_commands (source, from_date, to_date, requested_by) VALUES ($1, $2, $3, $4) RETURNING id',
      [source, input.from, input.to, input.userId],
    );
    ids.push(Number(ins.rows[0]?.['id']));
  }
  return ids;
}

export async function cancelCommand(db: Queryable, id: number): Promise<boolean> {
  const { rows } = await db.query(
    'UPDATE sync_commands SET cancelled_at = now() WHERE id = $1 AND completed_at IS NULL AND cancelled_at IS NULL RETURNING id',
    [id],
  );
  return rows.length > 0;
}

export async function listCommands(db: Queryable, limit = 15): Promise<CommandView[]> {
  const now = await dbNow(db);
  const { rows } = await db.query('SELECT * FROM sync_commands ORDER BY id DESC LIMIT $1', [limit]);
  return Promise.all(rows.map((r) => view(db, r, now)));
}

/**
 * Dipanggil saat pengirim membaca kontrol: tandai perintah yang rentangnya sudah lengkap diterima (selesai), catat pengiriman
 * perintah yang belum, lalu kembalikan perintah yang masih harus dijalankan. Idempotensi dijaga oleh upsert snapshot per hari.
 */
export async function takeDeliverable(db: Queryable, source: SyncSource): Promise<{ id: number; from: string; to: string }[]> {
  const now = await dbNow(db);
  const { rows } = await db.query(
    'SELECT * FROM sync_commands WHERE source = $1 AND completed_at IS NULL AND cancelled_at IS NULL ORDER BY id',
    [source],
  );
  const out: { id: number; from: string; to: string }[] = [];
  for (const row of rows) {
    if (stateOf(row, now) === 'expired') continue;
    const id = Number(row['id']);
    const from = String(row['from_date']);
    const to = String(row['to_date']);
    const requestedAt = iso(row['requested_at']) ?? '';
    if ((await receivedSince(db, source, from, to, requestedAt)) >= daysBetween(from, to)) {
      await db.query('UPDATE sync_commands SET completed_at = now() WHERE id = $1', [id]);
      continue;
    }
    if (!row['delivered_at']) await db.query('UPDATE sync_commands SET delivered_at = now() WHERE id = $1', [id]);
    out.push({ id, from, to });
  }
  return out;
}

/** Hari dalam [from,to] yang belum pernah diterima dari sumber ini. */
export async function missingDays(db: Queryable, source: SyncSource, from: string, to: string): Promise<string[]> {
  const { rows } = await db.query('SELECT type FROM push_snapshots WHERE source = $1 AND type >= $2 AND type <= $3', [
    source,
    dayType(from),
    dayType(to),
  ]);
  const have = new Set(rows.map((r) => String(r['type'])));
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (!have.has(dayType(d))) out.push(d);
  return out;
}

export async function touchPoll(db: Queryable, source: SyncSource): Promise<void> {
  await db.query(
    'INSERT INTO push_status (source, last_polled) VALUES ($1, now()) ON CONFLICT (source) DO UPDATE SET last_polled = now()',
    [source],
  );
}
