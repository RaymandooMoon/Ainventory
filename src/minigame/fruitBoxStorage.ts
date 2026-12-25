import {
  LEADERBOARD_MIN_SCORE,
  LEADERBOARD_TOP_LIMIT,
  type FruitBoxMode,
} from './fruitBoxEngine.ts';

export interface FruitBoxRecords {
  readonly classicBest: number;
  readonly classicBestClearMs: number | null;
  readonly feverBest: number;
  readonly bestCombo: number;
  readonly totalApplesPopped: number;
  readonly gamesPlayed: number;
}

export type FruitBoxVisualStyle = 'neon3d' | 'paper2d';

/** Pre-rename identifier persisted by older builds; migrated to `paper2d` on read. */
const LEGACY_PAPER_2D_STYLE = 'original2d';

export interface FruitBoxPreferences {
  readonly mode: FruitBoxMode;
  readonly visualStyle: FruitBoxVisualStyle;
  readonly sfxEnabled: boolean;
  readonly bgmEnabled: boolean;
  readonly softColors: boolean;
  readonly highFx: boolean;
}

export interface LeaderboardEntry {
  readonly id: string;
  readonly mode: FruitBoxMode;
  readonly playerName: string;
  readonly score: number;
  readonly maxCombo: number;
  readonly allClear: boolean;
  readonly clearTimeMs: number | null;
  readonly createdAt: string;
  readonly source: 'online' | 'local';
}

export interface LeaderboardSnapshot {
  readonly classic: readonly LeaderboardEntry[];
  readonly fever: readonly LeaderboardEntry[];
}

const RECORDS_STORAGE_KEY = 'ainvtry_minigame_fruitbox_records_v1';
const PREFS_STORAGE_KEY = 'ainvtry_minigame_fruitbox_prefs_v1';
const LEADERBOARD_STORAGE_KEY = 'ainvtry_minigame_fruitbox_leaderboard_v1';
const PLAYER_NAME_STORAGE_KEY = 'ainvtry_minigame_fruitbox_player_name_v1';

export const DEFAULT_FRUITBOX_RECORDS: FruitBoxRecords = {
  classicBest: 0,
  classicBestClearMs: null,
  feverBest: 0,
  bestCombo: 0,
  totalApplesPopped: 0,
  gamesPlayed: 0,
};

export const DEFAULT_FRUITBOX_PREFS: FruitBoxPreferences = {
  mode: 'classic',
  visualStyle: 'neon3d',
  sfxEnabled: true,
  bgmEnabled: true,
  softColors: false,
  highFx: true,
};

export const EMPTY_LEADERBOARD: LeaderboardSnapshot = {
  classic: [],
  fever: [],
};

function safeReadJson(key: string): Record<string, unknown> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, payload: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore private mode / storage quota failures
  }
}

function toSafeNonNegInt(val: unknown, fallback = 0): number {
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : fallback;
}

export function sanitizePlayerName(raw: string): string {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
}

export function readLastPlayerName(): string {
  if (typeof window === 'undefined') return '';
  try {
    return sanitizePlayerName(window.localStorage.getItem(PLAYER_NAME_STORAGE_KEY) || '');
  } catch {
    return '';
  }
}

export function writeLastPlayerName(name: string): void {
  if (typeof window === 'undefined') return;
  const clean = sanitizePlayerName(name);
  if (!clean) return;
  try {
    window.localStorage.setItem(PLAYER_NAME_STORAGE_KEY, clean);
  } catch {
    // ignore
  }
}

function normalizeEntry(raw: unknown, fallbackSource: 'online' | 'local'): LeaderboardEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const mode: FruitBoxMode = r.mode === 'fever' ? 'fever' : 'classic';
  const playerName = sanitizePlayerName(typeof r.playerName === 'string' ? r.playerName : '');
  const score = toSafeNonNegInt(r.score, 0);
  if (!playerName || score < LEADERBOARD_MIN_SCORE) return null;

  const rawClearMs = r.clearTimeMs;
  const clearTimeMs =
    typeof rawClearMs === 'number' && Number.isFinite(rawClearMs) && rawClearMs >= 0
      ? Math.floor(rawClearMs)
      : null;

  return {
    id:
      typeof r.id === 'string' && r.id.trim()
        ? r.id.trim()
        : `${mode}-${playerName}-${score}-${String(r.createdAt || '')}`,
    mode,
    playerName,
    score,
    maxCombo: toSafeNonNegInt(r.maxCombo, 0),
    allClear: r.allClear === true,
    clearTimeMs,
    createdAt:
      typeof r.createdAt === 'string' && r.createdAt.trim()
        ? r.createdAt
        : new Date().toISOString(),
    source: r.source === 'online' || r.source === 'local' ? r.source : fallbackSource,
  };
}

