// Ringkasan Cycle Time (CT) dari slot produk laporan ConMas. Dipakai bersama oleh UI (Monitoring) dan export,
// supaya angka di layar dan di file unduhan selalu sama.
//
// CT SWI    = cycle time standar (Standard Work Instruction), detik per pcs.
// CT Actual = cycle time hasil pengukuran, detik per pcs.
// Satu laporan shift bisa memuat beberapa slot produk. Rata-rata antar slot DIBOBOTI qty slot:
// Σ(qty × CT) / Σqty = waktu rata-rata per pcs. Shift 1 dan Shift 2 TIDAK pernah digabung di sini;
// pemanggil mengelompokkan per shift lebih dulu.

export interface CycleTimeSlot {
  readonly name: string | null;
  readonly qty: number | null;
  readonly swi: number | null;
  readonly actual: number | null;
}

export interface CycleTimeSummary {
  /** CT SWI rata-rata berbobot (detik). null bila tidak ada slot dengan CT SWI. */
  readonly swi: number | null;
  /** CT Actual rata-rata berbobot (detik). null bila tidak ada slot dengan CT Actual. */
  readonly actual: number | null;
  /** (Actual − SWI) / SWI × 100, 1 desimal. Positif = lebih lambat dari standar. null bila salah satu kosong. */
  readonly gapPct: number | null;
  /** true bila Gap CT > 0 (lebih lambat dari standar), konsisten dengan angka yang tampil. */
  readonly slow: boolean;
  /** Slot yang punya minimal satu nilai CT, untuk rincian per produk. */
  readonly slots: readonly CycleTimeSlot[];
}

const round2 = (v: number): number => Math.round(v * 100) / 100;
const round1 = (v: number): number => Math.round(v * 10) / 10;
const usable = (v: number | null): v is number => v !== null && Number.isFinite(v) && v > 0;

function weighted(slots: readonly CycleTimeSlot[], pick: (s: CycleTimeSlot) => number | null): number | null {
  const withValue = slots.filter((s) => usable(pick(s)));
  if (withValue.length === 0) return null;
  const totalQty = withValue.reduce((a, s) => a + (s.qty !== null && s.qty > 0 ? s.qty : 0), 0);
  // Tanpa qty sama sekali: rata-rata biasa (tiap slot bobot sama) daripada membuang datanya.
  const weight = (s: CycleTimeSlot): number => (totalQty > 0 ? (s.qty !== null && s.qty > 0 ? s.qty : 0) : 1);
  const sumWeight = withValue.reduce((a, s) => a + weight(s), 0);
  if (sumWeight === 0) return null;
  return round2(withValue.reduce((a, s) => a + weight(s) * (pick(s) ?? 0), 0) / sumWeight);
}

export function summarizeCycleTime(input: readonly CycleTimeSlot[]): CycleTimeSummary {
  const slots = input.filter((s) => usable(s.swi) || usable(s.actual));
  const swi = weighted(slots, (s) => s.swi);
  const actual = weighted(slots, (s) => s.actual);
  const gapPct = swi !== null && actual !== null ? round1(((actual - swi) / swi) * 100) : null;
  return { swi, actual, gapPct, slow: gapPct !== null && gapPct > 0, slots };
}
