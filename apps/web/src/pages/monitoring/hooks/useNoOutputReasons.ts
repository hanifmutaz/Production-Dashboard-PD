import { useRef, useState, type SyntheticEvent } from 'react';
import { noOutputReasonLabel, noOutputShiftLabel } from '@v3/shared';
import { useAuth } from '../../../lib/auth';
import type { MRow } from '../types';
import { useCellTooltip } from './useCellTooltip';
import type { MonitoringModel } from './useMonitoringData';

type Model = Pick<MonitoringModel, 'data' | 'period' | 'reasons' | 'slotsOf' | 'dayInfo'>;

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
  const opensReason = (r: MRow, d: number): boolean => model.slotsOf(r, d).some((s) => s.note !== undefined || (canEditRow(r) && s.needed));
  const openReason = (r: MRow, d: number): void => {
    setTip(null);
    setTarget({ line: r.line, day: d });
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
  };
  const closeReason = (): void => dialogRef.current?.close();

  const showTip = (e: SyntheticEvent<HTMLElement>, r: MRow, d: number): void => {
    const slots = model.slotsOf(r, d);
    const pending = slots.some((s) => s.pending);
    if (!slots.some((s) => s.note) && !pending) return;
    const only = slots.length === 1 && slots[0]?.shift === 0 ? slots[0] : undefined;
    const n = only?.note;
    // Satu alasan seluruh hari: tampilan lama. Beberapa alasan (per shift): ringkasan satu baris per shift.
    const perShift = slots
      .map(
        (s) =>
          `${noOutputShiftLabel(s.shift)}: ${s.note ? `${noOutputReasonLabel(s.note.reason, model.reasons)}${s.note.note ? ` — ${s.note.note}` : ''}` : 'belum diisi'}`,
      )
      .join(' · ');
    setTip({
      anchor: e.currentTarget,
      title: only
        ? n
          ? noOutputReasonLabel(n.reason, model.reasons)
          : 'Alasan belum diisi'
        : pending
          ? 'Alasan belum lengkap'
          : 'Alasan per shift',
      body: only ? (n?.note ?? '') : perShift,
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
    slots: row && target ? model.slotsOf(row, target.day) : [],
    label: target ? `${target.day} ${model.period.monthName}` : '',
    canEdit: row ? canEditRow(row) : false,
    canDelete: row ? canDeleteRow(row) : false,
    close: closeReason,
    onClosed: () => setTarget(null),
  };

  return { tip, tipRef, showTip, hideTip, canEditRow, opensReason, openReason, dialog };
}
