/**
 * Core TypeScript contracts for `ainvtry.com/dev` Autonomous AI Headquarters Simulation.
 */

export type DevHqSkinMode = 'pixel-tycoon' | 'clay-diorama';
export type DevHqLocale = 'ko' | 'en';
export type DevHqCameraZone = 'ALL' | 'BOARDROOM' | 'CTO' | 'CEO' | 'ARO';
export type IsoFacing = 'SW' | 'SE' | 'NW' | 'NE';

export interface CharacterAvatarStyle {
  hairStyle: string;
  hairTone: string;
  accessory: string;
  outfit: string;
  deskProp: string;
}

export interface CharacterStats {
  tech: number;
  design: number;
  business: number;
  audit: number;
  staminaMax: number;
}

export interface EmployeeCharacterSpec {
  seatTile: [number, number];
  deskTile: [number, number];
  visitTile: [number, number];
  facing: IsoFacing;
  avatarStyle: CharacterAvatarStyle;
  personalityKo: string;
  personalityEn: string;
  stats: CharacterStats;
  workBubblesKo: string[];
  workBubblesEn: string[];
}

export interface DevHqExecutiveDto {
  id: string;
  office: 'CEO' | 'ARO' | 'CTO';
  titleKo: string;
  titleEn: string;
  legalName: string;
  immutableLegalName: boolean;
  nickname: string;
  draftOrder: number;
  votingWeight: number;
  wing: string;
  publicBioKo: string;
  publicBioEn: string;
  aroScore: number;
  kudosCount: number;
  latestPraiseKo: string;
  latestPraiseEn: string;
  character: EmployeeCharacterSpec | null;
}

export interface DevHqDepartmentDto {
  id: string;
  wing: 'CTO_WING' | 'CEO_DIRECT' | 'ARO_WING';
  reportsTo: string;
  nameKo: string;
  nameEn: string;
  headNickname: string;
  draftOrder: number;
  votingWeight: number;
  specialistCount: number;
  floorZone: string;
  publicSummaryKo: string;
  publicSummaryEn: string;
  aroScore: number;
  kudosCount: number;
  character: EmployeeCharacterSpec | null;
}

export interface DevHqUnifiedLeader {
  id: string;
  isExecutive: boolean;
  officeOrWing: string;
  roleKo: string;
  roleEn: string;
  legalName: string | null;
  immutableLegalName: boolean;
  nickname: string;
  draftOrder: number;
  votingWeight: number;
  bioKo: string;
  bioEn: string;
  aroScore: number;
  kudosCount: number;
  praiseKo: string;
  praiseEn: string;
  character: EmployeeCharacterSpec;
}

export interface DevHqGeminiSpendDto {
  month: string;
  estimated: true;
  priceTableVersion: string;
  capUsd: number;
  costUsd: number;
  pctOfCap: number;
  status: 'ok' | 'warn' | 'over';
  calls: number;
  byFeature: Array<{ feature: string; calls: number; costUsd: number }>;
  byModel: Array<{ model: string; calls: number; costUsd: number }>;
  unpricedModels: string[];
}

export interface DevHqChairmanLedgerDto {
  uscpaMarginGuardTargetPct: number;
  proMonthlyPlanNetEstimateKrw: number;
  proYearlyMonthlyEqNetEstimateKrw: number;
  freeTierDailyVtonCap: number;
  proTierMonthlyVtonCap: number;
  cbtFeedbackSummary: {
    status?: 'ok' | 'not_checked';
    totalOpen: number | null;
    p0Open: number | null;
    labelKo?: string;
    labelEn?: string;
  };
  secretsReadiness: {
    pendingTotal: number | null;
    pendingP0: number | null;
    registeredTotal: number | null;
  };
  /** Month-to-date Gemini spend (price-table estimate, not billing data). Null when unavailable. */
  geminiSpend?: DevHqGeminiSpendDto | null;
  recentChairmanCommands: Array<{
    id: number;
    command_type: string;
    target_wing: string;
    directive: string;
    report_channel: string;
    issued_by_email: string;
    email_dispatched: number;
    email_status?: string | null;
    email_status_label?: string;
    created_at: string;
  }>;
}

export interface DevHqLiveTaskDto {
  id: string;
  source:
    | 'GITHUB_ACTIONS'
    | 'GIT_COMMIT'
    | 'CHAIRMAN_DIRECTIVE'
    | 'CBT_FEEDBACK'
    | 'STITCH_MCP'
    | 'AGENT_TASK'
    | 'SUBAGENT';
  status: 'ACTIVE' | 'RECENT_COMPLETED';
  outcome: 'success' | 'failed' | 'skipped' | 'cancelled' | 'unknown' | null;
  evidence: 'measured' | 'self_reported';
  actorIds: string[];
  collaboratorId?: string | null;
  titleKo: string;
  titleEn: string;
  timestamp: string | null;
}

export interface DevHqLiveOperationsDto {
  mode: 'ACTIVE' | 'STANDBY';
  activeTaskCount: number;
  activeTasks: DevHqLiveTaskDto[];
  recentCompletedTasks: DevHqLiveTaskDto[];
  polledAt: string;
}

