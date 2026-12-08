import { useCallback, useEffect, useState } from 'react';
import type { InvestigationTab, MonitoringPatch, MonitoringState } from '../types';

interface Options {
  /** Lokasi dari route (`all` atau salah satu lokasi). */
  readonly site: string;
  readonly cutoffDay: number;
  readonly nDays: number;
  readonly defaultTab: InvestigationTab;
  /** Dipakai agar Escape tidak keluar dari Mode Meeting saat dialog kalender sedang terbuka. */
  readonly isCalendarOpen: () => boolean;
}

/** State tampilan Monitoring (lokasi, filter, urutan, line/tanggal terpilih, tab) dan efek Mode Meeting. */
export function useMonitoringFilters({ site, cutoffDay, nDays, defaultTab, isCalendarOpen }: Options) {
  const [state, setState] = useState<MonitoringState>({
    location: site,
    status: '',
    sort: 'source',
    order: 1,
    line: '',
    day: cutoffDay,
    start: Math.max(1, Math.min(nDays - 6, cutoffDay - 3)),
    tab: defaultTab,
    shift: 0,
    meeting: false,
    lossCategory: '',
    lossMetric: 'minutes',
    hideIdle: false,
  });
  useEffect(() => setState((s) => ({ ...s, location: site, line: '', shift: 0, lossCategory: '' })), [site]);
  const set: MonitoringPatch = useCallback((p) => setState((s) => ({ ...s, ...p })), []);

  useEffect(() => {
    document.body.classList.toggle('monitoring-meeting', state.meeting);
    return () => document.body.classList.remove('monitoring-meeting');
  }, [state.meeting]);
  useEffect(() => {
    if (!state.meeting) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !isCalendarOpen()) set({ meeting: false });
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [state.meeting, set, isCalendarOpen]);

  return { state, set };
}
