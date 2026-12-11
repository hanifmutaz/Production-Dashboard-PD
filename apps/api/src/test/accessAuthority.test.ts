import { describe, expect, it } from 'vitest';
import { createHarness } from './harness.js';
import { loginAs } from './agent.js';

/** Pendaftaran, Hak akses, dan Kelola Role punya izin masing-masing. */
async function setup(permissions: string[]) {
  const h = await createHarness();
  h.dashboardDb.public.none(`INSERT INTO roles (code, name) VALUES ('petugas', 'Petugas')`);
  const id = h.dashboardDb.public.one(`SELECT id FROM roles WHERE code = 'petugas'`)['id'] as number;
  for (const p of permissions) h.dashboardDb.public.none(`INSERT INTO role_permissions (role_id, permission) VALUES (${id}, '${p}')`);
  await h.createUser('petugas1', 'petugas');
  return loginAs(h, 'petugas1');
}
const get = async (permissions: string[], path: string) => (await (await setup(permissions)).get(`/api/v3/access/${path}`)).status;

describe('izin akses terpisah', () => {
  it('pemegang Pendaftaran tidak bisa membuka daftar akun', async () => {
    expect(await get(['registrations.manage'], 'registrations')).toBe(200);
    expect(await get(['registrations.manage'], 'users')).toBe(403);
  });
  it('pemegang Kelola akun tidak otomatis bisa memproses pendaftaran', async () => {
    expect(await get(['users.manage'], 'registrations')).toBe(403);
  });
  it('Lihat Hak akses cukup untuk membaca role', async () => {
    expect(await get(['permissions.view'], 'roles')).toBe(200);
  });
});