export function sortAndTrimLeaderboard(
  entries: readonly LeaderboardEntry[],
  limit: number = LEADERBOARD_TOP_LIMIT
): LeaderboardEntry[] {
  const dedup = new Map<string, LeaderboardEntry>();
  for (const item of entries) {
    if (item.score < LEADERBOARD_MIN_SCORE) continue;
    const key = item.id;
    const prev = dedup.get(key);
    if (!prev || (prev.source === 'local' && item.source === 'online')) {
      dedup.set(key, item);
    }
  }
  return Array.from(dedup.values())
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.allClear !== b.allClear) return a.allClear ? -1 : 1;
      const aTime = a.clearTimeMs ?? Number.MAX_SAFE_INTEGER;
      const bTime = b.clearTimeMs ?? Number.MAX_SAFE_INTEGER;
      if (aTime !== bTime) return aTime - bTime;
      return a.createdAt.localeCompare(b.createdAt);
    })
    .slice(0, limit);
}

export function mergeLeaderboardSnapshots(
  primary: LeaderboardSnapshot,
  secondary: LeaderboardSnapshot
): LeaderboardSnapshot {
  return {
    classic: sortAndTrimLeaderboard([...primary.classic, ...secondary.classic]),
    fever: sortAndTrimLeaderboard([...primary.fever, ...secondary.fever]),
  };
}

export function readLocalLeaderboard(): LeaderboardSnapshot {
  const parsed = safeReadJson(LEADERBOARD_STORAGE_KEY);
  if (!parsed) return EMPTY_LEADERBOARD;
  const rawClassic = Array.isArray(parsed.classic) ? parsed.classic : [];
  const rawFever = Array.isArray(parsed.fever) ? parsed.fever : [];
  return {
    classic: sortAndTrimLeaderboard(
      rawClassic
        .map((e) => normalizeEntry(e, 'local'))
        .filter((e): e is LeaderboardEntry => e !== null)
    ),
    fever: sortAndTrimLeaderboard(
      rawFever
        .map((e) => normalizeEntry(e, 'local'))
        .filter((e): e is LeaderboardEntry => e !== null)
    ),
  };
}

