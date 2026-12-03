import { useEffect, useMemo, useState } from 'react';
import { WIB_OFFSET_MS } from '@v3/shared';

/**
 * Jam server sekarang sebagai WIB Date (field UTC = jam dinding WIB), tetap konsisten walau jam browser melenceng.
 * Diperbarui tiap `tickMs` (default 1 menit) — cukup untuk Plan berjalan tanpa merender ulang halaman tiap detik.
 */
export function useServerNow(serverNow: string | undefined, tickMs = 60_000): Date {
  const offset = useMemo(() => (serverNow ? Date.parse(serverNow) - (Date.now() + WIB_OFFSET_MS) : 0), [serverNow]);
  const [now, setNow] = useState(() => new Date(Date.now() + WIB_OFFSET_MS + offset));
  useEffect(() => {
    const read = (): Date => new Date(Date.now() + WIB_OFFSET_MS + offset);
    setNow(read());
    const id = setInterval(() => setNow(read()), tickMs);
    return () => clearInterval(id);
  }, [offset, tickMs]);
  return now;
}
