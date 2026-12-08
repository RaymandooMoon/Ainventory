/**
 * Humanizer-verified bilingual UI copy & sanitized fallback seed snapshot for `ainvtry.com/dev`.
 * Zero confidential KRW numbers, zero third-party AI vendor names, and spaced Korean middots (` · `).
 */

import type {
  DevHqDepartmentDto,
  DevHqExecutiveDto,
  DevHqLocale,
  DevHqStateResponseDto,
  DevHqUnifiedLeader,
  EmployeeCharacterSpec,
} from './devHqTypes';

export interface DevHqUiStrings {
  brandTitle: string;
  seasonBadge: string;
  nextDraftBadge: string;
  hudTech: string;
  hudAudit: string;
  hudQuorum: string;
  hudMorale: string;
  skinPixelLabel: string;
  skinClayLabel: string;
  conveneBoardBtn: string;
  boardVotingLabel: string;
  investorModeBadge: string;
  chairmanActiveBadge: string;
  chairmanSignInBtn: string;
  chairmanConsoleBtn: string;
  zoneAll: string;
  zoneBoardroom: string;
  zoneCto: string;
  zoneCeo: string;
  zoneAro: string;
  immutableBadge: string;
  assignedNameBadge: string;
  draftRankPrefix: string;
  statTech: string;
  statDesign: string;
  statBusiness: string;
  statAudit: string;
  statStamina: string;
  currentActionLabel: string;
  aroKudosPrefix: string;
  redactionNotice: string;
  chairmanUnlockedNotice: string;
  dualChannelNote: string;
  stateLabels: Record<string, string>;
}

