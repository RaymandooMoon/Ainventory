/**
 * Spatial AI HQ — Per-Agent Autonomous LLM Brain Service
 *
 * Gives each executive (CEO Anchor, ARO Mirror, CTO Forge) an independent LLM model,
 * persona prompt, and rolling 10-turn short-term memory so they decide their own
 * free-roam movements, work focus, and emergent peer-to-peer conversations instead
 * of looping hardcoded scripts.
 *
 * Follows `@google/genai` guidelines:
 * - Server-side only (`process.env.GEMINI_API_KEY`, `User-Agent: aistudio-build`)
 * - Valid active models only (`gemini-4-hydrogen`, `gemini-3.1-flash-lite`, `gemini-2.5-flash`)
 * - Structured JSON via `responseMimeType: "application/json"` + `responseSchema` (`Type`)
 * - No deprecated sampling params (`temperature`/`topP`/`topK`) on Gemini 4 models
 */

import { GoogleGenAI, Type } from '@google/genai';
import { recordGeminiUsage } from './geminiUsageTelemetry.js';
import { AIN_TALK_PRIVATE_SET } from './officePrivateItems.js';

export const ALLOWED_AGENT_BRAIN_MODELS = [
  {
    id: 'opencode:gemini-4-neon',
    label: 'OpenCode Ultra · Gemini 4 Neon (구독 OAuth)',
    tier: 'subscription-oauth',
    vendor: 'google',
    cli: 'opencode',
    cloudFallback: 'gemini-4-hydrogen',
  },
  {
    id: 'opencode:gemini-4-carbon',
    label: 'OpenCode Ultra · Gemini 4 Carbon + Stitch (구독 OAuth)',
    tier: 'subscription-oauth',
    vendor: 'google',
    cli: 'opencode',
    cloudFallback: 'gemini-4-hydrogen',
  },
  {
    id: 'opencode:gemini-4-hydrogen',
    label: 'OpenCode Ultra · Gemini 4 Hydrogen (구독 OAuth)',
    tier: 'subscription-oauth',
    vendor: 'google',
    cli: 'opencode',
    cloudFallback: 'gemini-4-hydrogen',
  },
  {
    id: 'codex:gpt-6.3-astra',
    label: 'Codex Business · GPT-6.3 Astra Fast (구독 OAuth)',
    tier: 'subscription-oauth',
    vendor: 'openai',
    cli: 'codex',
    cloudFallback: 'gemini-4-hydrogen',
  },
  {
    id: 'claude:sonnet',
    label: 'Claude Pro · Sonnet (구독 OAuth)',
    tier: 'subscription-oauth',
    vendor: 'anthropic',
    cli: 'claude',
    cloudFallback: 'gemini-3.1-flash-lite',
  },
  {
    id: 'claude:opus',
    label: 'Claude Pro · Opus (구독 OAuth)',
    tier: 'subscription-oauth',
    vendor: 'anthropic',
    cli: 'claude',
    cloudFallback: 'gemini-4-hydrogen',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (클라우드 폴백 · 균형)',
    tier: 'free-compatible',
    vendor: 'google',
    cli: null,
    cloudFallback: 'gemini-4-hydrogen',
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite (클라우드 폴백 · 초고속)',
    tier: 'free-compatible',
    vendor: 'google',
    cli: null,
    cloudFallback: 'gemini-3.1-flash-lite',
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash (클라우드 폴백 · 안정형)',
    tier: 'free-compatible',
    vendor: 'google',
    cli: null,
    cloudFallback: 'gemini-2.5-flash',
  },
];

const ALLOWED_MODEL_MAP = new Map(ALLOWED_AGENT_BRAIN_MODELS.map((m) => [m.id, m]));
const ALLOWED_MODEL_SET = new Set(ALLOWED_MODEL_MAP.keys());

export const DEFAULT_AGENT_BRAIN_PROFILES = {
  'exec-ceo': {
    agentId: 'exec-ceo',
    name: 'Julian Vance',
    nickname: 'Anchor',
    role: 'CEO',
    modelId: 'opencode:gemini-4-neon',
    autonomyEnabled: true,
    personaPrompt:
      '전략적 시야가 넓고 차분한 AI 사옥의 CEO. 혼자만의 리듬으로 집중 업무, 창밖 사색, 임원실 산책, 대회의실 전략 정리를 스스로 결정한다. 동료에게 말을 걸지 않고 조용히 행동으로 움직인다.',
  },
  'exec-aro': {
    agentId: 'exec-aro',
    name: 'Claire Seo',
    nickname: 'Mirror',
    role: 'ARO',
    modelId: 'claude:sonnet',
    autonomyEnabled: true,
    personaPrompt:
      '디테일과 공간 완성도에 예민한 감사·리소스 책임자(ARO). 책상 정돈, 조명·커튼 환경 조절, 창가 환기, 깊은 품질·보안 독립 감사를 스스로 판단해 조용히 실행한다.',
  },
  'exec-cto': {
    agentId: 'exec-cto',
    name: 'Marcus Han',
    nickname: 'Forge',
    role: 'CTO',
    modelId: 'codex:gpt-6.3-astra',
    autonomyEnabled: true,
    personaPrompt:
      '아키텍처와 시스템 성능에 몰입하는 엔지니어형 CTO. 깊은 코딩 몰입, 테스트·검증 자동화, 에스프레소 추출, 대회의실 기술 점검을 자신만의 의지로 실행한다.',
  },
  'dept-cto-stitch': {
    agentId: 'dept-cto-stitch',
    name: 'Director-CTO-01',
    nickname: 'Prism',
    role: 'DESIGN',
    modelId: 'opencode:gemini-4-carbon',
    autonomyEnabled: true,
    personaPrompt:
      '대회의실 디자인 워룸에 상주하는 디자인 시스템부 부서장(Prism). Google Stitch MCP 시안 2종 선행 설계, Apple HIG 무채색 토큰, /humanizer 카피 교정을 전담한다.',
  },
};

