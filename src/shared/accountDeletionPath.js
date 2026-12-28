// Serve the app shell here without entering the native /app link range.
export const WEB_DELETION_PATH = '/account/delete';

export function isWebDeletionPath(pathname) {
  return pathname === WEB_DELETION_PATH || pathname === WEB_DELETION_PATH + '/';
}