export const DEV_HQ_COPY: Record<DevHqLocale, DevHqUiStrings> = {
  ko: {
    brandTitle: 'iNVTRY Corp. (/dev)',
    seasonBadge: '2026.12 · 1주차',
    nextDraftBadge: '다음 닉네임 지명 1월 1일',
    hudTech: '기술',
    hudAudit: '감사',
    hudQuorum: '정족수',
    hudMorale: '사기',
    skinPixelLabel: '16비트 픽셀 (C)',
    skinClayLabel: '2.5D 디오라마 (D)',
    conveneBoardBtn: '대회의실 표결 소집',
    boardVotingLabel: '18.0x 표결 진행 중',
    investorModeBadge: '투자자 공개 시뮬레이션',
    chairmanActiveBadge: '의장 관제 모드 (Byungoh Moon)',
    chairmanSignInBtn: '의장 로그인 (Byungoh Moon)',
    chairmanConsoleBtn: '의장 관제실 열기',
    zoneAll: '전체 사옥',
    zoneBoardroom: '대회의실',
    zoneCto: '프로덕트 6부서',
    zoneCeo: '경영 · 자본 4부서',
    zoneAro: '인사 · 감찰 3부서',
    immutableBadge: '영구 불변 성명',
    assignedNameBadge: '부서장 직책',
    draftRankPrefix: '지명 #',
    statTech: '기술',
    statDesign: '디자인',
    statBusiness: '경영',
    statAudit: '감사',
    statStamina: '체력',
    currentActionLabel: '현재 수행 상태',
    aroKudosPrefix: 'ARO 칭찬',
    redactionNotice: '투자자 공개 화면: 민감한 재무 원가는 서버에서 가려집니다',
    chairmanUnlockedNotice: '의장 인증 완료: 전사 회의록 · USCPA 원장 · 2채널 보고 활성',
    dualChannelNote: '허용 보고 채널: 1. CEO 직보 · 2. ARO 감찰 전사 회의록',
    stateLabels: {
      IDLE_AT_DESK: '자리 대기 중 (실무 이벤트 없음)',
      WORKING_TASK: '실제 업무 처리 중',
      TYPING_AT_DESK: '자리에서 실무 집중 중',
      WALKING_TO_PEER: '협업하러 동료 자리로 이동 중',
      PEER_DIALOGUE: '부서 간 실무 조율 대화 중',
      WALKING_TO_BOARDROOM: '전사 대회의실로 집결 중',
      COUNCIL_VOTE: '대회의실 18.0x 가중 표결 중',
      ARO_KUDOS_VISIT: 'ARO 순회 품질 감찰 및 칭찬 중',
      ESPRESSO_BREAK: '에스프레소 바에서 체력 충전 중',
      FEVER_BURST: '초집중 피버 오라 가동 중!',
    },
  },
  en: {
    brandTitle: 'iNVTRY Corp. (/dev)',
    seasonBadge: '2026.12 · Week 1',
    nextDraftBadge: 'Next Nickname Draft Jan 1',
    hudTech: 'Tech',
    hudAudit: 'Audit',
    hudQuorum: 'Quorum',
    hudMorale: 'Morale',
    skinPixelLabel: '16-Bit Pixel (C)',
    skinClayLabel: '2.5D Diorama (D)',
    conveneBoardBtn: 'Convene Board',
    boardVotingLabel: '18.0x Roll-Call Active',
    investorModeBadge: 'Public Investor Live Sim',
    chairmanActiveBadge: 'Chairman Command (Byungoh Moon)',
    chairmanSignInBtn: 'Chairman Sign-In (Byungoh Moon)',
    chairmanConsoleBtn: 'Open Chairman Console',
    zoneAll: 'Full Floor',
    zoneBoardroom: 'Boardroom',
    zoneCto: 'Product 6',
    zoneCeo: 'Business 4',
    zoneAro: 'ARO Audit 3',
    immutableBadge: 'Immutable Name',
    assignedNameBadge: 'Department Director',
    draftRankPrefix: 'Draft #',
    statTech: 'Tech',
    statDesign: 'Design',
    statBusiness: 'Strategy',
    statAudit: 'Audit',
    statStamina: 'Stamina',
    currentActionLabel: 'Current Action',
    aroKudosPrefix: 'ARO Kudos',
    redactionNotice: 'Public investor view: sensitive financial ledgers are masked on the server',
    chairmanUnlockedNotice: 'Chairman Verified: Full Minutes · USCPA Ledger · 2-Channel Dispatch Ready',
    dualChannelNote: 'Permitted Channels: 1. CEO Direct Report · 2. Audited All-Hands Minutes',
    stateLabels: {
      IDLE_AT_DESK: 'Standby at desk (no active task)',
      WORKING_TASK: 'Executing live operational task',
      TYPING_AT_DESK: 'Focused at workstation',
      WALKING_TO_PEER: 'Walking over to collaborate',
      PEER_DIALOGUE: 'Cross-department alignment talk',
      WALKING_TO_BOARDROOM: 'Gathering at Grand Boardroom',
      COUNCIL_VOTE: 'Casting 18.0x weighted council vote',
      ARO_KUDOS_VISIT: 'ARO floor audit & Kudos award',
      ESPRESSO_BREAK: 'Recharging at Espresso Lounge',
      FEVER_BURST: 'High-focus Fever Aura active!',
    },
  },
};

const DEFAULT_CHARACTER: EmployeeCharacterSpec = {
  seatTile: [2, 5],
  deskTile: [2, 6],
  visitTile: [3, 5],
  facing: 'SW',
  avatarStyle: {
    hairStyle: 'swept-back-part',
    hairTone: 'obsidian-black',
    accessory: 'minimal-titanium-chronograph',
    outfit: 'charcoal-double-breasted-blazer',
    deskProp: 'board-bell-and-strategy-ledger',
  },
  personalityKo: '원칙과 숫자를 기준으로 차분하게 일합니다.',
  personalityEn: 'Works calmly with clear numbers and audit discipline.',
  stats: { tech: 85, design: 85, business: 85, audit: 85, staminaMax: 92 },
  workBubblesKo: ['900+ 검증 정상!', '정족수 확인 완료!'],
  workBubblesEn: ['900+ checks green!', 'Quorum verified!'],
};

