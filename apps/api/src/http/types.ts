import 'pino-http';
import type { Logger } from 'pino';

export type Permission =
  | 'dashboard.view'
  | 'dashboard.investigate'
  | 'linenote.edit'
  | 'linenote.delete'
  | 'meeting.use'
  | 'export.run'
  | 'config.view'
  | 'config.edit'
  | 'users.manage'
  | 'registrations.manage'
  | 'permissions.view'
  | 'roles.manage'
  | 'devices.manage'
  | 'audit.view'
  | 'sales.view'
  | 'sales.edit';

export const ALL_PERMISSIONS: readonly Permission[] = [
  'dashboard.view',
  'dashboard.investigate',
  'linenote.edit',
  'linenote.delete',
  'meeting.use',
  'export.run',
  'config.view',
  'config.edit',
  'users.manage',
  'registrations.manage',
  'permissions.view',
  'roles.manage',
  'devices.manage',
  'audit.view',
  'sales.view',
  'sales.edit',
];

export interface Principal {
  readonly kind: 'user' | 'device';
  readonly id: number;
  readonly name: string;
  readonly roleCode: string;
  readonly permissions: ReadonlySet<Permission>;
  /** Lokasi eksplisit yang boleh dilihat. Kosong = tidak ada akses. */
  readonly locations: readonly string[];
  /** Menu yang boleh dibuka (Custom Role). Kosong = semua menu (role bawaan). */
  readonly menus?: readonly string[];
  /** Perangkat kiosk: line yang ditampilkan. */
  readonly screen?: 'line' | 'hub' | 'executive';
  readonly line?: string | null;
}

declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
    principal?: Principal;
  }
}

export type { Logger };
