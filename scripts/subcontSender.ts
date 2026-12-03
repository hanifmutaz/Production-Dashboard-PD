// Sender V3 berdampingan dengan layanan lama. Satu snapshot konsisten per tanggal produksi.
import { z } from 'zod';
import { createConmasPool, createConmasReader } from '../apps/api/src/db/conmas.js';
import { loadReportColumns } from '../apps/api/src/columns/reportColumns.js';
import { ColumnSql, loadAvailableColumns } from '../apps/api/src/modules/reporting/columns.js';
import { readProductionDay } from '../apps/api/src/modules/sync/readDay.js';
import {
  backfillRange,
  defaultSenderControl,
  nightlyDue,
  parseControl,
  rangeDates,
  type SenderControl,
} from '../apps/api/src/modules/sync/senderPlan.js';
import { readFile, writeFile, rename } from 'node:fs/promises';
const cfg = z
  .object({
    SOURCE_NAME: z.enum(['sgp', 'systech']),
    CONMAS_DATABASE_URL: z.string().min(1),
    PUSH_MASTER_URL: z.url(),
    PUSH_SYNC_KEY: z.string().min(1),
    PUSH_INTERVAL_MS: z.coerce.number().int().min(10000).default(60000),
  })
  .parse(process.env);
const url = new URL(cfg.PUSH_MASTER_URL);
if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
  throw Error('Gunakan HTTPS tunnel atau HTTP localhost untuk trial');
const view = cfg.SOURCE_NAME === 'sgp' ? 'view_report_1127' : 'view_report_1677';
const controlUrl = new URL(url);
controlUrl.pathname = controlUrl.pathname.replace(/\/+$/, '') + '/control';
controlUrl.search = '';
controlUrl.searchParams.set('source', cfg.SOURCE_NAME);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pool = createConmasPool(cfg.CONMAS_DATABASE_URL);
const today = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const add = (date: string, n: number) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
async function main() {
  const rc = { ...loadReportColumns('config/reportColumns.subcont.cjs'), VIEW: view };
  const cols = new ColumnSql(rc, await loadAvailableColumns(createConmasReader(pool), view), '2026-11-27');
  for (const k of ['tanggal', 'line', 'production_mode', 'output_actual', 'output_plan', 'shift'] as const) cols.mustRef(rc.COLS[k]);
  async function send(date: string) {
    const client = await pool.connect();
    const timestamp = new Date().toISOString();
    let data;
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const reader = createConmasReader(client);
      data = await readProductionDay(reader, cols, date);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { 'content-type': 'application/json', 'x-sync-key': cfg.PUSH_SYNC_KEY },
      body: JSON.stringify({ source: cfg.SOURCE_NAME, type: 'production-day-' + date, timestamp, data }),
    });
    if (!res.ok || ((await res.json()) as { ok?: boolean }).ok !== true) throw Error('Push ditolak: HTTP ' + res.status);
    console.log(
      date,
      data.details.length,
      'report, actual',
      data.totals.reduce((a, r) => a + r.actual, 0),
    );
  }
  async function sendRange(from: string, end: string) {
    for (const d of rangeDates(from, end)) {
      await send(d);
      await sleep(2200);
    }
  }
  // Pengaturan & perintah dari menu Settings Hirose (Sinkronisasi). Gagal baca = pakai pengaturan terakhir; penerima lama tanpa /control tetap jalan.
  let ctlError = '';
  async function fetchControl(prev: SenderControl): Promise<SenderControl> {
    try {
      const res = await fetch(controlUrl, {
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { 'x-sync-key': cfg.PUSH_SYNC_KEY },
      });
      const json: unknown = await res.json().catch(() => null);
      if (!res.ok) throw Error('HTTP ' + res.status);
      ctlError = '';
      return parseControl(json, prev, today());
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'error';
      if (msg !== ctlError) console.error('Kontrol sync tidak terbaca, memakai pengaturan terakhir:', msg);
      ctlError = msg;
      return { ...prev, commands: [] };
    }
  }

  const args = process.argv.slice(2);
  if (args[0] === '--backfill-days') {
    const n = Number(args[1]);
    if (args.length !== 2 || !Number.isInteger(n) || n < 1 || n > 92) throw Error('Pemakaian: --backfill-days N (1-92)');
    const range = backfillRange(today(), n);
    await sendRange(range.from, range.to);
    return;
  }
  if (args.length) {
    if (args.length !== 2) throw Error('Isi tanggal awal dan akhir YYYY-MM-DD, atau --backfill-days N');
    const [from, end] = z.tuple([z.iso.date(), z.iso.date()]).parse(args);
    if (from > end || end > today()) throw Error('Rentang tanggal tidak valid');
    await sendRange(from, end);
    return;
  }
  const file = '.subcont-' + cfg.SOURCE_NAME + '.cursor';
  const nightlyFile = '.subcont-' + cfg.SOURCE_NAME + '.nightly';
  let cursor = add(today(), -1);
  try {
    cursor = z.iso.date().parse((await readFile(file, 'utf8')).trim());
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    await writeFile(file, cursor, { flag: 'wx' });
  }
  const readDate = async (f: string): Promise<string | null> => {
    try {
      return z.iso.date().parse((await readFile(f, 'utf8')).trim());
    } catch {
      return null;
    }
  };
  let nightlyDone = await readDate(nightlyFile);
  let control = defaultSenderControl(cfg.PUSH_INTERVAL_MS);
  const executed = new Set<number>();
  for (;;) {
    try {
      control = await fetchControl(control);
      if (control.paused) {
        console.log('Sync dijeda dari menu Settings Hirose.');
      } else {
        const day = today();
        await send(day);
        await send(add(day, -1));
        for (let i = 0; i < 5 && cursor < add(day, -1); i++) {
          await send(cursor);
          cursor = add(cursor, 1);
          await writeFile(file + '.tmp', cursor);
          await rename(file + '.tmp', file);
          await sleep(2200);
        }
        // Kirim ulang rentang atas permintaan admin (sekali per proses; penerima menandai selesai bila semua hari sudah masuk).
        for (const c of control.commands) {
          if (executed.has(c.id)) continue;
          console.log('Perintah kirim-ulang #' + c.id, c.from, 's/d', c.to);
          await sendRange(c.from, c.to);
          executed.add(c.id);
        }
        // Kirim ulang N hari terakhir sekali per hari WIB (menangkap koreksi data lama).
        if (nightlyDue(Date.now(), control.nightly, nightlyDone)) {
          const range = backfillRange(today(), control.nightly.days);
          console.log('Kirim ulang malam', range.from, 's/d', range.to);
          await sendRange(range.from, range.to);
          nightlyDone = today();
          await writeFile(nightlyFile + '.tmp', nightlyDone);
          await rename(nightlyFile + '.tmp', nightlyFile);
        }
      }
    } catch (e) {
      console.error('Gagal sinkron, akan dicoba ulang:', e instanceof Error ? e.message : 'error');
    }
    await sleep(control.intervalMs);
  }
}
main()
  .finally(() => pool.end())
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