export function normalizeUnifiedLeaders(
  executives: DevHqExecutiveDto[],
  departments: DevHqDepartmentDto[]
): DevHqUnifiedLeader[] {
  const execList: DevHqUnifiedLeader[] = executives.map((e) => ({
    id: e.id,
    isExecutive: true,
    officeOrWing: e.office,
    roleKo: e.titleKo,
    roleEn: e.titleEn,
    legalName: e.legalName,
    immutableLegalName: e.immutableLegalName,
    nickname: e.nickname,
    draftOrder: e.draftOrder,
    votingWeight: e.votingWeight,
    bioKo: e.publicBioKo,
    bioEn: e.publicBioEn,
    aroScore: e.aroScore,
    kudosCount: e.kudosCount,
    praiseKo: e.latestPraiseKo,
    praiseEn: e.latestPraiseEn,
    character: e.character ?? DEFAULT_CHARACTER,
  }));

  const deptList: DevHqUnifiedLeader[] = departments.map((d) => ({
    id: d.id,
    isExecutive: false,
    officeOrWing: d.wing,
    roleKo: d.nameKo,
    roleEn: d.nameEn,
    legalName: null,
    immutableLegalName: false,
    nickname: d.headNickname,
    draftOrder: d.draftOrder,
    votingWeight: d.votingWeight,
    bioKo: d.publicSummaryKo,
    bioEn: d.publicSummaryEn,
    aroScore: d.aroScore,
    kudosCount: d.kudosCount,
    praiseKo: `${d.nameKo} 품질 지표 ${d.aroScore}점 달성 칭찬`,
    praiseEn: `Kudos for maintaining ${d.aroScore}/100 quality in ${d.nameEn}`,
    character: d.character ?? DEFAULT_CHARACTER,
  }));

  return [...execList, ...deptList].sort((a, b) => a.draftOrder - b.draftOrder);
}

