// Keterangan manual "kenapa line tidak jalan": line punya target hari itu tetapi tidak ada output sama sekali.
// Aturan wajib-isi dipakai bersama oleh web (penanda sel) dan API (validasi) agar tidak menyimpang.

export const NO_OUTPUT_REASONS = [
  { code: 'no_order', label: 'Tidak ada order / planning' },
  { code: 'maintenance', label: 'Maintenance / mesin rusak' },
  { code: 'changeover', label: 'Ganti model / setup' },
  { code: 'material', label: 'Material belum datang' },
  { code: 'manpower', label: 'Kekurangan manpower' },
  { code: 'management_stop', label: 'Line sengaja distop (keputusan manajemen)' },
  { code: 'other', label: 'Lainnya' },
] as const;

export type NoOutputReasonCode = (typeof NO_OUTPUT_REASONS)[number]['code'];

export const NO_OUTPUT_REASON_CODES = NO_OUTPUT_REASONS.map((r) => r.code) as [NoOutputReasonCode, ...NoOutputReasonCode[]];
export const NO_OUTPUT_NOTE_MAX = 130;

export function noOutputReasonLabel(code: string): string {
  return NO_OUTPUT_REASONS.find((r) => r.code === code)?.label ?? code;
}

/** Pesan galat bila kombinasi alasan + catatan tidak valid; null bila valid. 'Lainnya' wajib dengan catatan. */
export function noOutputReasonError(code: string, note: string): string | null {
  if (!NO_OUTPUT_REASONS.some((r) => r.code === code)) return 'Alasan tidak dikenal.';
  if (code === 'other' && note.trim() === '') return 'Pilihan "Lainnya" wajib disertai catatan.';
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