export function saveLocalLeaderboardEntry(params: {
  readonly id?: string;
  readonly mode: FruitBoxMode;
  readonly playerName: string;
  readonly score: number;
  readonly maxCombo: number;
  readonly allClear: boolean;
  readonly clearTimeMs: number | null;
  readonly source?: 'online' | 'local';
}): { readonly snapshot: LeaderboardSnapshot; readonly entry: LeaderboardEntry | null } {
  const cleanName = sanitizePlayerName(params.playerName);
  const score = Math.floor(params.score);
  const current = readLocalLeaderboard();
  if (!cleanName || score < LEADERBOARD_MIN_SCORE) {
    return { snapshot: current, entry: null };
  }

  const entry: LeaderboardEntry = {
    id: params.id || `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    mode: params.mode,
    playerName: cleanName,
    score,
    maxCombo: toSafeNonNegInt(params.maxCombo, 0),
    allClear: Boolean(params.allClear),
    clearTimeMs:
      params.clearTimeMs !== null && Number.isFinite(params.clearTimeMs)
        ? Math.floor(params.clearTimeMs)
        : null,
    createdAt: new Date().toISOString(),
    source: params.source ?? 'local',
  };

  const next: LeaderboardSnapshot = {
    classic:
      params.mode === 'classic'
        ? sortAndTrimLeaderboard([...current.classic, entry])
        : current.classic,
    fever:
      params.mode === 'fever'
        ? sortAndTrimLeaderboard([...current.fever, entry])
        : current.fever,
  };

  safeWriteJson(LEADERBOARD_STORAGE_KEY, next);
  writeLastPlayerName(cleanName);
  return { snapshot: next, entry };
}

export async function fetchLeaderboard(
  fetchImpl: typeof fetch | undefined = typeof fetch === 'function' ? fetch : undefined
): Promise<{ readonly snapshot: LeaderboardSnapshot; readonly online: boolean }> {
  const local = readLocalLeaderboard();
  if (!fetchImpl) return { snapshot: local, online: false };
  try {
    const res = await fetchImpl('/api/minigame/leaderboard', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return { snapshot: local, online: false };
    const data = (await res.json()) as {
      ok?: boolean;
      classic?: unknown[];
      fever?: unknown[];
    };
    if (!data || data.ok !== true) return { snapshot: local, online: false };
    const onlineSnapshot: LeaderboardSnapshot = {
      classic: sortAndTrimLeaderboard(
        (Array.isArray(data.classic) ? data.classic : [])
          .map((e) => normalizeEntry(e, 'online'))
          .filter((e): e is LeaderboardEntry => e !== null)
      ),
      fever: sortAndTrimLeaderboard(
        (Array.isArray(data.fever) ? data.fever : [])
          .map((e) => normalizeEntry(e, 'online'))
          .filter((e): e is LeaderboardEntry => e !== null)
      ),
    };
    return {
      snapshot: mergeLeaderboardSnapshots(onlineSnapshot, local),
      online: true,
    };
  } catch {
    return { snapshot: local, online: false };
  }
}

export async function submitLeaderboardScore(
  params: {
    readonly mode: FruitBoxMode;
    readonly playerName: string;
    readonly score: number;
    readonly maxCombo: number;
    readonly allClear: boolean;
    readonly clearTimeMs: number | null;
    readonly lang?: 'ko' | 'en';
  },
  fetchImpl: typeof fetch | undefined = typeof fetch === 'function' ? fetch : undefined
): Promise<{
  readonly ok: boolean;
  readonly online: boolean;
  readonly rank: number | null;
  readonly snapshot: LeaderboardSnapshot;
  readonly error?: string;
}> {
  const isEn = params.lang === 'en';
  const cleanName = sanitizePlayerName(params.playerName);
  const score = Math.floor(params.score);
  if (!cleanName) {
    return {
      ok: false,
      online: false,
      rank: null,
      snapshot: readLocalLeaderboard(),
      error: isEn ? 'Please enter a nickname.' : '닉네임을 입력해 주세요.',
    };
  }
  if (score < LEADERBOARD_MIN_SCORE) {
    return {
      ok: false,
      online: false,
      rank: null,
      snapshot: readLocalLeaderboard(),
      error: isEn
        ? `Only scores of ${LEADERBOARD_MIN_SCORE} or higher can be submitted.`
        : '100점 초과(101점 이상)만 등록할 수 있습니다.',
    };
  }

  writeLastPlayerName(cleanName);

  if (fetchImpl) {
    try {
      const res = await fetchImpl('/api/minigame/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          mode: params.mode,
          playerName: cleanName,
          score,
          maxCombo: params.maxCombo,
          allClear: params.allClear,
          clearTimeMs: params.clearTimeMs,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          rank?: number | null;
          entry?: unknown;
          classic?: unknown[];
          fever?: unknown[];
        };
        if (data && data.ok === true) {
          const onlineSnapshot: LeaderboardSnapshot = {
            classic: sortAndTrimLeaderboard(
              (Array.isArray(data.classic) ? data.classic : [])
                .map((e) => normalizeEntry(e, 'online'))
                .filter((e): e is LeaderboardEntry => e !== null)
            ),
            fever: sortAndTrimLeaderboard(
              (Array.isArray(data.fever) ? data.fever : [])
                .map((e) => normalizeEntry(e, 'online'))
                .filter((e): e is LeaderboardEntry => e !== null)
            ),
          };
          const merged = mergeLeaderboardSnapshots(onlineSnapshot, readLocalLeaderboard());
          safeWriteJson(LEADERBOARD_STORAGE_KEY, merged);
          return {
            ok: true,
            online: true,
            rank: typeof data.rank === 'number' ? data.rank : null,
            snapshot: merged,
          };
        }
      }
    } catch {
      // Offline fallback below
    }
  }

  const saved = saveLocalLeaderboardEntry({
    ...params,
    playerName: cleanName,
    score,
    source: 'local',
  });
  const modeList = params.mode === 'fever' ? saved.snapshot.fever : saved.snapshot.classic;
  const idx = saved.entry ? modeList.findIndex((e) => e.id === saved.entry!.id) : -1;
  return {
    ok: Boolean(saved.entry),
    online: false,
    rank: idx >= 0 ? idx + 1 : null,
    snapshot: saved.snapshot,
  };
}

export function readFruitBoxRecords(): FruitBoxRecords {
  const parsed = safeReadJson(RECORDS_STORAGE_KEY);
  if (!parsed) return DEFAULT_FRUITBOX_RECORDS;
  const rawClear = parsed.classicBestClearMs;
  const classicBestClearMs =
    typeof rawClear === 'number' && Number.isFinite(rawClear) && rawClear > 0
      ? Math.floor(rawClear)
      : null;

  return {
    classicBest: toSafeNonNegInt(parsed.classicBest, 0),
    classicBestClearMs,
    feverBest: toSafeNonNegInt(parsed.feverBest, 0),
    bestCombo: toSafeNonNegInt(parsed.bestCombo, 0),
    totalApplesPopped: toSafeNonNegInt(parsed.totalApplesPopped, 0),
    gamesPlayed: toSafeNonNegInt(parsed.gamesPlayed, 0),
  };
}

export function saveGameResultToRecords(params: {
  readonly mode: FruitBoxMode;
  readonly score: number;
  readonly clearedCount: number;
  readonly maxCombo: number;
  readonly clearTimeMs: number | null;
}): { readonly records: FruitBoxRecords; readonly isNewBest: boolean } {
  const prev = readFruitBoxRecords();
  const prevBest = params.mode === 'classic' ? prev.classicBest : prev.feverBest;
  const isNewBest = params.score > prevBest && params.score > 0;

  const nextClassicClearMs =
    params.mode === 'classic' && params.clearTimeMs !== null
      ? prev.classicBestClearMs === null
        ? params.clearTimeMs
        : Math.min(prev.classicBestClearMs, params.clearTimeMs)
      : prev.classicBestClearMs;

  const next: FruitBoxRecords = {
    classicBest:
      params.mode === 'classic' ? Math.max(prev.classicBest, params.score) : prev.classicBest,
    classicBestClearMs: nextClassicClearMs,
    feverBest:
      params.mode === 'fever' ? Math.max(prev.feverBest, params.score) : prev.feverBest,
    bestCombo: Math.max(prev.bestCombo, params.maxCombo),
    totalApplesPopped: prev.totalApplesPopped + Math.max(0, params.clearedCount),
    gamesPlayed: prev.gamesPlayed + 1,
  };

  safeWriteJson(RECORDS_STORAGE_KEY, next);
  return { records: next, isNewBest };
}

export function normalizeVisualStyle(raw: unknown): FruitBoxVisualStyle {
  if (raw === 'neon3d' || raw === 'paper2d') return raw;
  if (raw === LEGACY_PAPER_2D_STYLE) return 'paper2d';
  return DEFAULT_FRUITBOX_PREFS.visualStyle;
}

export function readFruitBoxPreferences(): FruitBoxPreferences {
  const parsed = safeReadJson(PREFS_STORAGE_KEY);
  if (!parsed) return DEFAULT_FRUITBOX_PREFS;
  return {
    mode: parsed.mode === 'fever' ? 'fever' : 'classic',
    visualStyle: normalizeVisualStyle(parsed.visualStyle),
    sfxEnabled: typeof parsed.sfxEnabled === 'boolean' ? parsed.sfxEnabled : true,
    bgmEnabled: typeof parsed.bgmEnabled === 'boolean' ? parsed.bgmEnabled : true,
    softColors: typeof parsed.softColors === 'boolean' ? parsed.softColors : false,
    highFx: typeof parsed.highFx === 'boolean' ? parsed.highFx : true,
  };
}

export function writeFruitBoxPreferences(prefs: FruitBoxPreferences): void {
  safeWriteJson(PREFS_STORAGE_KEY, prefs);
}
