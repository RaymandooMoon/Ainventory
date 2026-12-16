/**
 * Mooncrew crew characters: the 13 non-executive 3D figures of the HQ staff set
 * (public/assets/dev-hq/sprites/clay). Shared by the server (character choice
 * validation) and the office renderer. Labels are English-first with Korean pairs.
 */
const crew = (id: string, en: string, ko: string) => Object.freeze({ id, label: Object.freeze({ en, ko }) });

export const HQ_CREW_CHARACTERS = Object.freeze([
  crew('aegis', 'Aegis · olive jacket', 'Aegis · 올리브 재킷'),
  crew('bridge', 'Bridge · scarf blazer', 'Bridge · 스카프 블레이저'),
  crew('canvas', 'Canvas · striped vest', 'Canvas · 스트라이프 조끼'),
  crew('conduit', 'Conduit · knit sweater', 'Conduit · 니트 스웨터'),
  crew('gavel', 'Gavel · pinstripe vest', 'Gavel · 핀스트라이프 조끼'),
  crew('ledger', 'Ledger · cream blazer', 'Ledger · 크림 블레이저'),
  crew('prism', 'Prism · long cardigan', 'Prism · 롱 카디건'),
  crew('pulse', 'Pulse · headphones', 'Pulse · 헤드폰'),
  crew('runway', 'Runway · navy suit', 'Runway · 네이비 정장'),
  crew('spark', 'Spark · ponytail', 'Spark · 포니테일'),
  crew('vault', 'Vault · black zip-up', 'Vault · 블랙 집업'),
  crew('voxel', 'Voxel · grey hoodie', 'Voxel · 그레이 후디'),
  crew('weaver', 'Weaver · layered vest', 'Weaver · 레이어드 조끼'),
]);

export const HQ_CREW_CHARACTER_IDS = Object.freeze(HQ_CREW_CHARACTERS.map((c) => c.id));

export function isHqCrewCharacter(id: unknown): id is string {
  return typeof id === 'string' && HQ_CREW_CHARACTER_IDS.includes(id);
}
