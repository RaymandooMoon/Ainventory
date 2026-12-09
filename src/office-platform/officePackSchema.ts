/**
 * Spatial AI HQ Platform — White-Label `OfficePackManifest` v1.0 Schema
 *
 * Completely decouples the reusable 2D Pre-Rendered Engine from client-specific
 * office branding, multi-room layouts, pixel-locked image sets, walkmasks, desks,
 * and external AI agent webhook/MCP bindings.
 *
 * Any external client can be delivered a bespoke virtual headquarters simply by
 * shipping a single `office-pack.json` + its pixel-locked WebP asset folder.
 */

export interface UVPoint {
  readonly u: number;
  readonly v: number;
}

export interface UVRect {
  readonly u1: number;
  readonly v1: number;
  readonly u2: number;
  readonly v2: number;
}

export interface OfficePackTenantConfig {
  readonly tenantId: string;
  readonly brandName: string;
  readonly taglineKo: string;
  readonly taglineEn: string;
  readonly cityKey: string;
  readonly cityNameKo: string;
  readonly lat: number;
  readonly lon: number;
  readonly accentHex: string;
  readonly customWallLogoText?: string;
  readonly customWallLogoSubtext?: string;
  readonly githubRepo?: string;
  readonly probeUrl?: string;
}

export interface OfficePackScreenQuad {
  readonly id: string;
  readonly deskId: string;
  readonly kind: 'laptop' | 'external-monitor';
  readonly quad: readonly [UVPoint, UVPoint, UVPoint, UVPoint];
  readonly accentRgb: string;
}

export interface OfficePackDeskSpec {
  readonly id: string;
  readonly patchUV: UVRect;
  readonly coffeeSteamUV: UVPoint;
  readonly occlusionDepthV: number;
  readonly assets: {
    readonly busyNoir: string;
    readonly busyDay: string;
    readonly nolaptopNoir: string;
    readonly nolaptopDay: string;
    readonly litNoir: string;
    readonly occCleanNoir: string;
    readonly occCleanDay: string;
    readonly occBusyNoir: string;
    readonly occBusyDay: string;
    readonly occNolaptopNoir: string;
    readonly occNolaptopDay: string;
  };
}

export interface OfficePackPortalLink {
  readonly id: string;
  readonly labelKo: string;
  readonly targetRoomId: string;
  readonly thresholdUV: UVPoint;
  readonly outsideUV: UVPoint;
  readonly insideUV: UVPoint;
  readonly doorPatchUV: UVRect;
  readonly occlusionDepthV: number;
}

export interface OfficePackRoomSpec {
  readonly id: string;
  readonly labelKo: string;
  readonly labelEn: string;
  readonly width: number;
  readonly height: number;
  readonly backdropHex: {
    readonly day: string;
    readonly noir: string;
  };
  readonly layers: {
    readonly bgDay: string;
    readonly bgGolden: string;
    readonly bgNoir: string;
    readonly doorOpenNoir: string;
    readonly doorOpenDay: string;
    readonly curtainNoir: string;
    readonly curtainDay: string;
    readonly logoLightNoir: string;
    readonly oledActiveNoir?: string;
    readonly oledActiveDay?: string;
    readonly occTableNoir?: string;
    readonly occTableDay?: string;
    readonly occDoorClosedNoir: string;
    readonly occDoorClosedDay: string;
    readonly occDoorOpenNoir: string;
    readonly occDoorOpenDay: string;
  };
  readonly windowGlassPoly: readonly UVPoint[];
  readonly curtainPatchUV: UVRect;
  readonly logoLightUV: UVRect;
  readonly oledPatchUV?: UVRect;
  readonly walkablePolys: readonly (readonly UVPoint[])[];
  readonly obstaclePolys: readonly (readonly UVPoint[])[];
  readonly activitySpots: {
    readonly espressoUV: UVPoint;
    readonly windowCurtainUV: UVPoint;
    readonly huddleUVs: readonly UVPoint[];
  };
  readonly portal: OfficePackPortalLink;
  readonly desks: readonly OfficePackDeskSpec[];
  readonly screenQuads: readonly OfficePackScreenQuad[];
}

export type OfficePackAgentSlotType = 'exec-desk' | 'boardroom-seat' | 'lounge-roam';

export interface OfficePackAgentSpec {
  readonly id: string;
  readonly deskId: string;
  readonly roomId: string;
  readonly spriteKey: string;
  readonly spriteBasePath: string;
  readonly name: string;
  readonly nickname: string;
  readonly roleBadge?: string;
  readonly slotType?: OfficePackAgentSlotType;
  readonly roleKo: string;
  readonly roleEn: string;
  readonly laptopModelKo: string;
  readonly hasDualMonitor: boolean;
  readonly portraitSrc: string;
  readonly seatUV: UVPoint;
  readonly standUV: UVPoint;
  readonly visitUV: UVPoint;
  readonly heightRatio: number;
  readonly defaultStatusKo: string;
  /** Optional external AI runtime webhook for human->agent bi-directional commands */
  readonly outboundWebhookUrl?: string;
}

