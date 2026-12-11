-- Up Migration
-- Pendaftaran, Hak akses, dan Kelola Role mendapat izin sendiri. Role yang sudah punya users.manage tetap bisa semuanya.
INSERT INTO role_permissions (role_id, permission)
SELECT role_id, 'registrations.manage' FROM role_permissions WHERE permission = 'users.manage';

INSERT INTO role_permissions (role_id, permission)
SELECT role_id, 'permissions.view' FROM role_permissions WHERE permission = 'users.manage';

INSERT INTO role_permissions (role_id, permission)
SELECT role_id, 'roles.manage' FROM role_permissions WHERE permission = 'users.manage';

-- Down Migration
DELETE FROM role_permissions WHERE permission IN ('registrations.manage', 'permissions.view', 'roles.manage');
