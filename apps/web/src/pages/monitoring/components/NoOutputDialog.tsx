import { noOutputShiftLabel } from '@v3/shared';
import { NoOutputReasonBox } from '../../../components/NoOutputReasonBox';
import { Icon } from '../../../lib/icons';
import type { MonitoringModel } from '../hooks/useMonitoringData';
import type { useNoOutputReasons } from '../hooks/useNoOutputReasons';

interface Props {
  readonly dialog: ReturnType<typeof useNoOutputReasons>['dialog'];
  readonly reasons: MonitoringModel['reasons'];
  readonly onReload: () => void;
}

/** Popup "Kenapa tidak jalan?" untuk satu line pada satu tanggal. */
export function NoOutputDialog({ dialog, reasons, onReload }: Props) {
  const { row, info, slots } = dialog;
  return (
    <dialog className="dialog reason-dialog" id="reason-dialog" aria-labelledby="reason-title" ref={dialog.ref} onClose={dialog.onClosed}>
      {row && info ? (
        <>
          <div className="dialog-head">
            <h2 id="reason-title">
              Kenapa tidak jalan? <span className="context-pill">{row.line}</span> · {dialog.label}
            </h2>
            <button type="button" className="btn icon-btn" aria-label="Tutup" onClick={dialog.close}>
              <Icon name="close" size={16} />
            </button>
          </div>
          <div className="dialog-inner">
            {slots.map((slot) => (
              <section key={`${row.line}|${info.day}|${slot.shift}`} className="reason-slot" aria-label={noOutputShiftLabel(slot.shift)}>
                {slots.length > 1 ? <h3 className="reason-slot-title">{noOutputShiftLabel(slot.shift)}</h3> : null}
                <NoOutputReasonBox
                  line={row.line}
                  day={info.day}
                  shift={slot.shift}
                  dayLabel={dialog.label}
                  existing={slot.note ?? null}
                  reasons={reasons}
                  canEdit={dialog.canEdit}
                  canDelete={dialog.canDelete}
                  pending={slot.pending}
                  needed={slot.needed}
                  onSaved={() => {
                    onReload();
                    // Beberapa alasan dalam satu popup: tetap terbuka supaya shift lain bisa diisi.
                    if (slots.length === 1) dialog.close();
                  }}
                  onConflict={onReload}
                />
              </section>
            ))}
          </div>
        </>
      ) : null}
    </dialog>
  );
}
