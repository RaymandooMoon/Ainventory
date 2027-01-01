/**
 * Spatial AI HQ — Live Boardroom OLED War-Room Projection, White-Label Isometric Wall Logo
 * & Dynamic OfficePack Walkmask Grid Builder (Option A Day 4 & Day 6).
 */

import {
  buildNavigationGrid,
  type UVPoint,
  type UVRect,
  type WalkmaskNavGrid,
} from './execSuiteSceneData.ts';

export type IntegrationHealthStatus = 'ok' | 'active' | 'warn' | 'error' | 'idle' | 'unknown';
export type IntegrationConnectionState = 'ok' | 'unknown' | 'failed';

export interface LiveIntegrationStatus {
  readonly id: string;
  readonly labelKo: string;
  readonly status: IntegrationHealthStatus;
  readonly summary: string;
  readonly metric: string;
  readonly updatedAtIso: string | null;
  readonly externalUrl: string | null;
  readonly connection?: IntegrationConnectionState;
  readonly connectionCheckedAtIso?: string | null;
  readonly ciStatus?: 'passed' | 'failed' | 'unknown';
  readonly metaFileSource?: 'local' | 'github' | null;
  readonly metaFileDate?: string | null;
  readonly waitingCount?: number | null;
  readonly waitingTruncated?: boolean;
  readonly waitingLabel?: string | null;
}

export interface MooncrewOledItem {
  readonly name: string;
  readonly tone: 'working' | 'break' | 'blocked' | 'approval' | 'idle';
  readonly statusText: string;
}

export interface MooncrewOledSummary {
  readonly connectedAgents: number;
  readonly pendingApprovals: number;
  readonly workingCount: number;
  readonly breakCount: number;
  readonly blockedCount: number;
  readonly notConnectedCount: number;
  readonly items: readonly MooncrewOledItem[];
}

export interface OledWarRoomTelemetry {
  readonly tenantId?: string;
  readonly locale?: 'ko' | 'en';
  readonly brandName: string;
  readonly accentHex: string;
  /** null이면 서버에서 읽지 못한 값입니다. 0으로 적지 않습니다. */
  readonly pendingApprovals: number | null;
  readonly pendingCommands: number | null;
  /** 연동 점검 결과를 실제로 읽었는지. 읽지 못했으면 벽에도 값을 적지 않습니다. */
  readonly integrationsRead: boolean;
  readonly stateStale?: boolean;
  readonly integrationsStale?: boolean;
  readonly latestHeadline: string;
  readonly integrations: Record<string, LiveIntegrationStatus>;
  readonly mooncrewSummary?: MooncrewOledSummary | null;
}

export interface OverlayStageRect {
  readonly ox: number;
  readonly oy: number;
  readonly drawW: number;
  readonly drawH: number;
  readonly scale: number;
}

const TILE_ORDER = ['github', 'antigravity', 'stitch', 'gemini-browser', 'cloudflare', 'gcp'] as const;

const INTEGRATION_LABELS_EN: Readonly<Record<string, string>> = Object.freeze({
  github: 'GitHub PR/CI',
  antigravity: 'Agent bridge',
  stitch: 'Google Stitch',
  'gemini-browser': 'Gemini browser',
  cloudflare: 'Cloudflare Edge',
  gcp: 'GCP server',
});

export function formatIntegrationLabel(
  id: string,
  labelKo: string | undefined,
  locale: 'ko' | 'en' = 'ko',
): string {
  if (locale === 'en') return INTEGRATION_LABELS_EN[id] ?? labelKo ?? id;
  return labelKo || id;
}

const STATUS_DOT_COLOR: Record<IntegrationHealthStatus, string> = {
  ok: '#4ADE80',
  active: '#38BDF8',
  warn: '#FBBF24',
  error: '#F87171',
  idle: '#71717A',
  unknown: '#71717A',
};

let oledCanvas: HTMLCanvasElement | null = null;
let oledCtx: CanvasRenderingContext2D | null = null;

function ensureOledOffscreen(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  if (!oledCanvas) {
    oledCanvas = document.createElement('canvas');
    oledCanvas.width = 520;
    oledCanvas.height = 240;
    oledCtx = oledCanvas.getContext('2d');
  }
  if (!oledCtx) return null;
  return { canvas: oledCanvas, ctx: oledCtx };
}

/**
 * Builds an A* walkmask navigation grid directly from any `OfficePackManifest` room's polygons.
 */