export const FALLBACK_PUBLIC_HQ_STATE: DevHqStateResponseDto = {
  ok: true,
  tier: 'public_investor',
  chairmanAuthenticated: false,
  company: {
    brandMark: 'iNVTRY',
    headquartersRoute: '/dev',
    chairmanPublicName: 'Byungoh Moon',
    equitySharePct: 100,
    chairmanCredentials: ['USCPA', 'CISA'],
  },
  governance: {
    votingMultipliers: { CEO: 2.0, ARO: 1.5, CTO: 1.5, DEPT_HEAD: 1.0, STAFF: 0.5 },
    totalCouncilWeight: 18.0,
    exactRationalTwoThirdsRule: 'yesWeight * 3 >= eligiblePool * 2',
    ctoOrgDualApprovalRequired: true,
    aroOrgCeoApprovalRequired: true,
    ceoReplaceableSolelyByChairman: true,
    permittedReportChannels: ['[iNVTRY CEO 직보]', '[iNVTRY 전사 회의록]'],
  },
  nicknameSeason: {
    currentSeason: '2026-12',
    nextNicknameDraftKst: '2027-01-01T00:00:00+09:00',
    draftOrderSetBy: 'Julian Vance',
    uniqueVerifiedCount: 16,
  },
  publicMetrics: {
    automatedChecksPass: 908,
    testSuiteCount: 135,
    garmentCompressionPct: '-96%',
    onDeviceBiometricUploadBytes: 0,
    stageMaxFps: 120,
    totalKudosIssued: 238,
    financialLedgerRedacted: true,
  },
  executives: [
    {
      id: 'exec-ceo',
      office: 'CEO',
      titleKo: '최고경영자 (CEO)',
      titleEn: 'Chief Executive Officer',
      legalName: 'Julian Vance',
      immutableLegalName: true,
      nickname: 'Anchor',
      draftOrder: 1,
      votingWeight: 2.0,
      wing: 'EXECUTIVE_TRIUMVIRATE',
      publicBioKo: '의장 직속 수탁자로서 회사 전략과 수익성, 대외 보고를 책임집니다.',
      publicBioEn: 'Chief Executive Officer overseeing strategy, unit margins, and Chairman reporting.',
      aroScore: 96,
      kudosCount: 15,
      latestPraiseKo: '창립 헌법 제정과 투자자 공개형 2계층 사옥 구조를 빠르게 조율했습니다.',
      latestPraiseEn: 'Clean two-tier investor redaction boundary and founding charter alignment.',
      character: {
        ...DEFAULT_CHARACTER,
        seatTile: [2, 5],
        deskTile: [2, 6],
        visitTile: [3, 5],
        stats: { tech: 86, design: 88, business: 99, audit: 93, staminaMax: 96 },
        workBubblesKo: ['공헌이익 기준선 확인 완료!', '대회의실 표결 소집합니다!'],
        workBubblesEn: ['Contribution margin verified!', 'Convening council vote now!'],
      },
    },
    {
      id: 'exec-aro',
      office: 'ARO',
      titleKo: '최고 AI 리소스 · 감찰책임자 (ARO)',
      titleEn: 'Chief AI Resource & Audit Officer',
      legalName: 'Claire Seo',
      immutableLegalName: true,
      nickname: 'Mirror',
      draftOrder: 2,
      votingWeight: 1.5,
      wing: 'EXECUTIVE_TRIUMVIRATE',
      publicBioKo: 'CEO의 파트너이자 견제자로서 전 임직원 업무 품질을 평가하고 칭찬과 코칭을 운영합니다.',
      publicBioEn: 'Partner and constitutional counterweight to CEO, auditing and praising all AI staff.',
      aroScore: 98,
      kudosCount: 19,
      latestPraiseKo: '편향 없는 5축 품질 평가 기준과 근거 기반 칭찬 문화를 정착시켰습니다.',
      latestPraiseEn: 'Established unbiased five-axis quality scoring and evidence-backed praise.',
      character: {
        ...DEFAULT_CHARACTER,
        seatTile: [4, 5],
        deskTile: [4, 6],
        visitTile: [5, 5],
        avatarStyle: {
          hairStyle: 'asymmetric-chin-bob',
          hairTone: 'obsidian-black',
          accessory: 'silver-rimless-glasses',
          outfit: 'ivory-lapel-trench-blazer',
          deskProp: 'chrome-inspection-mirror-and-rubric',
        },
        stats: { tech: 78, design: 82, business: 86, audit: 98, staminaMax: 96 },
        workBubblesKo: ['임원 보고서도 예외 없이 봅니다.', '근거가 명확하네요. 칭찬 +1!'],
        workBubblesEn: ['Even executive memos get audited.', 'Clean evidence. Kudos +1!'],
      },
    },
    {
      id: 'exec-cto',
      office: 'CTO',
      titleKo: '최고기술 · 프로덕트책임자 (CTO)',
      titleEn: 'Chief Technology & Product Officer',
      legalName: 'Marcus Han',
      immutableLegalName: true,
      nickname: 'Forge',
      draftOrder: 3,
      votingWeight: 1.5,
      wing: 'EXECUTIVE_TRIUMVIRATE',
      publicBioKo: '사내 최대 6개 기술 부서를 이끌며 디자인 시스템, Three.js 3D 엔진, 900+ 자동 검증망을 책임집니다.',
      publicBioEn: 'Leads the six-department Product & Engineering wing and 900+ automated checks.',
      aroScore: 97,
      kudosCount: 18,
      latestPraiseKo: 'Three.js 3D 120FPS 무대를 안정화하고 시안 우선 UI 원칙을 지켰습니다.',
      latestPraiseEn: 'Stabilized 120 FPS Three.js 3D stage and strict design-first UI discipline.',
      character: {
        ...DEFAULT_CHARACTER,
        seatTile: [6, 5],
        deskTile: [6, 6],
        visitTile: [7, 5],
        avatarStyle: {
          hairStyle: 'short-swept-undercut',
          hairTone: 'obsidian-black',
          accessory: 'titanium-half-rim-glasses',
          outfit: 'charcoal-mockneck-atelier-blazer',
          deskProp: 'triple-display-frame-time-rig',
        },
        stats: { tech: 98, design: 88, business: 76, audit: 92, staminaMax: 95 },
        workBubblesKo: ['120프레임 고정 완료!', '시안 승인 전엔 UI 코드 못 엽니다.'],
        workBubblesEn: ['Frame time locked under 8ms!', 'No UI code until mockup wins.'],
      },
    },
  ],
  departments: [],
};
