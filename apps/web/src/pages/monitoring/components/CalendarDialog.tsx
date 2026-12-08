import type { RefObject } from 'react';
import { Icon } from '../../../lib/icons';
import { siteName } from '../../../lib/sites';
import type { MonitoringPeriod } from '../types';

interface Props {
  readonly dialogRef: RefObject<HTMLDialogElement | null>;
  readonly period: Pick<MonitoringPeriod, 'month' | 'nDays' | 'monthName'>;
  readonly multi: boolean;
  readonly visible: readonly string[];
  readonly site: string;
  readonly onSiteChange: (site: string) => void;
  readonly isWork: (day: number, site: string) => boolean;
}

/** Kalender kerja bulan berjalan per lokasi (hari masuk/libur). */
export function CalendarDialog({ dialogRef, period, multi, visible, site, onSiteChange, isWork }: Props) {
  const { month, nDays, monthName } = period;
  return (
    <dialog className="dialog" id="calendar" aria-labelledby="calendar-title" ref={dialogRef}>
      <div className="dialog-head">
        <h2 id="calendar-title">
          Kalender Kerja · {monthName} {month.slice(0, 4)}
        </h2>
        <form method="dialog">
          <button className="btn icon-btn" aria-label="Tutup kalender">
            <Icon name="close" size={16} />
          </button>
        </form>
      </div>
      <div className="dialog-inner">
        {multi && (
          <label className="calendar-site">
            Lokasi{' '}
            <select id="calendar-location" value={site} onChange={(e) => onSiteChange(e.target.value)}>
              {visible.map((s) => (
                <option key={s} value={s}>
                  {siteName(s)}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="calendar" id="calendar-body">
          <table>
            <thead>
              <tr>
                <th>Tanggal</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: nDays }, (_, i) => i + 1).map((d) => (
                <tr key={d}>
                  <th scope="row">
                    {d} {monthName}
                  </th>
                  <td className={isWork(d, site) ? 'on' : 'off'}>{isWork(d, site) ? 'Masuk' : 'Libur'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="notice">Kalender kerja lokasi dari Settings → Shift &amp; Kalender (Executive → Kalender Kerja).</p>
      </div>
    </dialog>
  );
}
