/** Menu yang butuh izin lihat dashboard (semua menu selain Sales dan Settings). */
export const DASHBOARD_MENUS = ['executive', 'hub', 'master', 'monitoring-output', 'lines', 'line', 'stoptime', 'export'] as const;
const PRODUCTION_MENUS = DASHBOARD_MENUS.filter((m) => m !== 'export');

/**
 * Satu centang cukup: izin dasar diturunkan dari menu yang dipilih, tidak perlu dicentang dua kali.
 * Bila semua menu produksi dipilih, menu disimpan kosong (= semua menu) agar menu baru ikut tampil;
 * Export, Sales, dan Settings tetap dibatasi oleh izinnya masing-masing.
 */
export function resolveRoleAccess(menus: readonly string[], extra: readonly string[]): { menus: string[]; permissions: string[] } {
  const picked = new Set(menus);
  const permissions = new Set(extra);
  if (permissions.has('sales.edit')) picked.add('sales');
  if (DASHBOARD_MENUS.some((m) => picked.has(m))) permissions.add('dashboard.view');
  if (picked.has('export')) permissions.add('export.run');
  if (picked.has('sales')) permissions.add('sales.view');
  const all = PRODUCTION_MENUS.every((m) => picked.has(m));
  return { menus: all ? [] : [...picked], permissions: [...permissions] };
}
