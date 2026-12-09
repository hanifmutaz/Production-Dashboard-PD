// Keterangan manual "kenapa line tidak jalan": line punya target hari itu tetapi tidak ada output sama sekali.
// Aturan wajib-isi dipakai bersama oleh web (penanda sel) dan API (validasi) agar tidak menyimpang.

/** Satu pilihan alasan. `code` = id baris di Settings → Downtime & Defect → Alasan line tidak jalan (tersimpan di catatan). */
export interface NoOutputReasonOption {
  readonly code: string;
  readonly label: string;
  /** true = catatan wajib diisi bila alasan ini dipilih (default: hanya "Lainnya"). */
  readonly requireNote: boolean;
  /** false = tidak muncul di pilihan baru; catatan lama tetap terbaca lewat labelnya. */
  readonly active: boolean;
}

/** Daftar bawaan; dipakai selama Settings belum pernah disimpan. Kode sengaja sama dengan catatan yang sudah ada. */
export const DEFAULT_NO_OUTPUT_REASONS: readonly NoOutputReasonOption[] = [
  { code: 'no_order', label: 'Tidak ada order / planning', requireNote: false, active: true },
  { code: 'maintenance', label: 'Maintenance / mesin rusak', requireNote: false, active: true },
  { code: 'changeover', label: 'Ganti model / setup', requireNote: false, active: true },
  { code: 'material', label: 'Material belum datang', requireNote: false, active: true },
  { code: 'manpower', label: 'Kekurangan manpower', requireNote: false, active: true },
  { code: 'management_stop', label: 'Line sengaja distop (keputusan manajemen)', requireNote: false, active: true },
  { code: 'other', label: 'Lainnya', requireNote: true, active: true },
];

export const NO_OUTPUT_REASONS = DEFAULT_NO_OUTPUT_REASONS;
export const NO_OUTPUT_NOTE_MAX = 130;

/**
 * Daftar alasan efektif dari `rows` di setting `config.noOutputReasons`.
 * Baris rusak dilewati; bila tidak ada baris yang valid (belum pernah disimpan) → daftar bawaan.
 */
export function resolveNoOutputReasons(rows: unknown): readonly NoOutputReasonOption[] {
  if (!Array.isArray(rows)) return DEFAULT_NO_OUTPUT_REASONS;
  const seen = new Set<string>();
  const out: NoOutputReasonOption[] = [];
  for (const r of rows as unknown[]) {
    if (typeof r !== 'object' || r === null) continue;
    const row = r as Record<string, unknown>;
    const code = typeof row['id'] === 'string' ? row['id'] : '';
    const label = typeof row['name'] === 'string' ? row['name'].trim() : '';
    if (!code || !label || seen.has(code)) continue;
    seen.add(code);
    out.push({ code, label, requireNote: row['requireNote'] === true, active: row['active'] !== false });
  }
  return out.length ? out : DEFAULT_NO_OUTPUT_REASONS;
}

/** Label dari kode. Alasan yang sudah dinonaktifkan tetap punya label; kode yang sudah dihapus dikembalikan apa adanya. */
export function noOutputReasonLabel(code: string, options: readonly NoOutputReasonOption[] = DEFAULT_NO_OUTPUT_REASONS): string {
  return options.find((r) => r.code === code)?.label ?? code;
}

/** Pesan galat bila kombinasi alasan + catatan tidak valid; null bila valid. Hanya alasan aktif yang boleh disimpan. */
export function noOutputReasonError(
  code: string,
  note: string,
  options: readonly NoOutputReasonOption[] = DEFAULT_NO_OUTPUT_REASONS,
): string | null {
  const opt = options.find((r) => r.code === code);
  if (!opt) return 'Alasan tidak dikenal.';
  if (!opt.active) return 'Alasan ini sudah dinonaktifkan. Pilih alasan lain.';
  if (opt.requireNote && note.trim() === '') return `Pilihan "${opt.label}" wajib disertai catatan.`;
  return null;
}

export interface NoOutputDay {
  /** Hari kerja (bukan libur menurut kalender lokasi). */
  readonly isWorkDay: boolean;
  /** Tanggal produksi YYYY-MM-DD dan tanggal hari ini (WIB). Tanggal masa depan tidak pernah minta alasan. */
  readonly day: string;
  readonly today: string;
  /** Target hari itu; null/0 = tidak ada target. */
  readonly target: number | null;
  /** Output hari itu; null = belum ada laporan. 0 dan null sama-sama berarti tidak ada output. */
  readonly output: number | null;
}

/** Perlu alasan: hari kerja yang sudah berjalan, ada target, dan tidak ada output sama sekali. Output kecil (>0) tidak perlu. */
export function needsNoOutputReason(d: NoOutputDay): boolean {
  return d.isWorkDay && d.day <= d.today && (d.target ?? 0) > 0 && (d.output === null || d.output === 0);
}

/** Ditandai "Belum diisi": perlu alasan, belum ada catatan, dan harinya sudah lewat (hari ini tidak alarm — shift mungkin belum jalan). */
export function noOutputReasonPending(d: NoOutputDay, hasNote: boolean): boolean {
  return !hasNote && d.day < d.today && needsNoOutputReason(d);
}

/** Label shift untuk alasan: 0 = seluruh hari. */
export const noOutputShiftLabel = (shift: number): string => (shift > 0 ? `Shift ${shift}` : 'Seluruh hari');

export interface PartialShiftDay extends NoOutputDay {
  /** Skema shift line (2 atau 3). */
  readonly scheme: number;
  /** Shift yang punya laporan hari itu; null = rincian per shift tidak diketahui. */
  readonly ran: readonly number[] | null;
}

/**
 * Shift yang tidak jalan pada hari yang sebagian shiftnya jalan (mis. line 2 shift, hanya Shift 1 yang membuat PCB).
 * Kosong bila: bukan hari kerja / belum lewat / tidak ada target / tidak ada output sama sekali (itu urusan alasan seluruh hari)
 * / rincian per shift tidak diketahui. Hari ini tidak dihitung: shift berikutnya mungkin belum mulai.
 */
export function idleShifts(d: PartialShiftDay): number[] {
  if (!d.isWorkDay || d.day >= d.today || (d.target ?? 0) <= 0 || !d.ran || !((d.output ?? 0) > 0)) return [];
  const scheme = d.scheme === 3 ? 3 : 2;
  return Array.from({ length: scheme }, (_, i) => i + 1).filter((s) => !d.ran?.includes(s));
}
