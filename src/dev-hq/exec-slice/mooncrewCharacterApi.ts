/**
 * Saves the character an owner picked for one of their AIs (null = back to automatic).
 * PUT /api/hq/v1/workspaces/:ws/agents/:agent/character — owner/admin only, CSRF header required.
 */
export type MooncrewCharacterError = 'role' | 'invalid' | 'other';

export async function saveMooncrewCharacter(
  workspaceId: string,
  agentId: string,
  character: string | null,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const path = `/api/hq/v1/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agentId)}/character`;
  const res = await fetchImpl(path, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-hq-request': '1' },
    body: JSON.stringify({ character }),
  });
  if (!res.ok) throw new Error(`HQ_CHARACTER_${res.status}`);
}

/** Only 403 means "not your role"; 400 means the pick was refused. */
export function mooncrewCharacterError(error: unknown): MooncrewCharacterError {
  const message = error instanceof Error ? error.message : '';
  if (message === 'HQ_CHARACTER_403') return 'role';
  if (message === 'HQ_CHARACTER_400') return 'invalid';
  return 'other';
}
