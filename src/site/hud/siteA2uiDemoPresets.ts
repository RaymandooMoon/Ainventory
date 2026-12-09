/**
 * src/site/hud/siteA2uiDemoPresets.ts
 * ---------------------------------------------------------------------------
 * Wave 4 Track 4B — Zero-Cost Deterministic A2UI 1.0 Presets for the
 * Official Site (`ainvtry.com`) `02 Architecture` Live Demo Showcase (Variant B).
 *
 * Security & Performance Guarantees:
 *   - 100% client-side deterministic data (0 network calls, ₩0 LLM cost, 0ms latency)
 *   - Uses strictly verified on-disk studio assets from `STUDIO_GARMENT_ASSETS`
 *   - Zero `data:` URLs, zero external links, zero user PII
 *   - All emitted messages validate cleanly with `validateA2uiMessage()`
 */

import {
  A2UI_PROTOCOL_VERSION,
  ATELIER_CATALOG_ID,
  type A2uiAgentToRendererMessage,
  type AuthorizedGarmentSummary,
} from '../../a2ui/index.ts';
import type { AuthorizedGarmentLookup } from '../../a2ui/A2uiSurfaceRenderer.tsx';
import { STUDIO_GARMENT_ASSETS, type SiteLang } from '../siteContent.ts';

export type SiteArchDemoPresetId = 'rainy_commute' | 'store_duplicate' | 'remote_mcp';

export interface SiteArchDemoPresetMeta {
  readonly id: SiteArchDemoPresetId;
  readonly chipKo: string;
  readonly chipEn: string;
  readonly tierIndex: number; // 0..6 matching 01 Client .. 07 Governance
  readonly tierBadgeKo: string;
  readonly tierBadgeEn: string;
  readonly weatherMood: 'sunny' | 'rain' | 'wind';
  readonly cardTitleKo: string;
  readonly cardTitleEn: string;
  readonly matchBadgeKo: string;
  readonly matchBadgeEn: string;
  readonly captionKo: string;
  readonly captionEn: string;
  readonly syncToastKo: string;
  readonly syncToastEn: string;
  readonly previewGarmentIds: readonly number[];
  readonly metrics: readonly {
    readonly labelKo: string;
    readonly labelEn: string;
    readonly valueKo: string;
    readonly valueEn: string;
    readonly tone: 'low' | 'medium' | 'high' | 'neutral';
  }[];
}

export const SITE_DEMO_GARMENTS: ReadonlyArray<
  AuthorizedGarmentSummary &
    AuthorizedGarmentLookup & {
      readonly id: number;
      readonly image_url: string;
      readonly nameKo: string;
      readonly nameEn: string;
      readonly categoryKo: string;
      readonly categoryEn: string;
    }
> = Object.freeze([
  {
    id: 901,
    name: '베이지 개버딘 트렌치 코트',
    nameKo: '베이지 개버딘 트렌치 코트',
    nameEn: 'Beige Gabardine Trench Coat',
    brand: 'iNVTRY Archive',
    category: 'outer',
    categoryKo: '아우터',
    categoryEn: 'Outer',
    image_url: STUDIO_GARMENT_ASSETS.trenchWebp,
    wear_count: 12,
    rarity: { tier: 'rare' },
  },
  {
    id: 902,
    name: '크림 캐시미어 크루넥 니트',
    nameKo: '크림 캐시미어 크루넥 니트',
    nameEn: 'Cream Cashmere Crewneck Knit',
    brand: 'iNVTRY Archive',
    category: 'top',
    categoryKo: '상의',
    categoryEn: 'Top',
    image_url: STUDIO_GARMENT_ASSETS.knitWebp,
    wear_count: 19,
    rarity: { tier: 'magic' },
  },
  {
    id: 903,
    name: '차콜 울 와이드 슬랙스',
    nameKo: '차콜 울 와이드 슬랙스',
    nameEn: 'Charcoal Wool Wide Slacks',
    brand: 'iNVTRY Archive',
    category: 'bottom',
    categoryKo: '하의',
    categoryEn: 'Bottom',
    image_url: STUDIO_GARMENT_ASSETS.slacksWebp,
    wear_count: 14,
    rarity: { tier: 'magic' },
  },
  {
    id: 904,
    name: '블랙 방수 레더 로퍼',
    nameKo: '블랙 방수 레더 로퍼',
    nameEn: 'Black Waterproof Leather Loafers',
    brand: 'iNVTRY Archive',
    category: 'shoes',
    categoryKo: '슈즈',
    categoryEn: 'Shoes',
    image_url: STUDIO_GARMENT_ASSETS.loafersWebp,
    wear_count: 8,
    rarity: { tier: 'rare' },
  },
]);