export interface DevHqStateResponseDto {
  ok: boolean;
  tier: 'public_investor' | 'chairman';
  chairmanAuthenticated: boolean;
  company: {
    brandMark: string;
    headquartersRoute: string;
    chairmanPublicName: string;
    equitySharePct: number;
    chairmanCredentials: string[];
  };
  governance: {
    votingMultipliers: {
      CEO: number;
      ARO: number;
      CTO: number;
      DEPT_HEAD: number;
      STAFF: number;
    };
    totalCouncilWeight: number;
    exactRationalTwoThirdsRule: string;
    ctoOrgDualApprovalRequired: boolean;
    aroOrgCeoApprovalRequired: boolean;
    ceoReplaceableSolelyByChairman: boolean;
    permittedReportChannels: string[];
  };
  nicknameSeason: {
    currentSeason: string;
    nextNicknameDraftKst: string;
    draftOrderSetBy: string;
    uniqueVerifiedCount: number;
  };
  publicMetrics: {
    automatedChecksPass: number | null;
    testSuiteCount: number | null;
    garmentCompressionPct: string;
    onDeviceBiometricUploadBytes: number;
    stageMaxFps: number;
    totalKudosIssued: number;
    financialLedgerRedacted: boolean;
  };
  executives: DevHqExecutiveDto[];
  departments: DevHqDepartmentDto[];
  liveOperations?: DevHqLiveOperationsDto;
  chairmanSession?: {
    actorEmail: string;
    authMethod: string;
  };
  chairmanLedger?: DevHqChairmanLedgerDto;
}

export interface DevHqMinutesItemDto {
  minutesId: string;
  convenedAt: string;
  sessionType: string;
  presidingOfficer: string;
  auditingOfficer: string;
  titlePublicKo?: string;
  titlePublicEn?: string;
  publicSummaryKo: string;
  publicSummaryEn: string;
  resolutionCount?: number;
  sodCompliance?: boolean | null;
  auditStatus?: string;
  auditStatusKo?: string;
  auditStatusEn?: string;
  redactedForPublic?: boolean;
  resolutions?: Array<{
    code: string;
    titleKo: string;
    titleEn?: string;
    approvalRule: string;
    result: string;
  }>;
}

export type SimActorState =
  | 'IDLE_AT_DESK'
  | 'WORKING_TASK'
  | 'TYPING_AT_DESK'
  | 'WALKING_TO_PEER'
  | 'PEER_DIALOGUE'
  | 'WALKING_TO_BOARDROOM'
  | 'COUNCIL_VOTE'
  | 'ARO_KUDOS_VISIT'
  | 'ESPRESSO_BREAK'
  | 'FEVER_BURST';

export type SimPopupKind = 'TECH' | 'DESIGN' | 'BIZ' | 'AUDIT' | 'KUDOS';

export interface TileCoord {
  tx: number;
  ty: number;
}

export interface SimActor {
  id: string;
  leader: DevHqUnifiedLeader;
  tx: number;
  ty: number;
  facing: IsoFacing;
  state: SimActorState;
  subPhase: 'APPROACHING' | 'ACTIVE' | 'RETURNING';
  path: TileCoord[];
  pathIndex: number;
  stepProgress: number;
  speedTilesPerSec: number;
  stateTimerSec: number;
  workTickTimerSec: number;
  collabCooldownSec: number;
  stamina: number;
  focus: number;
  liveKudos: number;
  targetPeerId: string | null;
  espressoSlotIndex: number;
  bubbleTextKo: string | null;
  bubbleTextEn: string | null;
  bubbleTtlSec: number;
  voteCastWeight: number;
  activeTaskId?: string | null;
  activeTaskTitleKo?: string | null;
  activeTaskTitleEn?: string | null;
}

export interface SimPopup {
  id: number;
  kind: SimPopupKind;
  label: string;
  tx: number;
  ty: number;
  ageSec: number;
  ttlSec: number;
}

export interface SimLogEntry {
  id: number;
  timeLabel: string;
  textKo: string;
  textEn: string;
  kind: SimPopupKind | 'COUNCIL' | 'CHAIRMAN';
}

export interface SimDialogueEntry {
  id: number;
  timeLabel: string;
  fromId: string;
  fromName: string;
  fromRoleKo: string;
  toId: string;
  toName: string;
  toRoleKo: string;
  messageKo: string;
  messageEn: string;
  channel: 'COLLAB' | 'COUNCIL' | 'CHAIRMAN' | 'OPS';
}

export interface BoardVoteSession {
  active: boolean;
  topicKo: string;
  topicEn: string;
  talliedWeight: number;
  totalEligibleWeight: number;
  nextVoterRank: number;
  phase: 'GATHERING' | 'VOTING' | 'PASSED' | 'IDLE';
  holdSec: number;
}

export interface OfficeSimCamera {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
}

export interface OfficeSimState {
  rngSeed: number;
  elapsedSec: number;
  speedMultiplier: 0 | 1 | 2 | 4;
  pointsTech: number | null;
  pointsDesign: number;
  pointsBiz: number;
  pointsAudit: number | null;
  moralePct: number | null;
  actors: SimActor[];
  popups: SimPopup[];
  logs: SimLogEntry[];
  dialogues: SimDialogueEntry[];
  nextPopupId: number;
  nextLogId: number;
  nextDialogueId: number;
  boardVote: BoardVoteSession;
  autoBoardTimerSec: number;
  aroPatrolTimerSec: number;
  deskDecorByActor: Record<string, string[]>;
}
