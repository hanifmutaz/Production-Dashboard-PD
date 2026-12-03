import type { ShiftConfig, ShiftScheme } from './config.js';
import { shiftWindowFromLabel } from './shift.js';

/**
 * Progres jam kerja satu tanggal produksi (0..1): jam kerja yang sudah lewat ÷ total jam kerja hari itu.
 * Jam kerja = gabungan jendela shift lokasi (celah antar shift tidak dihitung; shift malam yang lewat
 * tengah malam ikut tanggal produksinya). Dipakai agar Plan hari berjalan naik bertahap, bukan langsung penuh.
 * `nowWIB` = WIB Date (field UTC = jam dinding WIB).
 */
export function workProgress(reportDate: string, nowWIB: Date, scheme: ShiftScheme, cfg: ShiftConfig): number {
  let total = 0;
  let elapsed = 0;
  for (let shiftNum = 1; shiftNum <= scheme; shiftNum += 1) {
    const w = shiftWindowFromLabel(reportDate, scheme, shiftNum, cfg);
    if (!w) continue;
    const start = w.startWIB.getTime();
    const end = w.endWIB.getTime();
    total += end - start;
    elapsed += Math.max(0, Math.min(nowWIB.getTime(), end) - start);
  }
  return total > 0 ? elapsed / total : 0;
}
