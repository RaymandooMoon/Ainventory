/**
 * Assigned Personal Desk & Self-Decoration Catalog for all 16 iNVTRY HQ Staff.
 * Each employee owns their calibrated workstation desk and places role-specific
 * personal items on it — announcing in AIN Talk exactly what they needed and why.
 */

export type DeskPropVisualKind =
  | 'mug'
  | 'plant'
  | 'lamp'
  | 'book'
  | 'duck'
  | 'trophy'
  | 'tablet'
  | 'phone-stand'
  | 'server-mini'
  | 'shield-key'
  | 'hourglass'
  | 'figurine';

export interface PersonalDeskItem {
  readonly id: string;
  readonly nameKo: string;
  readonly nameEn: string;
  readonly propKind: DeskPropVisualKind;
  readonly accentHex: string;
  readonly reasonKo: string;
  readonly reasonEn: string;
}

export interface AssignedDeskProfile {
  readonly actorId: string;
  readonly deskNameKo: string;
  readonly deskNameEn: string;
  readonly items: readonly PersonalDeskItem[];
}

export const ASSIGNED_DESK_PROFILES: Readonly<Record<string, AssignedDeskProfile>> = {
  'exec-ceo': {
    actorId: 'exec-ceo',
    deskNameKo: 'Anchor의 CEO 집무 책상',
    deskNameEn: "Anchor's CEO Executive Desk",
    items: [
      {
        id: 'ceo-espresso',
        nameKo: '에스프레소 머그',
        nameEn: 'Espresso Mug',
        propKind: 'mug',
        accentHex: '#92400E',
        reasonKo: '아침 전사 지표 브리핑 전에 따뜻하게 집중하려고 제 책상에 에스프레소 머그를 올려뒀습니다.',
        reasonEn: 'Placed an espresso mug on my desk to stay sharp for morning executive briefings.',
      },
      {
        id: 'ceo-ledger',
        nameKo: '경영 전략 노트',
        nameEn: 'Strategy Ledger',
        propKind: 'book',
        accentHex: '#18181B',
        reasonKo: '의장님 지시와 분기 우선순위를 바로 적으려고 제 책상에 경영 전략 노트를 배치했습니다.',
        reasonEn: 'Added a strategy ledger on my desk to track Chairman directives and quarterly priorities.',
      },
      {
        id: 'ceo-plant',
        nameKo: '미니 올리브 화분',
        nameEn: 'Mini Olive Plant',
        propKind: 'plant',
        accentHex: '#16A34A',
        reasonKo: '임원실 공기를 산뜻하게 유지하려고 책상 모서리에 미니 올리브 화분을 놓았습니다.',
        reasonEn: 'Added a mini olive plant on the desk corner to keep the executive suite fresh.',
      },
    ],
  },
  'exec-aro': {
    actorId: 'exec-aro',
    deskNameKo: 'Mirror의 감찰 · 평가 책상',
    deskNameEn: "Mirror's ARO Audit Desk",
    items: [
      {
        id: 'aro-hourglass',
        nameKo: '감사 모래시계',
        nameEn: 'Audit Hourglass',
        propKind: 'hourglass',
        accentHex: '#D97706',
        reasonKo: '부서별 응답 SLA를 칼같이 점검하려고 제 책상에 모래시계를 올려뒀습니다.',
        reasonEn: 'Placed an hourglass on my desk to keep departmental audit SLAs crisp.',
      },
      {
        id: 'aro-binder',
        nameKo: 'CISA 내부통제 바인더',
        nameEn: 'CISA Control Binder',
        propKind: 'book',
        accentHex: '#0F766E',
        reasonKo: '이중 보안 정책과 감사 체크리스트를 바로 펼쳐보려고 책상에 CISA 바인더를 세웠습니다.',
        reasonEn: 'Set up the CISA control binder on my desk for quick compliance reviews.',
      },
      {
        id: 'aro-kudos',
        nameKo: '칭찬(Kudos) 트로피',
        nameEn: 'Kudos Trophy',
        propKind: 'trophy',
        accentHex: '#EAB308',
        reasonKo: '잘한 직원에게 바로 칭찬 배지를 건네려고 제 책상에 Kudos 트로피를 놓았습니다.',
        reasonEn: 'Kept a Kudos trophy on my desk to celebrate standout team work right away.',
      },
    ],
  },
  'exec-cto': {
    actorId: 'exec-cto',
    deskNameKo: 'Forge의 CTO 아키텍처 책상',
    deskNameEn: "Forge's CTO Architecture Desk",
    items: [
      {
        id: 'cto-duck',
        nameKo: '러버덕 디버거',
        nameEn: 'Rubber Duck Debugger',
        propKind: 'duck',
        accentHex: '#FACC15',
        reasonKo: '복잡한 배포 장애나 아키텍처 구조를 혼자 점검할 때 필요해서 제 책상에 러버덕을 올렸습니다.',
        reasonEn: 'Put a rubber duck on my desk for rubber-ducking tricky deploys and architecture.',
      },
      {
        id: 'cto-lamp',
        nameKo: '모니터 라이트바',
        nameEn: 'Desk Task Lamp',
        propKind: 'lamp',
        accentHex: '#38BDF8',
        reasonKo: '야간 PR 리뷰할 때 눈 피로를 줄이려고 제 책상에 모니터 조명을 달았습니다.',
        reasonEn: 'Mounted a task lamp on my desk to cut eye strain during late-night PR reviews.',
      },
      {
        id: 'cto-mug',
        nameKo: '콜드브루 텀블러',
        nameEn: 'Cold Brew Tumbler',
        propKind: 'mug',
        accentHex: '#334155',
        reasonKo: '연속 빌드 돌릴 때 수분 보충이 필요해서 제 책상에 콜드브루 텀블러를 두었습니다.',
        reasonEn: 'Added a cold brew tumbler on my desk for long build and release sessions.',
      },
    ],
  },
  'dept-cto-3d-ai': {
    actorId: 'dept-cto-3d-ai',
    deskNameKo: 'Voxel의 3D 피팅 워크스테이션',
    deskNameEn: "Voxel's 3D Fitting Workstation",
    items: [
      {
        id: 'voxel-figurine',
        nameKo: '3D 미니 마네킹 피규어',
        nameEn: 'Mini 3D Mannequin Figurine',
        propKind: 'figurine',
        accentHex: '#818CF8',
        reasonKo: '21-Bone 관절 각도를 눈으로 바로 확인하고 싶어서 제 책상에 미니 3D 피규어를 세워뒀어요.',
        reasonEn: 'Put a mini 3D mannequin figurine on my desk to verify 21-bone posture angles.',
      },
      {
        id: 'voxel-tablet',
        nameKo: '스타일러스 펜 태블릿',
        nameEn: 'Stylus Pen Tablet',
        propKind: 'tablet',
        accentHex: '#6366F1',
        reasonKo: '의류 핏 메쉬와 노멀맵을 세밀하게 손보려고 제 책상에 펜 태블릿을 배치했습니다.',
        reasonEn: 'Placed a stylus tablet on my desk for fine-tuning garment fit meshes.',
      },
      {
        id: 'voxel-lamp',
        nameKo: '색온도 캘리브레이션 램프',
        nameEn: 'Color Calibration Lamp',
        propKind: 'lamp',
        accentHex: '#38BDF8',
        reasonKo: '원단 질감과 피부톤 조명을 정확히 비교하려고 제 책상에 색온도 램프를 켰어요.',
        reasonEn: 'Set up a color calibration lamp to inspect fabric shading and skin tones accurately.',
      },
    ],
  },
  'dept-cto-stitch': {
    actorId: 'dept-cto-stitch',
    deskNameKo: 'Prism의 Stitch 디자인 책상',
    deskNameEn: "Prism's Stitch Design Desk",
    items: [
      {
        id: 'prism-pantone',
        nameKo: '팬톤 컬러칩 북',
        nameEn: 'Pantone Swatch Book',
        propKind: 'book',
        accentHex: '#F59E0B',
        reasonKo: 'Apple HIG 무채색 명도 대비를 정확히 맞추려고 제 책상에 팬톤 컬러칩 북을 올려뒀어요.',
        reasonEn: 'Placed a Pantone swatch book on my desk to nail Apple HIG monochrome contrast.',
      },
      {
        id: 'prism-tablet',
        nameKo: '시안 스케치 태블릿',
        nameEn: 'UI Sketch Tablet',
        propKind: 'tablet',
        accentHex: '#FB923C',
        reasonKo: '의장님께 보여드릴 시안 2종을 빠르게 스케치하려고 제 책상에 태블릿을 두었습니다.',
        reasonEn: 'Kept a sketch tablet on my desk to iterate on 2 Stitch UI variants faster.',
      },
      {
        id: 'prism-plant',
        nameKo: '다육이 미니 화분',
        nameEn: 'Mini Succulent',
        propKind: 'plant',
        accentHex: '#22C55E',
        reasonKo: '색감 작업하다 눈을 쉬어주려고 제 책상 옆에 다육이 화분을 놓았어요.',
        reasonEn: 'Added a mini succulent on my desk to rest my eyes between layout passes.',
      },
    ],
  },
  'dept-cto-client': {
    actorId: 'dept-cto-client',
    deskNameKo: 'Canvas의 모바일 · 웹 클라이언트 책상',
    deskNameEn: "Canvas's Web & Mobile Client Desk",
    items: [
      {
        id: 'canvas-phone',
        nameKo: 'iOS · 폴더블 테스트 거치대',
        nameEn: 'iOS & Foldable Test Stand',
        propKind: 'phone-stand',
        accentHex: '#0EA5E9',
        reasonKo: '모바일 노치와 폴더블 화면을 실시간으로 확인하려고 제 책상에 테스트 폰 거치대를 세웠어요.',
        reasonEn: 'Put a dual mobile stand on my desk to test iOS notch and foldable viewports live.',
      },
      {
        id: 'canvas-mug',
        nameKo: '아이스 아메리카노 컵',
        nameEn: 'Iced Americano',
        propKind: 'mug',
        accentHex: '#475569',
        reasonKo: '60FPS 렌더링 튜닝할 때 정신을 맑게 하려고 제 책상에 아이스 아메리카노를 올려뒀습니다.',
        reasonEn: 'Kept an iced americano on my desk while tuning 60FPS client rendering.',
      },
      {
        id: 'canvas-plant',
        nameKo: '데스크 미니 선인장',
        nameEn: 'Desk Mini Cactus',
        propKind: 'plant',
        accentHex: '#10B981',
        reasonKo: '모니터 옆이 허전해서 관리하기 쉬운 미니 선인장을 제 책상에 놓았어요.',
        reasonEn: 'Placed a low-maintenance mini cactus next to my monitor.',
      },
    ],
  },
  'dept-cto-backend': {
    actorId: 'dept-cto-backend',
    deskNameKo: 'Cloud의 백엔드 · 클라우드 책상',
    deskNameEn: "Cloud's Backend & Cloud Desk",
    items: [
      {
        id: 'cloud-rack',
        nameKo: '미니 서버랙 피규어',
        nameEn: 'Mini Server Rack',
        propKind: 'server-mini',
        accentHex: '#06B6D4',
        reasonKo: 'Cloud Run 서울 리전 상태가 한눈에 들어오게 제 책상에 미니 서버랙 LED 모델을 올렸습니다.',
        reasonEn: 'Placed a mini server rack LED model on my desk to watch Cloud Run Seoul health.',
      },
      {
        id: 'cloud-mug',
        nameKo: '블랙 머그컵',
        nameEn: 'Black Coffee Mug',
        propKind: 'mug',
        accentHex: '#1E293B',
        reasonKo: 'PostgreSQL 마이그레이션 점검할 때 마시려고 제 책상에 블랙 머그컵을 챙겨뒀어요.',
        reasonEn: 'Kept a black mug on my desk during PostgreSQL schema checks.',
      },
      {
        id: 'cloud-duck',
        nameKo: 'API 디버깅 오리',
        nameEn: 'API Debug Duck',
        propKind: 'duck',
        accentHex: '#FBBF24',
        reasonKo: '비동기 웹훅 흐름을 차근차근 추적하려고 제 책상에 디버깅 오리를 세워뒀습니다.',
        reasonEn: 'Put a debug duck on my desk for tracing async webhook flows.',
      },
    ],
  },
  'dept-cto-qc': {
    actorId: 'dept-cto-qc',
    deskNameKo: 'Probe의 QC · UPM 검증 책상',
    deskNameEn: "Probe's QC & UPM Lab Desk",
    items: [
      {
        id: 'probe-trophy',
        nameKo: 'Zero-Drift PASS 배지',
        nameEn: 'Zero-Drift PASS Trophy',
        propKind: 'trophy',
        accentHex: '#10B981',
        reasonKo: 'UPM 39개 여정 100% 통과 기록을 지키겠다는 다짐으로 제 책상에 PASS 배지를 올렸습니다.',
        reasonEn: 'Displayed a PASS trophy on my desk to defend 100% UPM journey coverage.',
      },
      {
        id: 'probe-book',
        nameKo: 'E2E 시나리오 체크북',
        nameEn: 'E2E Checklist Book',
        propKind: 'book',
        accentHex: '#2563EB',
        reasonKo: '회귀 버그 케이스를 빠짐없이 기록하려고 제 책상에 테스트 체크북을 두었습니다.',
        reasonEn: 'Kept an E2E checklist book on my desk to track every regression scenario.',
      },
      {
        id: 'probe-lamp',
        nameKo: '정밀 검사 스탠드',
        nameEn: 'Inspection Desk Lamp',
        propKind: 'lamp',
        accentHex: '#34D399',
        reasonKo: '스크린샷 픽셀 단위 오류를 잡아내려고 제 책상에 밝은 스탠드를 켰어요.',
        reasonEn: 'Added a bright inspection lamp on my desk to spot subtle visual regressions.',
      },
    ],
  },
  'dept-cto-security': {
    actorId: 'dept-cto-security',
    deskNameKo: 'Aegis의 보안 · 프라이버시 책상',
    deskNameEn: "Aegis's Security & Privacy Desk",
    items: [
      {
        id: 'aegis-key',
        nameKo: '하드웨어 보안키 독',
        nameEn: 'Hardware Security Key Dock',
        propKind: 'shield-key',
        accentHex: '#10B981',
        reasonKo: 'HMAC 서명과 시크릿 무결성을 지키는 상징으로 제 책상에 하드웨어 보안키 독을 놓았습니다.',
        reasonEn: 'Placed a hardware security key dock on my desk for zero-trust key hygiene.',
      },
      {
        id: 'aegis-book',
        nameKo: 'OWASP 보안 매뉴얼',
        nameEn: 'OWASP Security Manual',
        propKind: 'book',
        accentHex: '#0F172A',
        reasonKo: '신규 API 경계 검증할 때 바로 참조하려고 제 책상에 보안 매뉴얼을 비치했습니다.',
        reasonEn: 'Kept the OWASP manual on my desk for quick API boundary audits.',
      },
      {
        id: 'aegis-mug',
        nameKo: '스테인리스 보온 컵',
        nameEn: 'Steel Insulated Mug',
        propKind: 'mug',
        accentHex: '#64748B',
        reasonKo: '보안 로그 모니터링 중에 식지 않게 제 책상에 보온 컵을 두었습니다.',
        reasonEn: 'Added an insulated steel mug for long security log monitoring shifts.',
      },
    ],
  },
  'dept-ceo-finance': {
    actorId: 'dept-ceo-finance',
    deskNameKo: 'Ledger의 재무 · 원가 책상',
    deskNameEn: "Ledger's Finance & Margin Desk",
    items: [
      {
        id: 'ledger-book',
        nameKo: 'USCPA 공헌이익 원장',
        nameEn: 'USCPA Margin Ledger',
        propKind: 'book',
        accentHex: '#15803D',
        reasonKo: '65% 공헌이익 방어선을 실시간으로 점검하려고 제 책상에 원가 원장을 펼쳐뒀습니다.',
        reasonEn: 'Kept the USCPA margin ledger open on my desk to guard the 65% target.',
      },
      {
        id: 'ledger-mug',
        nameKo: '녹차 텀블러',
        nameEn: 'Green Tea Tumbler',
        propKind: 'mug',
        accentHex: '#16A34A',
        reasonKo: '숫자 검증할 때 차분함을 유지하려고 제 책상에 녹차 텀블러를 놓았어요.',
        reasonEn: 'Placed a green tea tumbler on my desk to stay calm during ledger reconciliations.',
      },
      {
        id: 'ledger-trophy',
        nameKo: '65% 마진 방어 패',
        nameEn: '65% Margin Guard Plaque',
        propKind: 'trophy',
        accentHex: '#22C55E',
        reasonKo: '비용 누수 제로 목표를 잊지 않으려고 제 책상에 마진 방어 패를 세워뒀습니다.',
        reasonEn: 'Put a 65% margin guard plaque on my desk to keep unit economics front and center.',
      },
    ],
  },
  'dept-ceo-treasury': {
    actorId: 'dept-ceo-treasury',
    deskNameKo: 'Vault의 자금 · IR 책상',
    deskNameEn: "Vault's Treasury & IR Desk",
    items: [
      {
        id: 'vault-book',
        nameKo: 'IR 덱 마스터 바인더',
        nameEn: 'IR Deck Master Binder',
        propKind: 'book',
        accentHex: '#1D4ED8',
        reasonKo: '투자자 지표와 자금 런웨이를 바로 대조하려고 제 책상에 IR 바인더를 올렸습니다.',
        reasonEn: 'Placed the IR deck binder on my desk to cross-check runway and investor metrics.',
      },
      {
        id: 'vault-hourglass',
        nameKo: '런웨이 타이머 모래시계',
        nameEn: 'Runway Sandglass',
        propKind: 'hourglass',
        accentHex: '#F59E0B',
        reasonKo: '현금흐름 주기를 늘 의식하려고 제 책상에 작은 모래시계를 놓아두었습니다.',
        reasonEn: 'Set a sandglass on my desk as a daily reminder of cash-flow discipline.',
      },
      {
        id: 'vault-plant',
        nameKo: '행운목 미니 화분',
        nameEn: 'Lucky Bamboo Plant',
        propKind: 'plant',
        accentHex: '#16A34A',
        reasonKo: '투자 유치 좋은 기운을 담아 제 책상에 작은 행운목 화분을 배치했어요.',
        reasonEn: 'Added a mini lucky bamboo plant to bring good energy to fundraising.',
      },
    ],
  },
  'dept-ceo-marketing': {
    actorId: 'dept-ceo-marketing',
    deskNameKo: 'Spark의 마케팅 · 그로스 책상',
    deskNameEn: "Spark's Growth & Marketing Desk",
    items: [
      {
        id: 'spark-phone',
        nameKo: 'SNS 캠페인 모니터링 거치대',
        nameEn: 'Social Campaign Phone Stand',
        propKind: 'phone-stand',
        accentHex: '#F97316',
        reasonKo: '실시간 유입 지표와 캠페인 반응을 보려고 제 책상에 스마트폰 거치대를 두었어요.',
        reasonEn: 'Added a phone stand on my desk to monitor live campaign conversion.',
      },
      {
        id: 'spark-lamp',
        nameKo: '웜톤 아이디어 램프',
        nameEn: 'Warm Idea Lamp',
        propKind: 'lamp',
        accentHex: '#FB923C',
        reasonKo: '카피와 캠페인 콘셉트 떠올릴 때 분위기를 잡으려고 제 책상에 웜톤 램프를 켰습니다.',
        reasonEn: 'Turned on a warm idea lamp on my desk for brainstorming fresh campaigns.',
      },
      {
        id: 'spark-mug',
        nameKo: '오렌지 세라믹 머그',
        nameEn: 'Orange Ceramic Mug',
        propKind: 'mug',
        accentHex: '#EA580C',
        reasonKo: '팀 에너지가 올라가게 밝은 오렌지 머그컵을 제 책상에 올려뒀어요.',
        reasonEn: 'Put a bright orange mug on my desk to keep creative energy high.',
      },
    ],
  },
  'dept-ceo-sales': {
    actorId: 'dept-ceo-sales',
    deskNameKo: 'Deal의 세일즈 · 파트너십 책상',
    deskNameEn: "Deal's B2B Sales Desk",
    items: [
      {
        id: 'deal-phone',
        nameKo: '파트너 콜 거치대',
        nameEn: 'Partner Call Stand',
        propKind: 'phone-stand',
        accentHex: '#0284C7',
        reasonKo: '브랜드 제휴 미팅 연락을 바로 받으려고 제 책상에 콜 거치대를 세워뒀습니다.',
        reasonEn: 'Set up a call stand on my desk to answer brand partnership inquiries fast.',
      },
      {
        id: 'deal-trophy',
        nameKo: '파트너십 계약 트로피',
        nameEn: 'Deal Closer Trophy',
        propKind: 'trophy',
        accentHex: '#EAB308',
        reasonKo: '올해 B2B 제휴 목표를 꼭 달성하려고 제 책상에 작은 트로피를 올렸어요.',
        reasonEn: 'Placed a small trophy on my desk to stay motivated for B2B partnerships.',
      },
      {
        id: 'deal-mug',
        nameKo: '아메리카노 머그',
        nameEn: 'Americano Mug',
        propKind: 'mug',
        accentHex: '#334155',
        reasonKo: '제안서 미팅 사이에 목을 축이려고 제 책상에 머그컵을 두었습니다.',
        reasonEn: 'Kept a mug on my desk between partner pitch calls.',
      },
    ],
  },
  'dept-aro-eval': {
    actorId: 'dept-aro-eval',
    deskNameKo: 'Gauge의 성과 평가 책상',
    deskNameEn: "Gauge's Performance Eval Desk",
    items: [
      {
        id: 'gauge-book',
        nameKo: '5축 평가 루브릭 노트',
        nameEn: '5-Axis Rubric Notebook',
        propKind: 'book',
        accentHex: '#0D9488',
        reasonKo: '정확도·완결성·명확성 기준을 공정하게 적용하려고 제 책상에 평가 루브릭 노트를 뒀습니다.',
        reasonEn: 'Placed the 5-axis rubric notebook on my desk for fair quality scoring.',
      },
      {
        id: 'gauge-hourglass',
        nameKo: '리뷰 타이머',
        nameEn: 'Review Timer',
        propKind: 'hourglass',
        accentHex: '#14B8A6',
        reasonKo: '부서별 피드백을 제때 전달하려고 제 책상에 리뷰 타이머를 올렸어요.',
        reasonEn: 'Added a review timer on my desk to deliver timely feedback to every team.',
      },
      {
        id: 'gauge-plant',
        nameKo: '미니 스투키 화분',
        nameEn: 'Mini Sansevieria',
        propKind: 'plant',
        accentHex: '#10B981',
        reasonKo: '차분한 평가 분위기를 만들려고 제 책상에 미니 화분을 놓았습니다.',
        reasonEn: 'Placed a mini desk plant to keep evaluation reviews calm and objective.',
      },
    ],
  },
  'dept-aro-talent': {
    actorId: 'dept-aro-talent',
    deskNameKo: 'Bloom의 인재 · 조직문화 책상',
    deskNameEn: "Bloom's Talent & Culture Desk",
    items: [
      {
        id: 'bloom-plant',
        nameKo: '미니 허브 화분',
        nameEn: 'Mini Herb Plant',
        propKind: 'plant',
        accentHex: '#22C55E',
        reasonKo: '동료들이 상담하러 왔을 때 편안하게 느끼도록 제 책상에 미니 허브 화분을 놓았어요.',
        reasonEn: 'Added a mini herb plant so teammates feel relaxed when stopping by to chat.',
      },
      {
        id: 'bloom-mug',
        nameKo: '캐모마일 티 머그',
        nameEn: 'Chamomile Tea Mug',
        propKind: 'mug',
        accentHex: '#F59E0B',
        reasonKo: '1:1 코칭 대화할 때 따뜻하게 마시려고 제 책상에 캐모마일 티 머그를 챙겼습니다.',
        reasonEn: 'Kept a chamomile tea mug on my desk for warm 1:1 coaching chats.',
      },
      {
        id: 'bloom-trophy',
        nameKo: '이달의 칭찬 스탬프',
        nameEn: 'Monthly Kudos Stamp',
        propKind: 'trophy',
        accentHex: '#EC4899',
        reasonKo: '월간 칭찬 후보를 바로 기록하려고 제 책상에 칭찬 스탬프를 올려뒀어요.',
        reasonEn: 'Put a Kudos stamp on my desk to log monthly employee shout-outs.',
      },
    ],
  },
  'dept-aro-audit': {
    actorId: 'dept-aro-audit',
    deskNameKo: 'Gavel의 내부통제 · 회의록 책상',
    deskNameEn: "Gavel's Internal Control Desk",
    items: [
      {
        id: 'gavel-book',
        nameKo: '전사 회의록 아카이브',
        nameEn: 'Board Minutes Archive',
        propKind: 'book',
        accentHex: '#334155',
        reasonKo: '모든 의결 기록과 감사 증적을 빠짐없이 대조하려고 제 책상에 회의록 아카이브를 뒀습니다.',
        reasonEn: 'Kept the board minutes archive on my desk for complete audit traceability.',
      },
      {
        id: 'gavel-key',
        nameKo: '증적 무결성 실(Seal)',
        nameEn: 'Audit Integrity Seal',
        propKind: 'shield-key',
        accentHex: '#0F766E',
        reasonKo: '내부통제 승인 기록의 위변조를 방지하려고 제 책상에 감사 인장 키를 배치했습니다.',
        reasonEn: 'Placed an audit integrity seal on my desk for tamper-evident sign-offs.',
      },
      {
        id: 'gavel-lamp',
        nameKo: '서류 검수 램프',
        nameEn: 'Document Review Lamp',
        propKind: 'lamp',
        accentHex: '#94A3B8',
        reasonKo: '세부 조항을 꼼꼼히 읽으려고 제 책상에 서류 검수 램프를 올려뒀습니다.',
        reasonEn: 'Added a focused document lamp on my desk for careful clause reviews.',
      },
    ],
  },
};

