import { AchievementCaption, achievementBand, achievementLabel } from '../../../lib/achievement';
import type { KpiRules } from '../../../lib/kpi';
import type { Summary } from '../../../lib/siteSummary';
import type { MonitoringPeriod } from '../types';
import { fmt, grade, pct, ratio, signed } from '../utils/calculations';

interface Props {
  readonly total: Summary;
  /** Σ target bulanan seluruh line; null = belum ada target. */
  readonly monthlyTarget: number | null;
  readonly period: Pick<MonitoringPeriod, 'month' | 'cutoffDay' | 'mon' | 'monthName'>;
  readonly kpi: KpiRules;
  readonly multi: boolean;
}

type Card = readonly [name: string, label: string, value: string, unit: string, color: string, hint: string];

/** Lima kartu KPI ringkasan produksi (Target Bulanan, Actual, Target s/d, Gap, Achievement). */
export function MonitoringKpis({ total, monthlyTarget, period, kpi, multi }: Props) {
  const { cutoffDay, mon, monthName } = period;
  const totalBand = achievementBand(ratio(total.actual, total.plan), kpi);
  const progress = total.plan && total.actual !== null ? Math.max(0, Math.min(100, (total.actual / total.plan) * 100)) : null;
  const cards: Card[] = [
    ['target', 'Target Bulanan', fmt(monthlyTarget), 'pcs', '', `Target untuk seluruh bulan ${monthName}`],
    ['box', 'Actual', fmt(total.actual), 'pcs', '', 'Total output seluruh line s/d tanggal batas data'],
    [
      'calendar',
      `Target s/d ${cutoffDay} ${mon}`,
      fmt(total.plan),
      'pcs',
      '',
      'Target berjalan: hari ini naik bertahap sesuai jam shift lokasi',
    ],
    ['gap', 'Gap', signed(total.gap), 'pcs', grade(total.gap), 'Actual dikurangi target berjalan'],
    ['trophy', 'Achievement', pct(total.actual, total.plan), '', totalBand, 'Actual dibagi target berjalan'],
  ];
  return (
    <section className="scope-summary" aria-labelledby="summary-heading">
      <h2 className="summary-heading" id="summary-heading">
        {multi ? 'Ringkasan Semua Lokasi' : 'Ringkasan Produksi'}
      </h2>
      <div className="kpis" id="kpis">
        {cards.map(([name, label, value, unit, color, hint]) => (
          <article className="kpi" data-metric={name} data-tip={hint} key={name}>
            <div className="kpi-label">{label}</div>
            <div className="metric-inline">
              <strong className={`kpi-value ${color}`}>{value}</strong>
              {unit && value !== '—' ? (
                <>
                  {' '}
                  <small className="kpi-unit">{unit}</small>
                </>
              ) : null}
              {name === 'trophy' && progress !== null ? (
                <>
                  {' '}
                  <AchievementCaption band={totalBand as 'ach-red'} label={achievementLabel(ratio(total.actual, total.plan), kpi)} />
                </>
              ) : null}
            </div>
            {name === 'trophy' && progress !== null ? (
              <progress
                className={`kpi-meter ${color}`}
                value={progress}
                max={100}
                aria-label="Pencapaian terhadap target berjalan"
              ></progress>
            ) : null}
          </article>
        ))}
      </div>
    </section>
  );
}
