// Harness integrasi: pg-mem (Postgres in-memory) untuk DB dashboard & fixture ConMas.
// Catatan jujur: pg-mem ≠ Postgres asli. Lulus di sini belum membuktikan perilaku di Postgres produksi.
import path from 'node:path';
import type { IMemoryDb } from 'pg-mem';
import pino from 'pino';
import { DEFAULT_SHIFT_CONFIG } from '@v3/shared';
import { createApp } from '../app.js';
import { loadReportColumns, type ReportColumns } from '../columns/reportColumns.js';
import { createConmasReader } from '../db/conmas.js';
import type { DbPool } from '../db/pool.js';
import { AuthService } from '../modules/auth/authService.js';
import { buildRow, fixtureColumns, fixtureDdl, insertSql, type ReportSpec } from '../devtools/devFixture.js';
import { inlineParams, newConmasMemDb, newDashboardMemDb, REPO_ROOT as root } from '../devtools/memDb.js';

export { migrationStatements } from '../devtools/memDb.js';

export interface Harness {
  readonly app: ReturnType<typeof createApp>;
  readonly dashboardDb: IMemoryDb;
  readonly conmasDb: IMemoryDb;
  readonly dashboard: DbPool;
  readonly rc: ReportColumns;
  readonly conmasQueries: string[];
  addReports(specs: readonly ReportSpec[]): void;
  createUser(username: string, role: string, password?: string, locations?: string[]): Promise<number>;
}

export const DEFAULT_NOW = Date.UTC(2026, 10, 24, 3, 0); // 2026-11-24 10:00 WIB (Selasa)

export async function createHarness(
  opts: {
    now?: number;
    subcontEnabled?: boolean;
    dropColumns?: string[];
    localSite?: 'sgp' | 'systech';
    syncKeys?: { sgp: string; systech: string };
  } = {},
): Promise<Harness> {
  const dashboardDb = newDashboardMemDb();
  dashboardDb.public.none(
    `INSERT INTO lines (line_code, shift_scheme, location) VALUES ('L01', 2, 'internal'), ('L02', 2, 'internal'), ('L03', 3, 'internal'), ('S01', 2, 'sgp')`,
  );

  const rc0 = loadReportColumns(path.join(root, 'config/reportColumns.example.js'));
  const rc: ReportColumns = { ...rc0, VIEW: 'view_report_dev' };
  const conmasDb = newConmasMemDb();
  const dropped = new Set(opts.dropColumns ?? []);
  const ddl = fixtureDdl(rc, 'fixture_report_dev');
  conmasDb.public.none(
    dropped.size === 0
      ? ddl
      : `CREATE TABLE fixture_report_dev (${fixtureColumns(rc)
          .filter((c) => !dropped.has(c.name))
          .map((c) => `"${c.name}" ${c.type}`)
          .join(', ')})`,
  );
  conmasDb.public.none(`CREATE VIEW view_report_dev AS SELECT * FROM fixture_report_dev`);

  const { Pool: DashPool } = dashboardDb.adapters.createPg();
  const dashboard = new DashPool() as unknown as DbPool;
  const { Pool: ConPool } = conmasDb.adapters.createPg();
  const conPool = new ConPool() as unknown as DbPool;
  const conmasQueries: string[] = [];
  const baseReader = createConmasReader(conPool);
  const conmas = {
    select: (sql: string, params?: readonly unknown[]) => {
      conmasQueries.push(sql);
      return baseReader.select(sql, params);
    },
  } as typeof baseReader;

  const available = new Set(
    fixtureColumns(rc)
      .map((c) => c.name)
      .filter((c) => !dropped.has(c)),
  );
  const now = opts.now ?? DEFAULT_NOW;
  const app = createApp({
    productionModeFrom: '2026-11-25',
    dashboard,
    conmas,
    reportColumns: rc,
    availableColumns: available,
    shift: DEFAULT_SHIFT_CONFIG,
    subcontEnabled: opts.subcontEnabled ?? false,
    ...(opts.localSite ? { localSite: opts.localSite } : {}),
    syncKeys: opts.syncKeys ?? { sgp: 'sgp-key-123456', systech: 'systech-key-123456' },
    syncStaleAfterSec: 300,
    auth: { sessionTtlHours: 12, maxAttempts: 3, lockMinutes: 15 },
    cookieSecure: false,
    pairingTtlMin: 10,
    executiveCacheSec: 0,
    trustProxy: 0,
    logger: pino({ level: process.env['TEST_LOG'] === '1' ? 'error' : 'silent' }),
    clock: () => now,
  });

  return {
    app,
    dashboardDb,
    conmasDb,
    dashboard,
    rc,
    conmasQueries,
    addReports(specs) {
      for (const spec of specs) {
        const row = Object.fromEntries(Object.entries(buildRow(rc, spec)).filter(([k]) => !dropped.has(k)));
        const { sql, params } = insertSql('fixture_report_dev', row);
        const literal = inlineParams(sql, params);
        conmasDb.public.none(literal);
      }
    },
    async createUser(username, role, password = 'password-rahasia-1', locations = ['internal', 'sgp', 'systech']) {
      const hash = await AuthService.hashPassword(password);
      const r = dashboardDb.public.one(
        `INSERT INTO users (username, email, display_name, password_hash, role_id) SELECT '${username}', '${username}@example.test', '${username}', '${hash}', id FROM roles WHERE code = '${role}' RETURNING id`,
      );
      const id = Number(r['id']);
      for (const l of locations) dashboardDb.public.none(`INSERT INTO user_site_scope (user_id, location) VALUES (${id}, '${l}')`);
      return id;
    },
  };
}