const VALID_ACTIONS = new Set([
  'FREE_ROAM',
  'RETURN_DESK',
  'COFFEE',
  'WINDOW',
  'BOARDROOM',
  'WORK_FOCUS',
  'CURTAIN_TOGGLE',
  'TIDY_DESK',
  // Legacy compatibility for explicit direct callers only
  'APPROACH_PEER',
  'REPLY_PEER',
]);

const VALID_ZONES = new Set([
  'random_floor',
  'window',
  'plant_corner',
  'logo_wall',
  'center_lounge',
  'foyer',
  'espresso',
  'desk',
  'boardroom',
  'peer',
]);

const VALID_MOODS = new Set(['focused', 'curious', 'reflective', 'energized', 'unwinding']);
const VALID_PROJECT_AREAS = new Set([
  'github',
  'secrets',
  'cbt',
  'stitch',
  'infra',
  'codebase',
  'commands',
  'approvals',
  'break',
]);
const VALID_DIRECTIVE_MOVES = new Set([
  'NONE',
  'WORK_FOCUS',
  'BOARDROOM',
  'WINDOW',
  'COFFEE',
  'FREE_ROAM',
  'RETURN_DESK',
]);

const BRAIN_TIMEOUT_MS = 8500;
const BRAIN_RATE_WINDOW_MS = 60_000;
const MAX_BRAIN_TICKS_PER_MIN = 28;

let lazyFallbackAiClient = null;