export function createSiteDemoAuthorizedGarmentMap(
  lang: SiteLang
): ReadonlyMap<number, AuthorizedGarmentSummary & AuthorizedGarmentLookup> {
  const map = new Map<number, AuthorizedGarmentSummary & AuthorizedGarmentLookup>();
  for (const item of SITE_DEMO_GARMENTS) {
    map.set(item.id, {
      id: item.id,
      name: lang === 'en' ? item.nameEn : item.nameKo,
      brand: item.brand,
      category: item.category,
      image_url: item.image_url,
      wear_count: item.wear_count,
      rarity: item.rarity,
    });
  }
  return map;
}

export const SITE_ARCH_DEMO_PRESETS: readonly SiteArchDemoPresetMeta[] = Object.freeze([
  {
    id: 'rainy_commute',
    chipKo: '우천 출근 코디',
    chipEn: 'Rainy Commute',
    tierIndex: 3, // 04 iNVTRY Core
    tierBadgeKo: '04 코어 연동',
    tierBadgeEn: '04 Core Sync',
    weatherMood: 'rain',
    cardTitleKo: '우천 출근 · 14°C',
    cardTitleEn: 'Rainy Commute · 14°C',
    matchBadgeKo: '98% 조화',
    matchBadgeEn: '98% Match',
    captionKo: '발수 개버딘 트렌치와 캐시미어 이너, 울 슬랙스의 3피스 레이어링 조합',
    captionEn: 'Water-repellent trench, cashmere knit, and wool slacks layered for rain',
    syncToastKo: '3D 무대를 04 iNVTRY Core · 우천 모드로 동기화했어요.',
    syncToastEn: 'Synced 3D stage to 04 iNVTRY Core · Rain mode.',
    previewGarmentIds: [901, 902, 903],
    metrics: [
      { labelKo: '추론 비용', labelEn: 'AI Cost', valueKo: '₩0', valueEn: '₩0', tone: 'low' },
      { labelKo: '렌더 지연', labelEn: 'Latency', valueKo: '0ms', valueEn: '0ms', tone: 'neutral' },
      { labelKo: '보안 정책', labelEn: 'Security', valueKo: '3중 CSP 유지', valueEn: '3-Layer CSP', tone: 'low' },
    ],
  },
  {
    id: 'store_duplicate',
    chipKo: '매장 중복 판독',
    chipEn: 'Duplicate Check',
    tierIndex: 2, // 03 Edge & API
    tierBadgeKo: '03 엣지 연동',
    tierBadgeEn: '03 Edge Sync',
    weatherMood: 'sunny',
    cardTitleKo: '구매 전 옷장 대조 · 중복도 88%',
    cardTitleEn: 'Pre-Checkout Match · 88% Overlap',
    matchBadgeKo: '패스 권장',
    matchBadgeEn: 'Skip Advised',
    captionKo: '보유 중인 베이지 트렌치, 울 슬랙스와 색감과 실루엣이 겹치는 후보를 결제 전에 바로 확인해요',
    captionEn: 'Highlights color and silhouette overlap with owned garments before checkout',
    syncToastKo: '3D 무대를 03 엣지 API · 중복 판독 계층으로 동기화했어요.',
    syncToastEn: 'Synced 3D stage to 03 Edge API · Duplicate Check tier.',
    previewGarmentIds: [901, 903, 904],
    metrics: [
      { labelKo: '최대 중복도', labelEn: 'Max Overlap', valueKo: '88%', valueEn: '88%', tone: 'high' },
      { labelKo: '패스 보너스', labelEn: 'Skip Bonus', valueKo: '+35 XP', valueEn: '+35 XP', tone: 'low' },
      { labelKo: '추론 비용', labelEn: 'AI Cost', valueKo: '₩0', valueEn: '₩0', tone: 'low' },
    ],
  },
  {
    id: 'remote_mcp',
    chipKo: '외부 AI 연결',
    chipEn: 'Remote MCP',
    tierIndex: 5, // 06 External AI & MCP
    tierBadgeKo: '06 MCP 연동',
    tierBadgeEn: '06 MCP Sync',
    weatherMood: 'wind',
    cardTitleKo: 'ChatGPT · Claude 원격 옷장 브리지',
    cardTitleEn: 'ChatGPT · Claude Remote Closet Bridge',
    matchBadgeKo: 'OAuth 2.1',
    matchBadgeEn: 'OAuth 2.1',
    captionKo: 'PKCE 인증과 15분 만료 서명 URL로 외부 AI에서도 내 옷장 카드를 안전하게 띄워요',
    captionEn: 'OAuth 2.1 PKCE and 15-minute signed URLs stream owned wardrobe cards safely',
    syncToastKo: '3D 무대를 06 외부 AI · 원격 MCP 브리지 계층으로 동기화했어요.',
    syncToastEn: 'Synced 3D stage to 06 External AI · Remote MCP tier.',
    previewGarmentIds: [901, 902, 904],
    metrics: [
      { labelKo: '서명 URL', labelEn: 'Signed URL', valueKo: '15분 만료', valueEn: '15m TTL', tone: 'low' },
      { labelKo: '권한 스코프', labelEn: 'OAuth Scope', valueKo: '2종 분리', valueEn: '2 Scopes', tone: 'neutral' },
      { labelKo: '추론 비용', labelEn: 'AI Cost', valueKo: '₩0', valueEn: '₩0', tone: 'low' },
    ],
  },
]);

