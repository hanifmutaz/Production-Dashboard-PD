// Logika murni pengirim subcont (scripts/subcontSender.ts): tanpa I/O agar bisa diuji. Semua tanggal = tanggal produksi WIB.
import { z } from 'zod';
import { MAX_COMMAND_DAYS, addDays, wibDate } from './control.js';

export interface SenderCommand {
  readonly id: number;
  readonly from: string;
  readonly to: string;
}

export interface SenderControl {
  readonly paused: boolean;
  readonly intervalMs: number;
  readonly nightly: { readonly enabled: boolean; readonly days: number; readonly hour: number };
  readonly commands: readonly SenderCommand[];
}

/** Dipakai sebelum kontrol pertama terbaca atau bila penerima belum mendukung /control (penerima lama). */
export function defaultSenderControl(intervalMs: number): SenderControl {
  return { paused: false, intervalMs, nightly: { enabled: false, days: 31, hour: 2 }, commands: [] };
}

export const wibHour = (nowMs: number): number => new Date(nowMs + 7 * 3600000).getUTCHours();

/** N hari terakhir termasuk hari ini: days=31 → 30 hari lalu s/d hari ini. */
export function backfillRange(today: string, days: number): { from: string; to: string } {
  const n = Math.min(Math.max(Math.trunc(days), 1), 92);
  return { from: addDays(today, -(n - 1)), to: today };
}

export function rangeDates(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Kirim-ulang malam jatuh tempo sekali per hari WIB, setelah jam yang diatur. Restart tidak menggandakan; malam terlewat dikejar. */
export function nightlyDue(nowMs: number, nightly: SenderControl['nightly'], lastDone: string | null): boolean {
  return nightly.enabled && wibHour(nowMs) >= nightly.hour && lastDone !== wibDate(nowMs);
}

const dateStr = z.iso.date();
const controlResponse = z.object({
  ok: z.literal(true),
  control: z.object({
    paused: z.boolean(),
    intervalSec: z.number().int().min(10).max(3600),
    nightly: z.object({ enabled: z.boolean(), days: z.number().int().min(1).max(MAX_COMMAND_DAYS), hour: z.number().int().min(0).max(23) }),
    commands: z.array(z.object({ id: z.number().int().positive(), from: dateStr, to: dateStr })).max(20),
  }),
});

/** Perintah dari server tetap divalidasi di pengirim (rentang wajar, tidak melewati hari ini). Respons rusak → pakai fallback tanpa perintah. */
export function parseControl(json: unknown, fallback: SenderControl, today: string): SenderControl {
  const parsed = controlResponse.safeParse(json);
  if (!parsed.success) return { ...fallback, commands: [] };
  const c = parsed.data.control;
  return {
    paused: c.paused,
    intervalMs: c.intervalSec * 1000,
    nightly: c.nightly,
    commands: c.commands.filter((x) => x.from <= x.to && x.to <= today && rangeDates(x.from, x.to).length <= MAX_COMMAND_DAYS),
  };
}
