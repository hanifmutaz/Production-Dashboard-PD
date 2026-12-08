import { siteName } from '../../../lib/sites';
import type { MonitoringPatch } from '../types';

interface Props {
  readonly visible: readonly string[];
  readonly location: string;
  readonly set: MonitoringPatch;
}

/** Tab "Semua Lokasi" + satu tab per lokasi yang boleh dilihat akun. */
export function LocationTabs({ visible, location, set }: Props) {
  return (
    <div className="matrix-locations" id="location-tabs" role="tablist" aria-label="Lokasi Target vs Actual">
      {(['all', ...visible] as string[]).map((id) => (
        <button
          key={id}
          type="button"
          className="location-tab"
          id={`location-tab-${id}`}
          role="tab"
          data-location={id}
          aria-controls="location-table"
          aria-selected={location === id}
          tabIndex={location === id ? 0 : -1}
          onClick={() => set({ location: id, line: '', shift: 0 })}
        >
          {id === 'all' ? 'Semua Lokasi' : siteName(id)}
        </button>
      ))}
    </div>
  );
}
