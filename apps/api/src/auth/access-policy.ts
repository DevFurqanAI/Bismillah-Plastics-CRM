// Explicit allowlists: unknown roles and permissions never grant access.
const masterPermissions = ['products.read', 'products.write', 'customers.read', 'customers.write', 'suppliers.read', 'suppliers.write','sales.read','sales.write','stock.read','stock.write','erp.read','erp.write'] as const;
export const permissions = ['account.read.self', 'users.read', 'users.write', ...masterPermissions] as const;
export type Permission = typeof permissions[number];
export type Role = 'SUPER_ADMIN' | 'OWNER';
const grants: Readonly<Record<Role, readonly Permission[]>> = {
  SUPER_ADMIN: ['account.read.self', 'users.read', 'users.write', ...masterPermissions],
  OWNER: ['account.read.self', ...masterPermissions],
};
export function permissionsFor(role: string): readonly Permission[] {
  return role === 'SUPER_ADMIN' || role === 'OWNER' ? [...grants[role]] : [];
}
export function hasPermissions(role: string, required: readonly Permission[]): boolean {
  return required.length > 0 && required.every(permission => permissionsFor(role).includes(permission));
}
