import { Icon } from '../../../lib/icons';
import type { MonitoringPatch, MonitoringState } from '../types';

interface Props {
  readonly status: MonitoringState['status'];
  readonly hideIdle: boolean;
  readonly set: MonitoringPatch;
  readonly onOpenCalendar: () => void;
}

/** Filter status, sembunyikan line tanpa plan, dan tombol Kalender di header tabel Target vs Actual. */
export function MonitoringFilters({ status, hideIdle, set, onOpenCalendar }: Props) {
  return (
    <div className="matrix-tools">
      <label htmlFor="status">Status</label>
      <select id="status" value={status} onChange={(e) => set({ status: e.target.value })}>
        <option value="">Semua status</option>
        <option value="ach-red">Di bawah target</option>
        <option value="ach-yellow">Mendekati target</option>
        <option value="ach-green">Tercapai</option>
        <option value="unplanned">Tanpa target</option>
        <option value="no-reason">Alasan belum diisi</option>
      </select>
      <label className="hide-idle" htmlFor="hide-idle">
        <input id="hide-idle" type="checkbox" checked={hideIdle} onChange={(e) => set({ hideIdle: e.target.checked })} />
        Sembunyikan line tanpa plan
      </label>
      <button type="button" className="btn" onClick={onOpenCalendar}>
        <span>
          <Icon name="calendar" size={16} />
        </span>{' '}
        Kalender
      </button>
    </div>
  );
}
