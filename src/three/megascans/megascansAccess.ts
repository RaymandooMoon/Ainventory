/**
 * Admin Megascans Lab access check, kept free of the Megascans catalog data so the
 * app shell can gate the lab entry point without loading the catalog on first load.
 */

/**
 * Pure admin access guard for the Settings -> Quixel Megascans 3D Lab menu.
 * Grants access strictly to authenticated admin accounts (never demo/guest/member).
 */
export function canAccessAdminMegascansLab(
  user:
    | {
        role?: string | null;
        username?: string | null;
        permissions?: readonly string[] | null;
        isSampleDemo?: boolean;
      }
    | null
    | undefined
): boolean {
  if (!user || user.isSampleDemo) return false;
  if (user.role === 'admin' || user.username === 'admin') return true;
  if (Array.isArray(user.permissions) && user.permissions.includes('admin:manage_roles')) {
    return true;
  }
  return false;
}