export function buildWalkmaskGridFromPolys(
  walkablePolys: readonly (readonly UVPoint[])[],
  obstaclePolys: readonly (readonly UVPoint[])[]
): WalkmaskNavGrid {
  return buildNavigationGrid(walkablePolys, obstaclePolys);
}

function cleanOledLine(raw: string | undefined, maxLen: number, fallback: string): string {
  const cleaned = String(raw || '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/+(?=\s|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || fallback;
  if (base.length <= maxLen) return base;
  return `${base.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

const MOONCREW_TONE_COLOR: Record<MooncrewOledItem['tone'], string> = {
  working: '#4ADE80',
  break: '#FBBF24',
  blocked: '#F87171',
  approval: '#60A5FA',
  idle: '#71717A',
};

function drawMooncrewOledWall(
  octx: CanvasRenderingContext2D,
  W: number,
  H: number,
  telemetry: OledWarRoomTelemetry,
  now: number,
): void {
  const en = telemetry.locale === 'en';
  const summary = telemetry.mooncrewSummary ?? null;
  // Green only for AIs that report right now; a seat without a recent report is not one.
  const reporting = summary ? summary.connectedAgents - summary.notConnectedCount : 0;
  octx.fillStyle = '#F4F4F5';
  octx.font = '700 13px Inter, -apple-system, sans-serif';
  octx.textAlign = 'left';
  octx.textBaseline = 'middle';
  octx.fillText(en ? `${telemetry.brandName} · My AI crew` : `${telemetry.brandName} · 내 AI 동료`, 30, 18);

  const badgeText = summary
    ? en
      ? `${summary.connectedAgents} AI · ${summary.pendingApprovals} approval${summary.pendingApprovals === 1 ? '' : 's'}`
      : `AI ${summary.connectedAgents}명 · 승인 ${summary.pendingApprovals}건`
    : '–';
  octx.fillStyle = !summary
    ? '#A1A1AA'
    : summary.pendingApprovals > 0
      ? '#60A5FA'
      : summary.blockedCount > 0
        ? '#F87171'
        : reporting > 0
          ? '#4ADE80'
          : '#A1A1AA';
  octx.font = '700 12px Inter, -apple-system, sans-serif';
  octx.textAlign = 'right';
  octx.fillText(badgeText, W - 16, 18);

  if (!summary || summary.connectedAgents === 0) {
    octx.fillStyle = 'rgba(228, 228, 231, 0.8)';
    octx.font = '600 13px Inter, -apple-system, sans-serif';
    octx.textAlign = 'center';
    octx.fillText(
      !summary
        ? cleanOledLine(telemetry.latestHeadline, 36, en ? 'Loading AI crew status' : 'AI 동료 상태를 읽는 중')
        : en
          ? 'No AI connected yet'
          : '연결된 AI가 아직 없어요',
      W * 0.5,
      H * 0.5,
    );
  } else {
    const padX = 14;
    const startY = 46;
    const gapX = 10;
    const gapY = 10;
    const cardW = (W - padX * 2 - gapX * 2) / 3;
    const cardH = 66;
    summary.items.slice(0, 6).forEach((item, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = padX + col * (cardW + gapX);
      const y = startY + row * (cardH + gapY);
      const dotColor = MOONCREW_TONE_COLOR[item.tone];
      octx.fillStyle = item.tone === 'blocked' ? 'rgba(248, 113, 113, 0.14)' : 'rgba(255, 255, 255, 0.05)';
      octx.strokeStyle = item.tone === 'approval' ? 'rgba(96, 165, 250, 0.55)' : 'rgba(255, 255, 255, 0.10)';
      octx.lineWidth = 1.2;
      octx.beginPath();
      octx.roundRect(x, y, cardW, cardH, 8);
      octx.fill();
      octx.stroke();

      octx.fillStyle = dotColor;
      octx.beginPath();
      octx.arc(x + 13, y + 20, 4, 0, Math.PI * 2);
      octx.fill();

      octx.fillStyle = '#E4E4E7';
      octx.font = '700 11px Inter, -apple-system, sans-serif';
      octx.textAlign = 'left';
      octx.fillText(cleanOledLine(item.name, 14, 'AI'), x + 23, y + 20);

      octx.fillStyle = dotColor;
      octx.font = '600 10.5px Inter, -apple-system, sans-serif';
      octx.fillText(cleanOledLine(item.statusText, 18, en ? 'No recent report' : '최근 보고 없음'), x + 12, y + 46);
    });
  }

  octx.fillStyle = 'rgba(255,255,255,0.06)';
  octx.fillRect(0, H - 32, W, 32);
  const pulse = 0.55 + Math.sin(now * 0.004) * 0.35;
  octx.fillStyle = reporting > 0 ? `rgba(74, 222, 128, ${pulse})` : '#A1A1AA';
  octx.beginPath();
  octx.arc(16, H - 16, 3.5, 0, Math.PI * 2);
  octx.fill();
  octx.fillStyle = '#F4F4F5';
  octx.font = '600 11px Inter, -apple-system, sans-serif';
  octx.textAlign = 'left';
  const ticker = summary
    ? (en
        ? [
            `Working ${summary.workingCount}`,
            `Break ${summary.breakCount}`,
            `Blocked ${summary.blockedCount}`,
            `No recent report ${summary.notConnectedCount}`,
            ...(summary.connectedAgents > summary.items.length
              ? [`+${summary.connectedAgents - summary.items.length} more`]
              : []),
          ]
        : [
            `작업 ${summary.workingCount}`,
            `휴식 ${summary.breakCount}`,
            `막힘 ${summary.blockedCount}`,
            `최근 보고 없음 ${summary.notConnectedCount}`,
            ...(summary.connectedAgents > summary.items.length
              ? [`외 ${summary.connectedAgents - summary.items.length}명`]
              : []),
          ]
      ).join(' · ')
    : cleanOledLine(telemetry.latestHeadline, 54, en ? 'Loading AI crew status' : 'AI 동료 상태를 읽는 중');
  octx.fillText(ticker, 28, H - 16);
}

/**
 * Projects a live 6-system War-Room telemetry dashboard onto the Grand Boardroom's
 * ultra-wide isometric OLED wall (`BOARDROOM_OLED_SCREEN_QUAD`) using exact affine mapping.
 */
export function renderBoardroomLiveOledWall(
  ctx: CanvasRenderingContext2D,
  quad: readonly [UVPoint, UVPoint, UVPoint, UVPoint],
  rect: OverlayStageRect,
  alpha: number,
  telemetry: OledWarRoomTelemetry,
  now: number
): void {
  if (alpha <= 0.04) return;
  const off = ensureOledOffscreen();
  if (!off) return;

  const { canvas: src, ctx: octx } = off;
  const W = src.width;
  const H = src.height;

  // 1. Paint crisp Apple HIG dark telemetry wall onto offscreen buffer
  octx.clearRect(0, 0, W, H);
  const bg = octx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#090B10');
  bg.addColorStop(1, '#111622');
  octx.fillStyle = bg;
  octx.fillRect(0, 0, W, H);

  // Top header strip
  octx.fillStyle = 'rgba(255,255,255,0.06)';
  octx.fillRect(0, 0, W, 36);
  octx.fillStyle = telemetry.accentHex || '#D6B889';
  octx.beginPath();
  octx.arc(18, 18, 4.5, 0, Math.PI * 2);
  octx.fill();

  if (telemetry.tenantId === 'mooncrew') {
    drawMooncrewOledWall(octx, W, H, telemetry, now);
  } else {
    const en = telemetry.locale === 'en';
    octx.fillStyle = '#F4F4F5';
    octx.font = '700 13px Inter, -apple-system, sans-serif';
    octx.textAlign = 'left';
    octx.textBaseline = 'middle';
    const hasState = telemetry.pendingApprovals !== null;
    const hasIntegrations = telemetry.integrationsRead;
    const anyStale = Boolean(telemetry.stateStale || telemetry.integrationsStale);
    const headerLabel = anyStale
      ? (en ? `${telemetry.brandName} · Last read value` : `${telemetry.brandName} · 마지막으로 읽은 값`)
      : hasState && hasIntegrations
        ? `${telemetry.brandName} · OPS WAR ROOM`
        : hasState || hasIntegrations
          ? (en ? `${telemetry.brandName} · Partially read` : `${telemetry.brandName} · 일부만 읽음`)
          : (en ? `${telemetry.brandName} · Not connected` : `${telemetry.brandName} · 연결 안 됨`);
    octx.fillText(headerLabel, 30, 18);

    const badgeText = en
      ? `Approvals ${telemetry.pendingApprovals ?? '–'} · Queue ${telemetry.pendingCommands ?? '–'}`
      : `결재 ${telemetry.pendingApprovals ?? '–'} · 명령 ${telemetry.pendingCommands ?? '–'}`;
    octx.fillStyle =
      telemetry.pendingApprovals === null
        ? '#A1A1AA'
        : telemetry.pendingApprovals > 0
          ? '#FBBF24'
          : telemetry.stateStale
            ? '#A1A1AA'
            : '#4ADE80';
    octx.font = '700 12px Inter, -apple-system, sans-serif';
    octx.textAlign = 'right';
    octx.fillText(badgeText, W - 16, 18);

    // 3x2 grid of 6 live production systems
    const padX = 14;
    const startY = 46;
    const gapX = 10;
    const gapY = 10;
    const cardW = (W - padX * 2 - gapX * 2) / 3;
    const cardH = 66;

    TILE_ORDER.forEach((id, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = padX + col * (cardW + gapX);
      const y = startY + row * (cardH + gapY);
      const item = telemetry.integrations[id];
      const status: IntegrationHealthStatus = telemetry.integrationsRead ? item?.status ?? 'idle' : 'idle';
      const dotColor = STATUS_DOT_COLOR[status];

      octx.fillStyle = status === 'error' ? 'rgba(248, 113, 113, 0.14)' : 'rgba(255, 255, 255, 0.05)';
      octx.strokeStyle =
        status === 'error'
          ? 'rgba(248, 113, 113, 0.55)'
          : status === 'active'
            ? 'rgba(56, 189, 248, 0.45)'
            : 'rgba(255, 255, 255, 0.10)';
      octx.lineWidth = 1.2;
      octx.beginPath();
      octx.roundRect(x, y, cardW, cardH, 8);
      octx.fill();
      octx.stroke();

      // Status dot
      octx.fillStyle = dotColor;
      octx.beginPath();
      octx.arc(x + 13, y + 17, 4, 0, Math.PI * 2);
      octx.fill();

      // System title
      octx.fillStyle = '#E4E4E7';
      octx.font = '700 10.5px Inter, -apple-system, sans-serif';
      octx.textAlign = 'left';
      octx.fillText(cleanOledLine(formatIntegrationLabel(id, item?.labelKo, telemetry.locale ?? 'ko'), 15, id), x + 23, y + 17);

      // Metric value (tabular-nums style)
      octx.fillStyle = dotColor;
      octx.font = '700 12.5px Inter, -apple-system, sans-serif';
      octx.fillText(cleanOledLine(telemetry.integrationsRead ? item?.metric : '–', 17, '–'), x + 12, y + 40);

      // Compact summary (clean host & service label with zero broken URL truncation)
      octx.fillStyle = 'rgba(228, 228, 231, 0.72)';
      octx.font = '500 9px Inter, -apple-system, sans-serif';
      octx.fillText(
        cleanOledLine(telemetry.integrationsRead ? item?.summary : (en ? 'Unreadable' : '읽지 못함'), 24, en ? 'Standby' : '대기 중'),
        x + 12,
        y + 56,
      );
    });

    // Bottom live event ticker bar
    octx.fillStyle = 'rgba(255,255,255,0.06)';
    octx.fillRect(0, H - 32, W, 32);
    const pulse = 0.55 + Math.sin(now * 0.004) * 0.35;
    octx.fillStyle = telemetry.integrationsRead && !telemetry.integrationsStale ? `rgba(74, 222, 128, ${pulse})` : '#A1A1AA';
    octx.beginPath();
    octx.arc(16, H - 16, 3.5, 0, Math.PI * 2);
    octx.fill();
    octx.fillStyle = '#F4F4F5';
    octx.font = '600 11px Inter, -apple-system, sans-serif';
    octx.textAlign = 'left';
    octx.fillText(
      cleanOledLine(telemetry.latestHeadline, 54, en ? 'No updates' : '새 소식 없음'),
      28,
      H - 16
    );
  }

  // 2. Project offscreen canvas onto exact isometric OLED parallelogram (p0, p1, p3)
  const [p0, p1, , p3] = quad;
  const x0 = rect.ox + p0.u * rect.drawW;
  const y0 = rect.oy + p0.v * rect.drawH;
  const ux = ((p1.u - p0.u) * rect.drawW) / W;
  const uy = ((p1.v - p0.v) * rect.drawH) / W;
  const vx = ((p3.u - p0.u) * rect.drawW) / H;
  const vy = ((p3.v - p0.v) * rect.drawH) / H;

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha * 0.94));
  ctx.transform(ux, uy, vx, vy, x0, y0);
  ctx.drawImage(src, 0, 0);
  ctx.restore();
}

/**
 * Projects a client's custom brand wordmark onto the right isometric architecture wall
 * with seamless wall plate blending and sunset accent halo glow (zero-code white-label delivery).
 */
export function renderCustomWallBrandLogo(
  ctx: CanvasRenderingContext2D,
  logoUv: UVRect,
  rect: OverlayStageRect,
  params: {
    brandText: string;
    subtext?: string;
    accentHex: string;
    isNoirDom: boolean;
    lightsAlpha: number;
    isBoardroom: boolean;
    now: number;
  }
): void {
  const cleanText = params.brandText.trim();
  if (!cleanText) return;

  // Calibrated directly onto the baked wordmark footprint (0px bleed under the plaque!)
  const cx = rect.ox + (logoUv.u1 + logoUv.u2) * 0.5 * rect.drawW;
  const cy = rect.oy + (logoUv.v1 + logoUv.v2) * (params.isBoardroom ? 0.495 : 0.535) * rect.drawH;
  const plateW = (logoUv.u2 - logoUv.u1) * rect.drawW * (params.isBoardroom ? 0.84 : 0.88);
  const plateH = plateW * (params.isBoardroom ? 0.39 : 0.44);
  const wallSlope = 0.484; // exact isometric right-wall dy/dx measured against baked OLED quad

  ctx.save();
  // Isometric wall transform: horizontal x slides along (+1, +wallSlope), vertical y stays straight down!
  ctx.transform(1, wallSlope, 0, 1, cx, cy);

  // Seamless opaque architectural matte plaque covering the baked base wordmark cleanly
  ctx.fillStyle = params.isNoirDom ? '#15171C' : '#E7E6DF';
  ctx.strokeStyle = params.isNoirDom ? 'rgba(255, 255, 255, 0.14)' : 'rgba(24, 24, 27, 0.14)';
  ctx.lineWidth = Math.max(1, 1.1 * rect.scale);
  ctx.beginPath();
  ctx.roundRect(-plateW * 0.5, -plateH * 0.5, plateW, plateH, Math.max(3, 5 * rect.scale));
  ctx.fill();
  ctx.stroke();

  // Accent indirect halo glow after sunset / when lights active
  const glowStrength = params.lightsAlpha * (0.55 + Math.sin(params.now * 0.0022) * 0.15);
  if (glowStrength > 0.05) {
    ctx.save();
    ctx.shadowColor = params.accentHex || '#38BDF8';
    ctx.shadowBlur = Math.max(8, 22 * rect.scale * glowStrength);
    ctx.strokeStyle = params.accentHex || '#38BDF8';
    ctx.globalAlpha = glowStrength * 0.65;
    ctx.lineWidth = Math.max(1.2, 1.8 * rect.scale);
    ctx.beginPath();
    ctx.roundRect(-plateW * 0.5, -plateH * 0.5, plateW, plateH, Math.max(3, 5 * rect.scale));
    ctx.stroke();
    ctx.restore();
  }

  // Primary customer brand wordmark
  const fontSize = Math.max(10, Math.min(24 * rect.scale, (plateW * 0.78) / Math.max(4, cleanText.length * 0.62)));
  ctx.fillStyle = params.isNoirDom ? '#FAFAFA' : '#18181B';
  if (glowStrength > 0.05 && params.isNoirDom) {
    ctx.shadowColor = params.accentHex || '#38BDF8';
    ctx.shadowBlur = 14 * rect.scale * glowStrength;
  }
  ctx.font = `800 ${fontSize}px Inter, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(cleanText, 0, params.subtext ? -plateH * 0.1 : 0);

  if (params.subtext) {
    ctx.shadowBlur = 0;
    ctx.fillStyle = params.accentHex || (params.isNoirDom ? '#A1A1AA' : '#52525B');
    ctx.font = `700 ${Math.max(6, fontSize * 0.36)}px Inter, -apple-system, sans-serif`;
    ctx.fillText(params.subtext.slice(0, 24), 0, plateH * 0.26);
  }
  ctx.restore();
}
