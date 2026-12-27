export interface CalendarClosetOwnerUser {
  id?: number | string | null;
  isSampleDemo?: boolean | null;
  role?: string | null;
  defaultCloset?: string | null;
}

export function resolveCalendarClosetOwner(
  user: CalendarClosetOwnerUser | null | undefined,
  activeCloset: string | null | undefined,
  isSiteDemo = false
): string {
  const isRealMember =
    Boolean(user) &&
    Number(user?.id) > 0 &&
    !user?.isSampleDemo &&
    !isSiteDemo;
  if (isRealMember && user?.defaultCloset) {
    return user.defaultCloset;
  }
  return activeCloset || 'sample';
}
