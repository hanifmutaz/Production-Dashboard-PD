import { needsNoOutputReason, noOutputReasonPending } from '@v3/shared';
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
  const { row, info, note } = dialog;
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
            <NoOutputReasonBox
              key={`${row.line}|${info.day}`}
              line={row.line}
              day={info.day}
              dayLabel={dialog.label}
              existing={note ?? null}
              reasons={reasons}
              canEdit={dialog.canEdit}
              canDelete={dialog.canDelete}
              pending={noOutputReasonPending(info, note !== undefined)}
              needed={needsNoOutputReason(info)}
              onSaved={() => {
                onReload();
                dialog.close();
              }}
              onConflict={onReload}
            />
          </div>
        </>
      ) : null}
    </dialog>
  );
}