export interface OfficePackManifest {
  readonly schemaVersion: '1.0';
  readonly packId: string;
  readonly updatedAtIso: string;
  readonly tenant: OfficePackTenantConfig;
  readonly defaultRoomId: string;
  readonly rooms: readonly OfficePackRoomSpec[];
  readonly agents: readonly OfficePackAgentSpec[];
}

export interface OfficePackValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

function isValidUV(pt: unknown): pt is UVPoint {
  if (!pt || typeof pt !== 'object') return false;
  const p = pt as Record<string, unknown>;
  return (
    typeof p.u === 'number' &&
    typeof p.v === 'number' &&
    Number.isFinite(p.u) &&
    Number.isFinite(p.v) &&
    p.u >= 0 &&
    p.u <= 1 &&
    p.v >= 0 &&
    p.v <= 1
  );
}

function isValidRect(rect: unknown): rect is UVRect {
  if (!rect || typeof rect !== 'object') return false;
  const r = rect as Record<string, unknown>;
  return (
    typeof r.u1 === 'number' &&
    typeof r.v1 === 'number' &&
    typeof r.u2 === 'number' &&
    typeof r.v2 === 'number' &&
    r.u1 >= 0 &&
    r.u2 <= 1 &&
    r.u1 < r.u2 &&
    r.v1 >= 0 &&
    r.v2 <= 1 &&
    r.v1 < r.v2
  );
}

/**
 * Validates any client-supplied or Studio-exported `OfficePackManifest`.
 */
export function validateOfficePackManifest(input: unknown): OfficePackValidationResult {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') {
    return { valid: false, errors: ['Manifest must be a JSON object'] };
  }
  const m = input as Partial<OfficePackManifest>;
  if (m.schemaVersion !== '1.0') errors.push('schemaVersion must be "1.0"');
  if (!m.packId || typeof m.packId !== 'string') errors.push('packId is required');
  if (!m.tenant || typeof m.tenant.tenantId !== 'string' || !m.tenant.brandName) {
    errors.push('tenant.tenantId and tenant.brandName are required');
  }
  if (!Array.isArray(m.rooms) || m.rooms.length === 0) {
    errors.push('rooms must contain at least one room');
  } else {
    const roomIds = new Set<string>();
    for (const room of m.rooms) {
      if (!room.id) errors.push('room.id is required');
      roomIds.add(room.id);
      if (!Array.isArray(room.walkablePolys) || room.walkablePolys.length === 0) {
        errors.push(`room ${room.id}: walkablePolys must be non-empty`);
      } else {
        for (const poly of room.walkablePolys) {
          if (poly.length < 3 || !poly.every(isValidUV)) {
            errors.push(`room ${room.id}: invalid walkable polygon`);
          }
        }
      }
      if (!isValidRect(room.curtainPatchUV)) errors.push(`room ${room.id}: invalid curtainPatchUV`);
      if (!isValidRect(room.logoLightUV)) errors.push(`room ${room.id}: invalid logoLightUV`);
      if (!room.portal || !isValidRect(room.portal.doorPatchUV)) {
        errors.push(`room ${room.id}: invalid portal.doorPatchUV`);
      }
    }
    if (m.defaultRoomId && !roomIds.has(m.defaultRoomId)) {
      errors.push(`defaultRoomId "${m.defaultRoomId}" does not match any room`);
    }
  }

  if (!Array.isArray(m.agents) || m.agents.length === 0) {
    errors.push('agents must contain at least one AI employee');
  } else if (m.agents.length > 6) {
    errors.push('agents may contain at most 6 dynamic AI employees');
  } else {
    for (const ag of m.agents) {
      if (!ag.id || !ag.name) errors.push('agent.id and agent.name are required');
      if (!isValidUV(ag.seatUV)) errors.push(`agent ${ag.id}: invalid seatUV`);
      if (!isValidUV(ag.standUV)) errors.push(`agent ${ag.id}: invalid standUV`);
      if (!isValidUV(ag.visitUV)) errors.push(`agent ${ag.id}: invalid visitUV`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Fetches and validates an external/white-label `OfficePackManifest` from URL.
 */
export async function loadOfficePackFromUrl(url: string): Promise<OfficePackManifest> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Failed to fetch OfficePack (${res.status}): ${url}`);
  }
  const parsed: unknown = await res.json();
  const check = validateOfficePackManifest(parsed);
  if (!check.valid) {
    throw new Error(`Invalid OfficePackManifest: ${check.errors.join('; ')}`);
  }
  return parsed as OfficePackManifest;
}
