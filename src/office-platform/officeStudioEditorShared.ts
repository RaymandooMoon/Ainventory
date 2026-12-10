/** Module-level types and constants shared by the OfficeStudioEditorPage split. */
import '../dev-hq/exec-slice/execSuiteSlice.css';
import { type UVPoint } from './officePackSchema.ts';

export type EditorLayerKey =
  | 'walkable'
  | 'obstacles'
  | 'window'
  | 'agents'
  | 'spots'
  | 'screens'
  | 'astar-test';

export interface DragHandle {
  readonly kind: 'poly' | 'agent' | 'spot' | 'screen';
  readonly groupIdx: number;
  readonly ptIdx: number;
  readonly field?: 'seatUV' | 'standUV' | 'visitUV' | 'espressoUV' | 'windowCurtainUV' | 'thresholdUV' | 'outsideUV';
  readonly label: string;
  readonly uv: UVPoint;
  readonly color: string;
}

export interface PublishedTenantResult {
  readonly tenantId: string;
  readonly brandName: string;
  readonly agentCount: number;
  readonly sharePath: string;
  readonly updatedAtIso: string;
  readonly issuedCredentials: {
    readonly apiKey: string;
    readonly readToken: string;
  } | null;
}

export const STUDIO_PREVIEW_STORAGE_KEY = 'spatial_ai_hq_studio_pack_v1';

export const EXTRA_AGENT_PRESETS: readonly {
  readonly name: string;
  readonly nickname: string;
  readonly roleBadge: string;
  readonly roleKo: string;
  readonly roleEn: string;
  readonly spriteKey: 'anchor' | 'mirror' | 'forge';
}[] = [
  { name: 'Kai Chen', nickname: 'Flux', roleBadge: 'OPS', roleKo: '자율 운영 에이전트', roleEn: 'Autonomous Ops Agent', spriteKey: 'anchor' },
  { name: 'Sora Kim', nickname: 'Lumen', roleBadge: 'DATA', roleKo: '데이터·매출 분석 에이전트', roleEn: 'Data & FinOps Agent', spriteKey: 'mirror' },
  { name: 'Liam Park', nickname: 'Shield', roleBadge: 'QA', roleKo: '릴리스·품질 검증 에이전트', roleEn: 'Release QA Agent', spriteKey: 'forge' },
  { name: 'Maya Lin', nickname: 'Echo', roleBadge: 'PM', roleKo: '제품 로드맵 에이전트', roleEn: 'Product Ops Agent', spriteKey: 'mirror' },
  { name: 'Noah Cho', nickname: 'Vega', roleBadge: 'SEC', roleKo: '보안·컴플라이언스 에이전트', roleEn: 'Security Audit Agent', spriteKey: 'forge' },
  { name: 'Aria Jung', nickname: 'Atlas', roleBadge: 'IR', roleKo: '전략·IR 리포팅 에이전트', roleEn: 'Strategy & IR Agent', spriteKey: 'anchor' },
];