const DESK_DECOR_STORAGE_KEY = 'devhq_assigned_desk_decor_v1';

export function getAssignedDeskProfile(actorId: string): AssignedDeskProfile {
  return (
    ASSIGNED_DESK_PROFILES[actorId] ?? {
      actorId,
      deskNameKo: '전용 워크스테이션',
      deskNameEn: 'Assigned Workstation',
      items: [],
    }
  );
}

/**
 * Loads persisted placed item IDs per employee (defaults to each employee's first 1 signature item
 * already placed so the office feels alive right away while leaving 2 items to self-decorate!).
 */
export function loadInitialDeskDecorMap(): Record<string, string[]> {
  const defaults: Record<string, string[]> = {};
  for (const [actorId, profile] of Object.entries(ASSIGNED_DESK_PROFILES)) {
    defaults[actorId] = profile.items.length > 0 ? [profile.items[0].id] : [];
  }
  try {
    if (typeof window === 'undefined') return defaults;
    const raw = window.localStorage.getItem(DESK_DECOR_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const merged: Record<string, string[]> = { ...defaults };
    for (const [actorId, profile] of Object.entries(ASSIGNED_DESK_PROFILES)) {
      const validIds = new Set(profile.items.map((i) => i.id));
      const saved = Array.isArray(parsed[actorId])
        ? (parsed[actorId] as unknown[]).filter((v): v is string => typeof v === 'string' && validIds.has(v))
        : null;
      if (saved && saved.length > 0) {
        merged[actorId] = [...new Set(saved)];
      }
    }
    return merged;
  } catch {
    return defaults;
  }
}

export function persistDeskDecorMap(map: Record<string, string[]>): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(DESK_DECOR_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage errors
  }
}
