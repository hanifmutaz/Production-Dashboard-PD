import type { LineDayMetrics } from '@v3/shared';

export interface LineRow {
  readonly line_code: string;
  /** Series: isian manual master, atau otomatis dari nama produk ConMas. */
  readonly series: string;
  readonly shift_scheme: number;
  readonly location: string;
}

export interface Planning {
  readonly lines: readonly {
    readonly line_code: string;
    readonly target: number;
    readonly work_days: number;
    /** Tanggal hari kerja line (YYYY-MM-DD); kosong/tidak ada = ikut kalender lokasi. */
    readonly work_dates?: readonly string[];
  }[];
}

export interface Report {
  readonly line: string;
  readonly tanggal: string;
  readonly shift: number | null;
  readonly shiftLabel: string | null;
  readonly actual: number | null;
  readonly plan: number | null;
  readonly categories: readonly (number | null)[];
  readonly availability_loss: number | null;
  readonly performance_loss: number | null;
  readonly quality_loss: number | null;
  /** [nama produk, CL No, MO No, qty slot, CT SWI (detik), CT Actual (detik)] */
  readonly items: readonly (readonly [string | null, string | null, string | null, number | null, number | null, number | null])[];
}

export interface StopEvent {
  readonly line: string;
  readonly date: string;
  readonly shift: string | null;
  readonly kategori: string | null;
  readonly masalah: string | null;
  readonly minute: number | null;
}

export interface CellTip {
  readonly anchor: HTMLElement;
  readonly title: string;
  readonly body: string;
  readonly foot: string;
}

/** Satu baris tabel Target vs Actual (satu line produksi). */
export interface MRow {
  readonly line: string;
  readonly site: string;
  readonly product: string;
  readonly scheme: number;
  readonly monthly: number | null;
  readonly days: number;
  readonly dailyTarget: number | null;
  readonly actual: number | null;
  readonly toDate: number | null;
  readonly gap: number | null;
  readonly daily: ReadonlyMap<number, LineDayMetrics>;
}

/**
 * Satu alasan yang diminta/ada untuk satu sel (line × tanggal).
 * shift 0 = seluruh hari tidak jalan; 1..3 = hanya shift itu yang tidak jalan (shift lain jalan).
 */
export interface ReasonSlot {
  readonly shift: number;
  /** Masih perlu alasan (kondisi tidak jalan masih berlaku). */
  readonly needed: boolean;
  /** Perlu alasan, hari sudah lewat, dan belum diisi. */
  readonly pending: boolean;
  readonly note: import('../../components/NoOutputReasonBox').LineNote | undefined;
}

export type InvestigationTab = 'loss' | 'output';
export type LossMetric = 'minutes' | 'count';

export interface MonitoringState {
  location: string;
  status: string;
  sort: string;
  order: number;
  line: string;
  day: number;
  start: number;
  tab: InvestigationTab;
  shift: number;
  meeting: boolean;
  lossCategory: string;
  lossMetric: LossMetric;
  hideIdle: boolean;
}

export type MonitoringPatch = (p: Partial<MonitoringState>) => void;

/** Periode bulan berjalan yang dipantau (turunan dari `me.today`). */
export interface MonitoringPeriod {
  readonly today: string;
  /** `YYYY-MM` */
  readonly month: string;
  readonly monthEnd: string;
  /** Tanggal batas data (hari ini), 1-based. */
  readonly cutoffDay: number;
  readonly nDays: number;
  /** Nama bulan penuh, mis. "Desember". */
  readonly monthName: string;
  /** Tiga huruf pertama nama bulan. */
  readonly mon: string;
}
