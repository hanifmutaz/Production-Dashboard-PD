import { needsNoOutputReason, noOutputReasonLabel, noOutputReasonPending } from '@v3/shared';
import type { MonitoringModel } from '../hooks/useMonitoringData';
import type { MRow } from '../types';

interface Props {
  readonly row: MRow;
  readonly day: number;
  readonly model: Pick<MonitoringModel, 'dayInfo' | 'noteOf' | 'reasons'>;
  readonly canEdit: boolean;
  readonly onOpen: () => void;
}

/** Ringkasan alasan di panel Investigasi; form lengkapnya ada di popup (NoOutputDialog). */
export function ReasonStrip({ row, day, model, canEdit, onOpen }: Props) {
  const info = model.dayInfo(row, day);
  const note = model.noteOf(row, day);
  if (!(needsNoOutputReason(info) || note)) return null;
  return (
    <section
      className="subpanel reason-strip"
      id="reason-strip"
      aria-label="Kenapa tidak jalan?"
      data-pending={noOutputReasonPending(info, note !== undefined) ? '' : undefined}
    >
      <div>
        <h3>Kenapa tidak jalan?</h3>
        <p>
          {note ? (
            <>
              <b>{noOutputReasonLabel(note.reason, model.reasons)}</b>
              {note.note ? ` — ${note.note}` : ''}
            </>
          ) : (
            'Target ada tetapi tidak ada output. Alasan belum diisi.'
          )}
        </p>
      </div>
      {note || canEdit ? (
        <button type="button" className="btn" id="reason-open" onClick={onOpen}>
          {note ? (canEdit ? 'Ubah alasan' : 'Lihat alasan') : 'Isi alasan'}
        </button>
      ) : null}
    </section>
  );
}
