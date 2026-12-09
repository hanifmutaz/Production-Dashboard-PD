import { noOutputReasonLabel, noOutputShiftLabel } from '@v3/shared';
import type { MonitoringModel } from '../hooks/useMonitoringData';
import type { MRow } from '../types';

interface Props {
  readonly row: MRow;
  readonly day: number;
  readonly model: Pick<MonitoringModel, 'slotsOf' | 'reasons'>;
  readonly canEdit: boolean;
  readonly onOpen: () => void;
}

/** Ringkasan alasan di panel Investigasi; form lengkapnya ada di popup (NoOutputDialog). */
export function ReasonStrip({ row, day, model, canEdit, onOpen }: Props) {
  const slots = model.slotsOf(row, day);
  if (!slots.length) return null;
  const hasNote = slots.some((s) => s.note);
  const perShift = slots.length > 1 || (slots[0]?.shift ?? 0) > 0;
  return (
    <section
      className="subpanel reason-strip"
      id="reason-strip"
      aria-label="Kenapa tidak jalan?"
      data-pending={slots.some((s) => s.pending) ? '' : undefined}
    >
      <div>
        <h3>Kenapa tidak jalan?</h3>
        {slots.map((s) => (
          <p key={s.shift}>
            {perShift ? <b>{noOutputShiftLabel(s.shift)}: </b> : null}
            {s.note ? (
              <>
                <b>{noOutputReasonLabel(s.note.reason, model.reasons)}</b>
                {s.note.note ? ` — ${s.note.note}` : ''}
              </>
            ) : s.shift > 0 ? (
              'Shift ini tidak jalan sementara shift lain menghasilkan output. Alasan belum diisi.'
            ) : (
              'Target ada tetapi tidak ada output. Alasan belum diisi.'
            )}
          </p>
        ))}
      </div>
      {hasNote || canEdit ? (
        <button type="button" className="btn" id="reason-open" onClick={onOpen}>
          {slots.every((s) => s.note) ? (canEdit ? 'Ubah alasan' : 'Lihat alasan') : canEdit ? 'Isi alasan' : 'Lihat alasan'}
        </button>
      ) : null}
    </section>
  );
}
