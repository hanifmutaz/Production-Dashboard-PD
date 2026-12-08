import type { RejectItem } from '@v3/shared';
import { pad } from '../../../lib/dates';
import { useApi } from '../../../lib/useApi';
import type { Report, StopEvent } from '../types';

/** Data detail satu line pada satu tanggal (laporan shift, stoptime, reject). Tanpa line terpilih → tidak memuat apa pun. */
export function useLineInvestigation(line: string, month: string, day: number) {
  const date = `${month}-${pad(day)}`;
  const query = line ? `start=${date}&end=${date}&line=${encodeURIComponent(line)}` : null;
  const reports = useApi<Report[]>(query ? `/api/v3/reporting/reports?${query}` : null);
  const events = useApi<{ events: StopEvent[] }>(query ? `/api/v3/reporting/stoptime?${query}` : null);
  const rejects = useApi<RejectItem[]>(query ? `/api/v3/reporting/reject?${query}` : null);
  return {
    reports: reports.data ?? [],
    events: events.data?.events ?? [],
    rejects: rejects.data ?? [],
    loading: reports.loading,
  };
}

export type LineInvestigationData = ReturnType<typeof useLineInvestigation>;
