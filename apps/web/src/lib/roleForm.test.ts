import { describe, expect, it } from 'vitest';
import { allowedRoute, type Me } from './auth';
import { DASHBOARD_MENUS, resolveRoleAccess } from './roleForm';

describe('form role', () => {
  it('izin dasar mengikuti menu yang dipilih', () => {
    expect(resolveRoleAccess(['export'], [])).toEqual({ menus: ['export'], permissions: ['dashboard.view', 'export.run'] });
    expect(resolveRoleAccess(['sales'], [])).toEqual({ menus: ['sales'], permissions: ['sales.view'] });
    expect(resolveRoleAccess([], ['sales.edit'])).toEqual({ menus: ['sales'], permissions: ['sales.edit', 'sales.view'] });
  });
  it('semua menu produksi = menu kosong, Export/Sales tetap ikut izin', () => {
    expect(
      resolveRoleAccess(
        DASHBOARD_MENUS.filter((m) => m !== 'export'),
        [],
      ),
    ).toEqual({ menus: [], permissions: ['dashboard.view'] });
  });
  it('Pilih Line dan Line Monitoring membuka satu alur', () => {
    const me: Me = {
      kind: 'user',
      role: 'x',
      name: 'x',
      permissions: ['dashboard.view'],
      locations: ['internal'],
      menus: [],
      line: null,
      today: '',
      now: '',
    };
    for (const menu of ['line', 'lines']) {
      expect(allowedRoute({ ...me, menus: [menu] }, 'lines')).toBe(true);
      expect(allowedRoute({ ...me, menus: [menu] }, 'line-l01')).toBe(true);
      expect(allowedRoute({ ...me, menus: [menu] }, 'hub')).toBe(false);
    }
  });
});
