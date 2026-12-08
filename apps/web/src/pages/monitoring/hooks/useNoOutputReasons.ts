import { useRef, useState, type SyntheticEvent } from 'react';
import { needsNoOutputReason, noOutputReasonLabel } from '@v3/shared';
import { useAuth } from '../../../lib/auth';
import type { MRow } from '../types';
import { useCellTooltip } from './useCellTooltip';
import type { MonitoringModel } from './useMonitoringData';

type Model = Pick<MonitoringModel, 'data' | 'period' | 'reasons' | 'noteOf' | 'pendingOf' | 'dayInfo'>;

/**
 * Interaksi "Kenapa tidak jalan?" per sel: izin edit/hapus (hanya lokasi dalam scope akun), tooltip sel,
 * dan dialog popup yang menampung form alasan.
 */
export function useNoOutputReasons(model: Model) {
  const { me, can } = useAuth();
  const { tip, setTip, tipRef } = useCellTooltip();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<{ line: string; day: number } | null>(null);

  const inScope = (r: MRow): boolean => me?.locations.includes(r.site) ?? false;
  const canEditRow = (r: MRow): boolean => can('linenote.edit') && inScope(r);
  const canDeleteRow = (r: MRow): boolean => can('linenote.delete') && inScope(r);

  // Popup terbuka bila sel punya alasan (lihat/ubah) atau akun boleh mengisi dan hari itu memang perlu alasan.
  const opensReason = (r: MRow, d: number): boolean =>
    model.noteOf(r, d) !== undefined || (canEditRow(r) && needsNoOutputReason(model.dayInfo(r, d)));
  const openReason = (r: MRow, d: number): void => {
    setTip(null);
    setTarget({ line: r.line, day: d });
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
  };
  const closeReason = (): void => dialogRef.current?.close();

  const showTip = (e: SyntheticEvent<HTMLElement>, r: MRow, d: number): void => {
    const n = model.noteOf(r, d);
    const pending = model.pendingOf(r, d);
    if (!n && !pending) return;
    setTip({
      anchor: e.currentTarget,
      title: n ? noOutputReasonLabel(n.reason, model.reasons) : 'Alasan belum diisi',
      body: n?.note ?? '',
      foot: n
        ? `${n.updated_by ? `Diisi oleh ${n.updated_by} · ` : ''}${canEditRow(r) ? 'klik untuk ubah' : 'klik untuk lihat'}`
        : canEditRow(r)
          ? 'Klik untuk mengisi alasan'
          : 'Belum ada alasan untuk hari ini',
    });
  };
  const hideTip = (): void => setTip(null);

  const row = target ? (model.data.find((r) => r.line === target.line) ?? null) : null;
  const dialog = {
    ref: dialogRef,
    row,
    info: row && target ? model.dayInfo(row, target.day) : null,
    note: row && target ? model.noteOf(row, target.day) : undefined,
    label: target ? `${target.day} ${model.period.monthName}` : '',
    canEdit: row ? canEditRow(row) : false,
    canDelete: row ? canDeleteRow(row) : false,
    close: closeReason,
    onClosed: () => setTarget(null),
  };

  return { tip, tipRef, showTip, hideTip, canEditRow, opensReason, openReason, dialog };
}
