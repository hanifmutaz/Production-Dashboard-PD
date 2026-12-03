// Menu Settings → Sinkronisasi (hanya admin dengan cakupan semua lokasi di dashboard pusat).
import { Router } from 'express';
import { hasAllLocations } from '@v3/shared';
import { z } from 'zod';
import { principalOf, requirePermission } from '../../http/auth.js';
import { AppError, forbidden, notFound, parseInput } from '../../http/errors.js';
import { isoDate } from '../../http/schemas.js';
import { withTransaction, type DbPool } from '../../db/pool.js';
import { recordAudit } from '../audit/auditService.js';
import {
  MAX_COMMAND_DAYS,
  SYNC_SOURCES,
  addDays,
  cancelCommand,
  createCommands,
  daysBetween,
  listCommands,
  missingDays,
  wibDate,
  type SyncControl,
  type SyncSource,
} from './control.js';

export interface SyncAdminConfig {
  readonly enabled: boolean;
  readonly keys: Readonly<Record<SyncSource, string>>;
  readonly staleAfterSec: number;
  readonly control: () => Promise<SyncControl>;
  readonly clock: () => number;
}

const commandBody = z.object({
  source: z.enum(['sgp', 'systech', 'all']),
  from: isoDate,
  to: isoDate,
});

export function syncControlRoutes(pool: DbPool, cfg: SyncAdminConfig): Router {
  const r = Router();
  const requireGlobal = (locations: readonly string[]): void => {
    if (!hasAllLocations(locations)) throw forbidden();
  };

  r.get('/', requirePermission('config.view'), async (req, res, next) => {
    try {
      requireGlobal(principalOf(req).locations);
      const control = await cfg.control();
      const today = wibDate(cfg.clock());
      const from = addDays(today, -(control.nightly.days - 1));
      const statusRows = await pool.query('SELECT * FROM push_status');
      const statusOf = new Map(statusRows.rows.map((s) => [String(s['source']), s]));
      const iso = (v: unknown): string | null =>
        v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
      const senders = await Promise.all(
        SYNC_SOURCES.map(async (source) => {
          const s = statusOf.get(source);
          const lastAccepted = iso(s?.['last_accepted']);
          return {
            source,
            keyConfigured: cfg.keys[source].length > 0,
            paused: control[source].paused,
            intervalSec: control[source].intervalSec,
            lastReceived: iso(s?.['last_received']),
            lastAccepted,
            lastRejected: iso(s?.['last_rejected']),
            rejectedCount: Number(s?.['rejected_count'] ?? 0),
            lastPolled: iso(s?.['last_polled']),
            stale: lastAccepted === null || cfg.clock() - new Date(lastAccepted).getTime() > cfg.staleAfterSec * 1000,
            window: { from, to: today, days: daysBetween(from, today), missing: await missingDays(pool, source, from, today) },
          };
        }),
      );
      res.json({
        data: { envEnabled: cfg.enabled, staleAfterSec: cfg.staleAfterSec, today, control, senders, commands: await listCommands(pool) },
        status: 'ok',
      });
    } catch (e) {
      next(e);
    }
  });

  r.post('/commands', requirePermission('config.edit'), async (req, res, next) => {
    try {
      requireGlobal(principalOf(req).locations);
      const b = parseInput(commandBody, req.body);
      const today = wibDate(cfg.clock());
      if (b.from > b.to) throw new AppError(400, 'INVALID_RANGE', 'Tanggal awal harus sebelum atau sama dengan tanggal akhir.');
      if (b.to > today) throw new AppError(400, 'INVALID_RANGE', 'Tanggal akhir tidak boleh melewati hari ini.');
      if (daysBetween(b.from, b.to) > MAX_COMMAND_DAYS)
        throw new AppError(400, 'INVALID_RANGE', `Rentang maksimal ${MAX_COMMAND_DAYS} hari per perintah.`);
      const sources: SyncSource[] = b.source === 'all' ? SYNC_SOURCES.filter((s) => cfg.keys[s].length > 0) : [b.source];
      if (!sources.length || sources.some((s) => cfg.keys[s].length === 0)) {
        throw new AppError(
          409,
          'SYNC_KEY_MISSING',
          'Kunci sync lokasi ini belum diisi di server Hirose (SYNC_KEY_SGP / SYNC_KEY_SYSTECH).',
        );
      }
      const ids = await withTransaction(pool, async (tx) => {
        let created: number[];
        try {
          created = await createCommands(tx, { sources, from: b.from, to: b.to, userId: req.principal?.id ?? null });
        } catch (e) {
          if (e instanceof RangeError) throw new AppError(409, 'TOO_MANY_COMMANDS', e.message);
          throw e;
        }
        await recordAudit(tx, req, {
          action: 'sync.command.create',
          target: sources.join(','),
          detail: { from: b.from, to: b.to, ids: created },
        });
        return created;
      });
      res.status(201).json({ data: { ids }, status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  r.delete('/commands/:id', requirePermission('config.edit'), async (req, res, next) => {
    try {
      requireGlobal(principalOf(req).locations);
      const id = parseInput(z.coerce.number().int().positive(), req.params['id']);
      await withTransaction(pool, async (tx) => {
        if (!(await cancelCommand(tx, id))) throw notFound('Perintah tidak ditemukan atau sudah selesai.');
        await recordAudit(tx, req, { action: 'sync.command.cancel', target: String(id) });
      });
      res.json({ data: { id }, status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  return r;
}
