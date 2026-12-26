/**
 * API orchestration for committing a 1–3 desk Mooncrew avatar lineup in one click:
 * creates any newly added draft agents and saves every changed character selection.
 */
import { HQ_CLIENT_BRAND } from '../hqBrand.ts';
import { saveMooncrewCharacter } from '../../dev-hq/exec-slice/mooncrewCharacterApi.ts';
import { computeCastingDiff, type CastingSlot, type CastingToolKind } from './avatarCastingModel.ts';

export interface CreatedAgentDto {
  readonly id: string;
  readonly displayName: string;
  readonly toolKind: string;
  readonly character?: string | null;
  readonly slotIndex?: number;
  readonly characterSaved?: boolean;
}

export class CastingCommitError extends Error {
  readonly created: readonly CreatedAgentDto[];
  readonly updatedCharacterAgentIds: readonly string[];

  constructor(
    cause: unknown,
    created: readonly CreatedAgentDto[],
    updatedCharacterAgentIds: readonly string[]
  ) {
    super(cause instanceof Error ? cause.message : 'HQ_CASTING_COMMIT_FAILED', { cause });
    this.name = 'CastingCommitError';
    this.created = created;
    this.updatedCharacterAgentIds = updatedCharacterAgentIds;
  }
}

export async function createHqAgent(
  workspaceId: string,
  input: { readonly displayName: string; readonly toolKind: CastingToolKind },
  fetchImpl: typeof fetch = fetch
): Promise<CreatedAgentDto> {
  const url = `${HQ_CLIENT_BRAND.apiBase}/workspaces/${encodeURIComponent(workspaceId)}/agents`;
  const res = await fetchImpl(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-hq-request': '1' },
    body: JSON.stringify({
      displayName: input.displayName.trim() || 'AI',
      toolKind: input.toolKind,
    }),
  });
  if (!res.ok) throw new Error(`HQ_AGENT_CREATE_${res.status}`);
  const data = (await res.json()) as { agent?: CreatedAgentDto };
  if (!data.agent?.id) throw new Error('HQ_AGENT_CREATE_INVALID');
  return data.agent;
}

export async function commitMooncrewLineup(
  workspaceId: string,
  slots: readonly CastingSlot[],
  fetchImpl: typeof fetch = fetch
): Promise<CreatedAgentDto[]> {
  const { toCreate, toUpdateCharacter } = computeCastingDiff(slots);
  const committed: CreatedAgentDto[] = [];
  const updatedCharacterAgentIds: string[] = [];

  try {
    for (const draft of toCreate) {
      const created = await createHqAgent(
        workspaceId,
        { displayName: draft.displayName, toolKind: draft.toolKind },
        fetchImpl
      );
      const entryIndex = committed.length;
      committed.push({
        ...created,
        character: null,
        slotIndex: draft.slotIndex,
        characterSaved: draft.character === null,
      });
      if (draft.character) {
        await saveMooncrewCharacter(workspaceId, created.id, draft.character, fetchImpl);
        committed[entryIndex] = {
          ...created,
          character: draft.character,
          slotIndex: draft.slotIndex,
          characterSaved: true,
        };
      }
    }

    for (const update of toUpdateCharacter) {
      await saveMooncrewCharacter(workspaceId, update.agentId, update.character, fetchImpl);
      updatedCharacterAgentIds.push(update.agentId);
    }
  } catch (err) {
    if (committed.length > 0 || updatedCharacterAgentIds.length > 0) {
      throw new CastingCommitError(err, committed, updatedCharacterAgentIds);
    }
    throw err;
  }

  return committed;
}