export function getSiteArchDemoPreset(id: SiteArchDemoPresetId): SiteArchDemoPresetMeta {
  return SITE_ARCH_DEMO_PRESETS.find((p) => p.id === id) ?? SITE_ARCH_DEMO_PRESETS[0];
}

export function buildSiteArchDemoA2uiMessages(
  presetId: SiteArchDemoPresetId,
  lang: SiteLang
): A2uiAgentToRendererMessage[] {
  const isEn = lang === 'en';
  const preset = getSiteArchDemoPreset(presetId);

  if (preset.id === 'store_duplicate') {
    return [
      {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: `site_arch_demo_${preset.id}`,
          catalogId: ATELIER_CATALOG_ID,
          sendDataModel: true,
          components: [
            { id: 'root', component: 'Column', gap: 'sm', children: ['demo_verdict'] },
            {
              id: 'demo_verdict',
              component: 'DuplicateVerdictCard',
              kicker: { '@path': '/verdict/kicker' },
              verdictTone: { '@path': '/verdict/tone' },
              verdictBadge: { '@path': '/verdict/badge' },
              headline: { '@path': '/verdict/headline' },
              metrics: { '@path': '/verdict/metrics' },
              topSimilarGarmentId: { '@path': '/verdict/topSimilarGarmentId' },
              candidateName: { '@path': '/verdict/candidateName' },
              category: { '@path': '/verdict/category' },
              subcategory: { '@path': '/verdict/subcategory' },
              colorName: { '@path': '/verdict/colorName' },
              colorHex: { '@path': '/verdict/colorHex' },
              estimatedSavingKrw: { '@path': '/verdict/estimatedSavingKrw' },
              passed: { '@path': '/verdict/passed' },
              primaryAction: {
                label: isEn ? 'Pass & Log ₩249,000 Saved' : '패스하고 ₩249,000 절약 기록',
              },
              secondaryAction: {
                label: isEn ? 'Compare Owned' : '보유 옷 대조',
              },
            },
          ],
          dataModel: {
            verdict: {
              kicker: isEn ? 'Pre-Checkout Overlap' : '매장 중복 판독',
              tone: 'skip',
              badge: isEn ? '88% Overlap · Skip' : '88% 유사 · 패스 권장',
              headline: isEn
                ? 'Matches your owned Beige Gabardine Trench (#901)'
                : '이미 보유한 베이지 개버딘 트렌치(#901)와 88% 겹쳐요',
              metrics: [
                { label: isEn ? 'Similarity' : '유사도', value: '88%' },
                { label: isEn ? 'Owned Matches' : '보유 유사 벌수', value: isEn ? '2 pcs' : '2벌' },
                { label: isEn ? 'Est. Savings' : '예상 절약', value: '₩249,000' },
              ],
              candidateName: isEn ? 'Sand Cotton Trench Coat' : '샌드 코튼 트렌치 코트',
              category: 'outer',
              subcategory: 'coat',
              colorName: isEn ? 'Beige' : '베이지',
              colorHex: '#CBB89D',
              estimatedSavingKrw: 249000,
              topSimilarGarmentId: 901,
              passed: false,
            },
          },
          '@metadata': {
            surfaceKind: 'site_architecture_demo',
            tierIndex: preset.tierIndex,
            llmCostKrw: 0,
          },
        },
      },
    ];
  }

  if (preset.id === 'remote_mcp') {
    return [
      {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: `site_arch_demo_${preset.id}`,
          catalogId: ATELIER_CATALOG_ID,
          sendDataModel: true,
          components: [
            { id: 'root', component: 'Column', gap: 'sm', children: ['mcp_checklist'] },
            {
              id: 'mcp_checklist',
              component: 'ChecklistGroup',
              compact: true,
              title: { '@path': '/title' },
              items: { '@path': '/items' },
            },
          ],
          dataModel: {
            title: isEn ? 'Remote MCP Security & Schema Checks' : '원격 MCP 보안 · 스키마 검증 항목',
            items: [
              {
                key: 'mcp_oauth_pkce',
                label: isEn ? 'OAuth 2.1 + PKCE S256 & rotating refresh tokens' : 'OAuth 2.1 + PKCE S256 및 회전 리프레시 토큰',
                caption: isEn ? 'Scoped to closet:read / closet:style' : 'closet:read · closet:style 최소 권한 분리',
                checked: true,
              },
              {
                key: 'mcp_signed_url',
                label: isEn ? '15-minute GCS Zone B V4 Signed garment thumbnails' : '15분 만료 GCS V4 서명 URL 의류 썸네일 발급',
                caption: isEn ? 'Raw cookie-gated /uploads/ never exposed externally' : '비공개 /uploads 경로 외부 직접 노출 차단',
                checked: true,
              },
              {
                key: 'mcp_static_resources',
                label: isEn
                  ? '4 static layout templates + backward-compatible JSON'
                  : '정적 레이아웃 리소스 4종 + 하위 호환 JSON 병행 반환',
                caption: isEn ? 'Zero executable code, 3-layer CSP intact' : '실행 코드 없는 순수 JSON 선언, 3중 CSP 유지',
                checked: true,
              },
            ],
          },
          '@metadata': {
            surfaceKind: 'site_architecture_demo',
            tierIndex: preset.tierIndex,
            llmCostKrw: 0,
          },
        },
      },
    ];
  }

  // Default: rainy_commute (Styled Outfit Card)
  return [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: `site_arch_demo_${preset.id}`,
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: true,
        components: [
          { id: 'root', component: 'Column', gap: 'sm', children: ['demo_outfit'] },
          {
            id: 'demo_outfit',
            component: 'AtelierOutfitCard',
            title: { '@path': '/outfit/title' },
            metaChips: { '@path': '/outfit/metaChips' },
            garmentIds: { '@path': '/outfit/garmentIds' },
            garments: { '@path': '/outfit/garments' },
            swapEnabled: false,
            primaryAction: {
              label: isEn ? 'Sync 3D Stage with Look' : '3D 무대에 이 룩 반영',
            },
            saveAction: null,
            logWearAction: null,
          },
        ],
        dataModel: {
          outfit: {
            title: isEn ? 'Rainy Commute · Balanced 3-Piece' : '비 오는 출근길 · 3피스 밸런스 룩',
            metaChips: isEn
              ? ['14°C Rain', 'Owned Only', '₩0 LLM']
              : ['14°C 우천', '보유 옷 조합', '추가 비용 ₩0'],
            garmentIds: [901, 902, 903],
            garments: [901, 902, 903].map((id) => ({ id })),
          },
        },
        '@metadata': {
          surfaceKind: 'site_architecture_demo',
          tierIndex: preset.tierIndex,
          llmCostKrw: 0,
        },
      },
    },
  ];
}