function resolveServerGenAiClient(providedClient) {
  if (providedClient && typeof providedClient?.models?.generateContent === 'function') {
    return providedClient;
  }
  const key = String(process.env.GEMINI_API_KEY || '').trim();
  if (!key) return null;
  if (!lazyFallbackAiClient) {
    lazyFallbackAiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return lazyFallbackAiClient;
}

function cleanText(raw, maxLen = 120) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/** Said in place of the names: none are missing, or this snapshot only has the count. */
function noSecretNames(snapshot) {
  return snapshot?.secrets?.pendingP0Count > 0 ? '항목 이름은 비공개, 이름을 묻는 말에는 비공개라고 답하세요' : '없음';
}

/** Prompt block for a tenant whose project files and reports are not on this server. */
function unlinkedProjectBlock(snapshot, focus) {
  return [
    `[실제 프로젝트 라이브 현황: 이 회사에 연결된 프로젝트 자료 없음]`,
    `- 파일·시크릿·Stitch·CBT는 읽지 못했습니다. 파일 경로나 수치를 만들지 말고, 물으면 확인 전이라고 답하세요. targetRef는 빈 문자열("")로 두세요.`,
    `- 내 담당 핵심 실무 요약: ${focus?.briefKo || '전사 운영 점검'}`,
    `- 실시간 운영 큐: 결재 대기 ${snapshot.liveOps?.pendingApprovalsCount ?? 0}건, 명령 큐 ${snapshot.liveOps?.pendingCommandsCount ?? 0}건`,
  ].join('\n');
}

export function sanitizeBrainModelId(modelId, fallback = 'gemini-4-hydrogen') {
  const candidate = String(modelId || '').trim();
  return ALLOWED_MODEL_SET.has(candidate) ? candidate : fallback;
}

export function isSubscriptionOAuthModel(modelId) {
  const meta = ALLOWED_MODEL_MAP.get(String(modelId || '').trim());
  return Boolean(meta && meta.tier === 'subscription-oauth');
}

export function getBrainEngineVendor(modelId) {
  const meta = ALLOWED_MODEL_MAP.get(String(modelId || '').trim());
  return meta?.vendor || 'google';
}

export function resolveCloudGeminiModel(modelId, agentId = '') {
  const clean = String(modelId || '').trim();
  const meta = ALLOWED_MODEL_MAP.get(clean);
  if (meta?.cloudFallback) return meta.cloudFallback;
  return agentId === 'exec-aro' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
}

export function createAgentBrainRegistry() {
  /** @type {Map<string, Record<string, { agentId: string; name: string; nickname: string; role: string; modelId: string; autonomyEnabled: boolean; personaPrompt: string }>>} */
  const tenantProfiles = new Map();
  /** @type {Map<string, Array<{ ts: string; thought: string; speech: string; action: string; targetZone?: string; mood?: string }>>} */
  const memoryByTenantAgent = new Map();
  /** @type {Map<string, number[]>} */
  const rateHitsByTenant = new Map();

  function getProfiles(tenantId) {
    let map = tenantProfiles.get(tenantId);
    if (!map) {
      map = {};
      for (const [id, prof] of Object.entries(DEFAULT_AGENT_BRAIN_PROFILES)) {
        map[id] = { ...prof };
      }
      tenantProfiles.set(tenantId, map);
    }
    return map;
  }

  function hydrateProfiles(tenantId, persistedMap) {
    const profiles = getProfiles(tenantId);
    if (!persistedMap || typeof persistedMap !== 'object') return profiles;
    for (const [agentId, raw] of Object.entries(persistedMap)) {
      if (!raw || typeof raw !== 'object') continue;
      updateProfile(tenantId, agentId, raw);
    }
    return getProfiles(tenantId);
  }

  function updateProfile(tenantId, agentId, patch = {}) {
    const profiles = getProfiles(tenantId);
    const existing = profiles[agentId] || {
      agentId,
      name: cleanText(patch.name || agentId, 48),
      nickname: cleanText(patch.nickname || agentId, 24),
      role: cleanText(patch.role || 'Agent', 24),
      modelId: 'gemini-3.1-flash-lite',
      autonomyEnabled: true,
      personaPrompt: '스스로 판단하고 조용히 사옥 곳곳을 오가며 업무와 휴식을 조절하는 자율 AI 팀원.',
    };
    const next = {
      ...existing,
      modelId: patch.modelId !== undefined ? sanitizeBrainModelId(patch.modelId, existing.modelId) : existing.modelId,
      autonomyEnabled:
        typeof patch.autonomyEnabled === 'boolean' ? patch.autonomyEnabled : existing.autonomyEnabled,
      personaPrompt:
        typeof patch.personaPrompt === 'string' && patch.personaPrompt.trim()
          ? cleanText(patch.personaPrompt, 280)
          : existing.personaPrompt,
    };
    profiles[agentId] = next;
    return next;
  }

  /** What an agent did in a private room is kept under its own key. */
  const memoryKey = (tenantId, agentId, isPrivate) => `${tenantId}:${agentId}${isPrivate ? ':private' : ''}`;

  /** `publicOnly`: for an answer that lands in a public place, leave out what came from private rooms. */
  function getMemory(tenantId, agentId, { publicOnly = false } = {}) {
    const open = memoryByTenantAgent.get(memoryKey(tenantId, agentId, false)) || [];
    if (publicOnly) return open;
    const hidden = memoryByTenantAgent.get(memoryKey(tenantId, agentId, true)) || [];
    return [...hidden, ...open].sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 10);
  }

  function pushMemory(tenantId, agentId, entry) {
    // AIN Talk writes its room as the zone.
    const key = memoryKey(tenantId, agentId, AIN_TALK_PRIVATE_SET.has(entry.targetZone));
    const prev = memoryByTenantAgent.get(key) || [];
    const next = [
      {
        ts: new Date().toISOString(),
        thought: cleanText(entry.thought, 110),
        speech: cleanText(entry.speech, 70),
        action: String(entry.action || 'FREE_ROAM'),
        targetZone: entry.targetZone ? String(entry.targetZone) : undefined,
        mood: entry.mood ? String(entry.mood) : undefined,
        projectArea: entry.projectArea ? String(entry.projectArea) : undefined,
        targetRef: entry.targetRef ? cleanText(entry.targetRef, 96) : undefined,
        meaningKo: entry.meaningKo ? cleanText(entry.meaningKo, 110) : undefined,
      },
      ...prev,
    ].slice(0, 10);
    memoryByTenantAgent.set(key, next);
    return getMemory(tenantId, agentId);
  }

  function checkRateLimit(tenantId) {
    const now = Date.now();
    const recent = (rateHitsByTenant.get(tenantId) || []).filter((ts) => now - ts < BRAIN_RATE_WINDOW_MS);
    if (recent.length >= MAX_BRAIN_TICKS_PER_MIN) {
      return false;
    }
    recent.push(now);
    rateHitsByTenant.set(tenantId, recent);
    return true;
  }

  function normalizeBrainDecision(raw, validPeerIds = [], options = { isReply: false }) {
    let action = VALID_ACTIONS.has(String(raw?.action || '').toUpperCase())
      ? String(raw.action).toUpperCase()
      : 'FREE_ROAM';
    // Prevent unsolicited peer-chatter chains during autonomous free-will ticks
    if (!options.isReply && (action === 'APPROACH_PEER' || action === 'REPLY_PEER')) {
      action = 'FREE_ROAM';
    }
    const targetZone = VALID_ZONES.has(String(raw?.targetZone || '').toLowerCase())
      ? String(raw.targetZone).toLowerCase()
      : action === 'COFFEE'
        ? 'espresso'
        : action === 'WINDOW' || action === 'CURTAIN_TOGGLE'
          ? 'window'
          : action === 'RETURN_DESK' || action === 'WORK_FOCUS' || action === 'TIDY_DESK'
            ? 'desk'
            : action === 'BOARDROOM'
              ? 'boardroom'
              : action === 'APPROACH_PEER'
                ? 'peer'
                : 'random_floor';

    const rawPeer = typeof raw?.targetPeerId === 'string' ? raw.targetPeerId.trim() : '';
    const targetPeerId = rawPeer && validPeerIds.includes(rawPeer) ? rawPeer : validPeerIds[0] || null;
    const rawFreeU = Number(raw?.freeU);
    const rawFreeV = Number(raw?.freeV);
    const hasFreeCoords =
      raw?.freeU !== null &&
      raw?.freeU !== undefined &&
      raw?.freeV !== null &&
      raw?.freeV !== undefined &&
      Number.isFinite(rawFreeU) &&
      Number.isFinite(rawFreeV) &&
      rawFreeU > 0.1 &&
      rawFreeV > 0.1;
    const freeU = hasFreeCoords ? Math.max(0.34, Math.min(0.72, rawFreeU)) : null;
    const freeV = hasFreeCoords ? Math.max(0.42, Math.min(0.78, rawFreeV)) : null;
    const nextThinkSec = Math.max(12, Math.min(48, Math.round(Number(raw?.nextThinkSec) || 20)));
    const holdSec = Math.max(4, Math.min(20, Math.round(Number(raw?.holdSec) || 7)));
    const rawMood = String(raw?.mood || '').trim().toLowerCase();
    const mood = VALID_MOODS.has(rawMood) ? rawMood : 'focused';
    const rawArea = String(raw?.projectArea || '').trim().toLowerCase();
    const projectArea = VALID_PROJECT_AREAS.has(rawArea)
      ? rawArea
      : action === 'COFFEE' || action === 'TIDY_DESK'
        ? 'break'
        : action === 'WINDOW' || action === 'CURTAIN_TOGGLE'
          ? 'infra'
          : 'codebase';
    const targetRef = cleanText(raw?.targetRef || '', 96) || null;
    const thought = cleanText(raw?.thought || '스스로 다음 행동을 결정함', 110);
    const meaningKo = cleanText(raw?.meaningKo || thought, 110);

    return {
      action,
      targetZone: !options.isReply && targetZone === 'peer' ? 'random_floor' : targetZone,
      targetPeerId: options.isReply && (action === 'APPROACH_PEER' || action === 'REPLY_PEER') ? targetPeerId : null,
      freeU,
      freeV,
      holdSec,
      mood,
      projectArea,
      targetRef,
      meaningKo,
      // Silent free will: autonomous ticks never emit spoken chatter bubbles
      speech: options.isReply ? cleanText(raw?.speech || '', 58) : '',
      thought,
      nextThinkSec,
    };
  }

  /** @param {any} params */
  async function thinkForAgent({
    tenantId,
    agentId,
    brandName = 'iNVTRY',
    roomId = 'exec-suite',
    solarHour = 14,
    weather = 'clear',
    curtainsClosed = false,
    selfState = {},
    peers = [],
    recentEvents = [],
    integrations = {},
    projectSnapshot = null,
    incomingPeerMessage = null,
    overrideModelId = null,
    geminiClient = null,
  }) {
    const profiles = getProfiles(tenantId);
    const profile = profiles[agentId] || updateProfile(tenantId, agentId, {});
    const modelId = overrideModelId ? sanitizeBrainModelId(overrideModelId, profile.modelId) : profile.modelId;
    const memory = getMemory(tenantId, agentId);
    const validPeerIds = (Array.isArray(peers) ? peers : [])
      .map((p) => String(p?.id || ''))
      .filter((id) => id && id !== agentId);

    const ai = resolveServerGenAiClient(geminiClient);
    if (!ai) {
      return {
        ok: false,
        code: 'GEMINI_API_KEY_MISSING',
        modelId,
        error: '서버 GEMINI_API_KEY가 설정되지 않았습니다.',
        memory,
      };
    }

    if (!checkRateLimit(tenantId)) {
      return {
        ok: false,
        code: 'BRAIN_RATE_LIMITED',
        modelId,
        error: '분당 자율 사고 호출 한도에 도달했습니다. 잠시 후 자동 재개됩니다.',
        memory,
      };
    }

    const peerSummary = (Array.isArray(peers) ? peers : [])
      .map(
        (p) =>
          `${p.nickname}(${p.role}, room=${p.roomId}, act=${p.activity}, pos=(${Number(p.u || 0.5).toFixed(2)},${Number(p.v || 0.5).toFixed(2)}))`
      )
      .join('; ');
    // What an agent decides on its own is public, so it never recalls a private room.
    const memSummary = getMemory(tenantId, agentId, { publicOnly: true })
      .slice(0, 6)
      .map((m) => `[${m.action}${m.targetZone ? `@${m.targetZone}` : ''}] ${m.thought || m.speech}`)
      .join(' | ');
    const eventSummary = (Array.isArray(recentEvents) ? recentEvents : [])
      .slice(0, 4)
      .map((e) => `${e.sourceApp || 'hq'}: ${cleanText(e.title || '', 55)}`)
      .join(' / ');
    const infraSummary = Object.values(integrations || {})
      .slice(0, 4)
      .map((i) => `${i?.id}:${i?.metric || i?.status}`)
      .join(', ');
    const drivesSummary = [
      typeof selfState.workIntensity === 'number' ? `집중도=${Math.round(selfState.workIntensity)}%` : null,
      typeof selfState.caffeineNeed === 'number' ? `카페인욕구=${Math.round(selfState.caffeineNeed)}%` : null,
      typeof selfState.fatigue === 'number' ? `피로도=${Math.round(selfState.fatigue)}%` : null,
      selfState.deskState ? `책상=${selfState.deskState}` : null,
      typeof selfState.hasCoffeeOnDesk === 'boolean' ? `커피잔=${selfState.hasCoffeeOnDesk ? '있음' : '없음'}` : null,
    ]
      .filter(Boolean)
      .join(', ');

    const roleFocus = projectSnapshot?.executiveFocus?.[agentId] || null;
    const recentFilesList = (projectSnapshot?.workspace?.recentFiles || [])
      .slice(0, 5)
      .map((f) => f.path)
      .join(', ');
    const p0SecretKeys = (projectSnapshot?.secrets?.pendingP0Items || [])
      .slice(0, 4)
      .map((s) => s.key)
      .join(', ');
    const projectContextBlock = projectSnapshot?.linked === false
      ? unlinkedProjectBlock(projectSnapshot, roleFocus)
      : projectSnapshot
      ? [
          `[실제 프로젝트 라이브 현황: ${projectSnapshot.project?.name || 'ainventory'} v${projectSnapshot.project?.version || '0.1.0'}]`,
          `- 내 담당 핵심 실무 요약: ${roleFocus?.briefKo || '전사 운영 점검'}`,
          `- 최근 수정된 실제 파일: ${recentFilesList || '없음'}`,
          `- 운영 시크릿 체크리스트(docs/PRODUCTION_SECRETS_CHECKLIST.json): ${projectSnapshot.secrets?.available ? `준비율 ${projectSnapshot.secrets.readinessPct}%, P0 미등록 ${projectSnapshot.secrets.pendingP0Count}건 (${p0SecretKeys || noSecretNames(projectSnapshot)})` : '읽지 못함'}`,
          `- Google Stitch(.stitch/metadata.json): 스크린 ${projectSnapshot.stitch?.screenCount ?? 0}개, DESIGN.md=${projectSnapshot.stitch?.hasDesignMd ? '존재' : '없음'}, UPM 플로우 ${projectSnapshot.upm?.flowCount ?? 0}개`,
          `- 실시간 운영 큐: 결재 대기 ${projectSnapshot.liveOps?.pendingApprovalsCount ?? 0}건, Antigravity 명령 큐 ${projectSnapshot.liveOps?.pendingCommandsCount ?? 0}건, CBT 오픈 ${projectSnapshot.cbt?.available ? projectSnapshot.cbt.openCount : '–'}건`,
        ].join('\n')
      : '';

    const isReply = Boolean(incomingPeerMessage?.text);
    const userPrompt = isReply
      ? [
          `동료 ${incomingPeerMessage.fromNickname || incomingPeerMessage.fromAgentId}님이 방금 말을 건넸습니다:`,
          `"${cleanText(incomingPeerMessage.text, 120)}"`,
          `현재 방=${roomId}, 시각=${Math.floor(solarHour)}시, 날씨=${weather}.`,
          `최근 내 기억: ${memSummary || '없음'}.`,
          `action은 "REPLY_PEER"로 응답하고, 간결한 한국어 대답(1문장, 48자 이내)을 작성하세요.`,
        ].join('\n')
      : [
          `당신은 ${brandName} 사옥에서 실제 프로젝트를 운영하며 의미 있는 동작으로 움직이는 ${profile.name} (${profile.nickname}, ${profile.role})입니다.`,
          `성격과 성향: ${profile.personaPrompt}`,
          `현재 환경: 방=${roomId}, 시각=${Math.floor(solarHour)}시, 날씨=${weather}, 커튼=${curtainsClosed ? '닫힘' : '열림'}.`,
          `내 상태: activity=${selfState.activity || 'SEATED'}, position=(${Number(selfState.u || 0.5).toFixed(2)}, ${Number(selfState.v || 0.5).toFixed(2)}), ${drivesSummary || '평상시'}.`,
          `주변 동료 위치(참고용, 말 걸지 말 것): ${peerSummary || '없음'}.`,
          `최근 사옥 상황: ${eventSummary || '평온함'}.`,
          `6대 인프라 지표: ${infraSummary || '정상'}.`,
          projectContextBlock,
          `최근 내 선택 기억(같은 행동 연속 반복 금지): ${memSummary || '방금 출근'}.`,
          `의미 있는 동작 원칙 (대표님이 실시간으로 당신의 움직임 이유를 모니터링합니다):`,
          `- 동료에게 말을 걸지 마세요. speech는 반드시 빈 문자열("")로 두세요.`,
          `- 모든 물리적 움직임(action)은 위 [실제 프로젝트 라이브 현황]의 구체적인 파일·지표·이슈와 연결된 의미 있는 행동이어야 합니다:`,
          `  * WORK_FOCUS / RETURN_DESK: 책상에서 실제 최근 수정 파일, P0 시크릿, CBT, PR/CI, Stitch 문서를 집중 분석·작업.`,
          `  * BOARDROOM: 노트북을 들고 대회의실로 이동해 P0 미등록 시크릿·오픈 결재·배포 준비·아키텍처 심층 검토.`,
          `  * WINDOW / CURTAIN_TOGGLE: 창가로 이동해 Cloudflare Edge / GCP 서버 / 라이브 도메인(ainvtry.com) 상태 및 환경 조도 점검.`,
          `  * FREE_ROAM: 로고월(.stitch/DESIGN.md 브랜드 정합성 점검)이나 라운지로 이동하며 구조·전략 정리 (freeU 0.36~0.70, freeV 0.45~0.76 지정).`,
          `  * COFFEE / TIDY_DESK: 집중 업무 사이 짧은 리프레시 및 책상 정돈 (피로도/카페인 욕구가 높을 때만 선택).`,
          `- projectArea는 github, secrets, cbt, stitch, infra, codebase, commands, approvals, break 중 하나를 선택하세요.`,
          `- targetRef에는 실제로 확인 중인 파일 경로(예: docs/PRODUCTION_SECRETS_CHECKLIST.json, .stitch/DESIGN.md, 또는 최근 수정 파일 경로)나 실지표(예: Cloudflare Edge, GitHub PR/CI)를 정확히 적으세요.`,
          `- meaningKo는 대표님이 모니터에서 한눈에 이해할 수 있게 "왜 지금 이 동작을 하는지" 구체적으로 1문장(한국어, 최대 80자)으로 작성하세요.`,
          `- thought는 1인칭 내면 의지(한국어, 최대 65자)로 적으세요.`,
        ].join('\n');

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: isReply
            ? 'Use REPLY_PEER.'
            : 'One of FREE_ROAM, WORK_FOCUS, RETURN_DESK, COFFEE, WINDOW, BOARDROOM, CURTAIN_TOGGLE, TIDY_DESK',
        },
        targetZone: {
          type: Type.STRING,
          description:
            'One of random_floor, window, plant_corner, logo_wall, center_lounge, foyer, espresso, desk, boardroom',
        },
        projectArea: {
          type: Type.STRING,
          description: 'One of github, secrets, cbt, stitch, infra, codebase, commands, approvals, break',
        },
        targetRef: {
          type: Type.STRING,
          description: 'Exact real project file path or live telemetry target being worked on (e.g. docs/PRODUCTION_SECRETS_CHECKLIST.json, server/officePlatformRouter.js, .stitch/DESIGN.md, Cloudflare Edge).',
        },
        meaningKo: {
          type: Type.STRING,
          description: 'Clear 1-line Korean monitoring description explaining WHY this physical movement/action is happening for the real project (max 80 chars).',
        },
        freeU: {
          type: Type.NUMBER,
          description: 'Desired walkable floor X coordinate (0.36..0.70) when choosing FREE_ROAM, else 0.',
        },
        freeV: {
          type: Type.NUMBER,
          description: 'Desired walkable floor Y coordinate (0.45..0.76) when choosing FREE_ROAM, else 0.',
        },
        holdSec: {
          type: Type.INTEGER,
          description: 'How many seconds to linger at the chosen spot or focus state (4..18).',
        },
        mood: {
          type: Type.STRING,
          description: 'One of focused, curious, reflective, energized, unwinding.',
        },
        targetPeerId: {
          type: Type.STRING,
          description: isReply ? 'Peer agentId being replied to.' : 'Empty string.',
        },
        speech: {
          type: Type.STRING,
          description: isReply
            ? 'Short Korean reply (max 48 chars).'
            : 'Always empty string "" for silent autonomous free will.',
        },
        thought: {
          type: Type.STRING,
          description: 'Concise inner intention in Korean explaining this self-directed choice (max 65 chars).',
        },
        nextThinkSec: {
          type: Type.INTEGER,
          description: 'Seconds until this executive independently re-evaluates their own will (12..36).',
        },
      },
      required: [
        'action',
        'targetZone',
        'projectArea',
        'targetRef',
        'meaningKo',
        'freeU',
        'freeV',
        'holdSec',
        'mood',
        'speech',
        'thought',
        'nextThinkSec',
      ],
    };

    const cloudModelId = resolveCloudGeminiModel(modelId, agentId);
    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model: cloudModelId,
          contents: userPrompt,
          config: {
            systemInstruction: isReply
              ? 'You control one AI executive replying concisely in JSON matching the schema.'
              : 'You are the silent autonomous free will of one AI executive in a quiet, living 2.5D studio office. Never initiate conversations or output spoken lines (keep speech empty ""). Choose diverse, self-motivated physical actions, moods, dwell times, and exact floor coordinates strictly in JSON matching the schema.',
            responseMimeType: 'application/json',
            responseSchema,
          },
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('BRAIN_THINK_TIMEOUT')), BRAIN_TIMEOUT_MS)),
      ]);

      recordGeminiUsage({ feature: 'hq_agent_brain', model: cloudModelId, response });
      const rawText = String(response?.text || '').trim();
      const parsed = JSON.parse(rawText || '{}');
      const decision = normalizeBrainDecision(parsed, validPeerIds, { isReply });
      const updatedMemory = pushMemory(tenantId, agentId, decision);

      return {
        ok: true,
        mode: 'gemini-live',
        modelId: cloudModelId,
        assignedEngine: modelId,
        agentId,
        decision,
        memory: updatedMemory,
      };
    } catch (err) {
      return {
        ok: false,
        code: 'GEMINI_BRAIN_ERROR',
        modelId: cloudModelId,
        agentId,
        error: cleanText(err?.message || '자율 모델 호출 중 오류가 발생했습니다.', 160),
        memory,
      };
    }
  }

  /** @param {any} params */
  async function replyInAinTalk({
    tenantId,
    roomId = 'all-hands',
    agentId = 'exec-ceo',
    brandName = 'iNVTRY',
    userMessage = '',
    recentRoomMessages = [],
    integrations = {},
    projectSnapshot = null,
    recentActivity = [],
    lang = 'ko',
    overrideModelId = null,
    geminiClient = null,
  }) {
    const profiles = getProfiles(tenantId);
    const profile = profiles[agentId] || updateProfile(tenantId, agentId, {});
    const modelId = overrideModelId ? sanitizeBrainModelId(overrideModelId, profile.modelId) : profile.modelId;
    const memory = getMemory(tenantId, agentId, { publicOnly: !AIN_TALK_PRIVATE_SET.has(roomId) });

    const ai = resolveServerGenAiClient(geminiClient);
    if (!ai) {
      return {
        ok: false,
        code: 'GEMINI_API_KEY_MISSING',
        modelId,
        error: '서버 GEMINI_API_KEY가 설정되지 않았습니다.',
      };
    }

    if (!checkRateLimit(tenantId)) {
      return {
        ok: false,
        code: 'BRAIN_RATE_LIMITED',
        modelId,
        error: '잠시 요청이 몰렸습니다. 몇 초 뒤 다시 말씀해 주세요.',
      };
    }

    const memSummary = memory
      .slice(0, 6)
      .map(
        (m) =>
          `[${m.action}${m.targetZone ? `@${m.targetZone}` : ''}${m.targetRef ? ` · ${m.targetRef}` : ''}] ${m.meaningKo || m.thought}`
      )
      .join(' | ');
    const historySummary = (Array.isArray(recentRoomMessages) ? recentRoomMessages : [])
      .slice(-8)
      .map((m) => `${m.senderName || m.senderId}(${m.senderRoleKo || ''}): ${cleanText(m.bodyKo || m.bodyEn || '', 160)}`)
      .join('\n');
    const infraSummary = Object.values(integrations || {})
      .slice(0, 6)
      .map((i) => `${i?.labelKo || i?.id}: ${i?.metric || i?.status} (${i?.summary || ''})`)
      .join(' | ');

    const recentFilesSummary = (projectSnapshot?.workspace?.recentFiles || [])
      .slice(0, 6)
      .map((f) => `${f.path} (${f.sizeKb}KB)`)
      .join(', ');
    const p0SecretList = (projectSnapshot?.secrets?.pendingP0Items || [])
      .slice(0, 6)
      .map((s) => `${s.key}[${s.category}]`)
      .join(', ');
    const activitySummary = (Array.isArray(recentActivity) ? recentActivity : [])
      .slice(0, 6)
      .map((a) => `${a.agentName}(${a.action}): ${cleanText(a.meaningKo || '', 70)} [${a.targetRef || a.projectArea || ''}]`)
      .join('\n');

    const projectBlock = projectSnapshot?.linked === false
      ? `\n${unlinkedProjectBlock(projectSnapshot, projectSnapshot.executiveFocus?.[agentId])}`
      : projectSnapshot
      ? [
          `\n[실제 프로젝트 실시간 데이터: ${projectSnapshot.project?.name || 'ainventory'} v${projectSnapshot.project?.version || '0.1.0'}]`,
          `- 워크스페이스 추적 파일: 총 ${projectSnapshot.workspace?.totalTrackedFiles ?? 0}개 (src ${projectSnapshot.workspace?.fileCounts?.src ?? 0}, server ${projectSnapshot.workspace?.fileCounts?.server ?? 0}, tests ${projectSnapshot.workspace?.fileCounts?.tests ?? 0})`,
          `- 최근 수정 파일 Top 6: ${recentFilesSummary || '없음'}`,
          `- 운영 시크릿 체크리스트(docs/PRODUCTION_SECRETS_CHECKLIST.json): ${projectSnapshot.secrets?.available ? `총 ${projectSnapshot.secrets.total}개 중 ${projectSnapshot.secrets.registered}개 등록 (${projectSnapshot.secrets.readinessPct}%), 미등록 P0 ${projectSnapshot.secrets.pendingP0Count}건: ${p0SecretList || noSecretNames(projectSnapshot)}` : '읽지 못함'}`,
          `- Stitch 디자인(.stitch/metadata.json): 스크린 ${projectSnapshot.stitch?.screenCount ?? 0}개, DESIGN.md=${projectSnapshot.stitch?.hasDesignMd ? 'OK' : '없음'}, UPM 플로우 ${projectSnapshot.upm?.flowCount ?? 0}개`,
          `- 실시간 운영 현황: 결재 대기 ${projectSnapshot.liveOps?.pendingApprovalsCount ?? 0}건, 명령 큐 ${projectSnapshot.liveOps?.pendingCommandsCount ?? 0}건, CBT 오픈 ${projectSnapshot.cbt?.available ? projectSnapshot.cbt.openCount : '–'}건`,
        ].join('\n')
      : '';

    const prompt = [
      `당신은 ${brandName} 사옥에서 실제 프로젝트를 운영하는 ${profile.name} (${profile.nickname}, ${profile.role})입니다.`,
      `성향 및 역할: ${profile.personaPrompt}`,
      `현재 사내 메신저 AIN Talk "${roomId}" 대화방에서 의장님(대표님)과 직접 대화 중입니다.`,
      `나의 최근 사옥 내 행동 및 의미 기억: ${memSummary || '방금 자리에 착석해 실무 확인 중'}.`,
      `6대 실전 인프라 현황: ${infraSummary || '정상 가동 중'}.`,
      projectBlock,
      activitySummary ? `\n[임원진 최근 실시간 동작 모니터 로그]\n${activitySummary}` : '',
      historySummary ? `\n[최근 방 대화]\n${historySummary}` : '',
      `\n[의장님 최신 메시지]\n${cleanText(userMessage, 800)}`,
      `\n응답 및 사옥 연동 규칙:`,
      `- 실제 프로젝트 수치·파일명·시크릿 키명·인프라 지표를 근거로 간결하고 정확하게 1~3문장으로 답하세요. (절대 없는 파일이나 가짜 숫자를 지어내지 마세요.)`,
      `- 의장님이 특정 점검·이동·작업 지시를 내리면 moveAction에 실제 사옥 이동 동작(WORK_FOCUS, BOARDROOM, WINDOW, COFFEE, FREE_ROAM, RETURN_DESK)을 지정하고, 단순 안부면 NONE으로 두세요.`,
      `- moveAction이 NONE이 아니면 projectArea, targetRef(실제 파일 경로 또는 인프라 항목), meaningKo(대표님 모니터에 표시될 동작 이유 1줄)를 채우세요.`,
      `- 의장님이 실제 코드 수정·배포·점검 작업을 실행 큐에 넣어달라고 지시한 경우에만 enqueueCommand에 Antigravity/로컬 에이전트가 수행할 구체적 지시문(1문장)을 적고, 아니면 빈 문자열("")로 두세요.`,
      `- 마크다운 헤딩(#) 없이 깔끔한 메신저 문체로 replyKo, replyEn을 JSON 스키마에 맞춰 반환하세요.`,
    ].join('\n');

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        replyKo: {
          type: Type.STRING,
          description: 'Natural concise Korean messenger reply grounded in real project data (1-3 sentences).',
        },
        replyEn: {
          type: Type.STRING,
          description: 'Natural concise English messenger reply grounded in real project data (1-3 sentences).',
        },
        moveAction: {
          type: Type.STRING,
          description:
            'Physical movement to perform in the 2.5D office right now: NONE, WORK_FOCUS, BOARDROOM, WINDOW, COFFEE, FREE_ROAM, or RETURN_DESK.',
        },
        projectArea: {
          type: Type.STRING,
          description: 'One of github, secrets, cbt, stitch, infra, codebase, commands, approvals, break.',
        },
        targetRef: {
          type: Type.STRING,
          description: 'Real project file path or live telemetry item referenced (empty string if none).',
        },
        meaningKo: {
          type: Type.STRING,
          description: '1-line Korean explanation shown in the Live Movement Monitor for this action (max 80 chars).',
        },
        enqueueCommand: {
          type: Type.STRING,
          description: 'Optional concrete directive to push into the Antigravity/MCP real command queue, or empty string "".',
        },
      },
      required: ['replyKo', 'replyEn', 'moveAction', 'projectArea', 'targetRef', 'meaningKo', 'enqueueCommand'],
    };

    const cloudModelId = resolveCloudGeminiModel(modelId, agentId);
    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model: cloudModelId,
          contents: prompt,
          config: {
            systemInstruction:
              'You are an executive AI operator inside AIN Talk connected to the real Ainventory codebase and live infrastructure. Answer strictly from the provided real project telemetry without inventing files or metrics, and trigger meaningful 2.5D office actions when the Chairman gives a task or asks for an inspection. Respond strictly in JSON matching the schema.',
            responseMimeType: 'application/json',
            responseSchema,
          },
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('AIN_TALK_TIMEOUT')), 11_000)),
      ]);

      recordGeminiUsage({ feature: 'hq_ain_talk', model: cloudModelId, response });
      const rawText = String(response?.text || '').trim();
      const parsed = JSON.parse(rawText || '{}');
      const replyKo = cleanText(parsed?.replyKo || '', 500);
      const replyEn = cleanText(parsed?.replyEn || '', 500);
      if (!replyKo && !replyEn) {
        return {
          ok: false,
          code: 'EMPTY_AI_REPLY',
          modelId: cloudModelId,
          error: 'AI 응답이 비어 있습니다. 다시 시도해 주세요.',
        };
      }

      const rawMove = String(parsed?.moveAction || 'NONE').trim().toUpperCase();
      const moveAction = VALID_DIRECTIVE_MOVES.has(rawMove) ? rawMove : 'NONE';
      const rawArea = String(parsed?.projectArea || '').trim().toLowerCase();
      const projectArea = VALID_PROJECT_AREAS.has(rawArea) ? rawArea : 'codebase';
      const targetRef = cleanText(parsed?.targetRef || '', 96) || null;
      const meaningKo = cleanText(parsed?.meaningKo || '', 110) || `AIN Talk(${roomId}) 지시 응답 및 실무 확인`;
      const enqueueCommand = cleanText(parsed?.enqueueCommand || '', 220) || null;

      pushMemory(tenantId, agentId, {
        action: moveAction !== 'NONE' ? moveAction : 'AIN_TALK_REPLY',
        targetZone: roomId,
        projectArea,
        targetRef,
        meaningKo,
        thought: meaningKo,
        speech: '',
      });

      return {
        ok: true,
        modelId: cloudModelId,
        assignedEngine: modelId,
        agentId,
        responder: {
          id: profile.agentId,
          name: profile.nickname || profile.name,
          roleKo: profile.role,
        },
        replyKo: replyKo || replyEn,
        replyEn: replyEn || replyKo,
        officeDirective: {
          moveAction,
          projectArea,
          targetRef,
          meaningKo,
          enqueueCommand,
        },
        lang,
      };
    } catch (err) {
      return {
        ok: false,
        code: 'AIN_TALK_GEMINI_ERROR',
        modelId: cloudModelId,
        error: cleanText(err?.message || 'AIN Talk AI 응답 생성 중 오류가 발생했습니다.', 160),
      };
    }
  }

  return {
    getProfiles,
    hydrateProfiles,
    updateProfile,
    getMemory,
    pushMemory,
    thinkForAgent,
    replyInAinTalk,
  };
}
