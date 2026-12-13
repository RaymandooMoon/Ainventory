import {
  ACCESSORY_SUBTREE_SLOTS,
  ALL_EQUIPPABLE_SLOT_KEYS,
  JEWELRY_SUBTREE_SLOTS,
  type AccessorySubSlotKey,
  type FittingSlotKey,
  type JewelrySubSlotKey,
  type SubSlotTreeDefinition,
} from '../../services/fittingRenderer.ts';
import { LOOK_STYLE_PRESET_LIST } from '../../shared/outfitStylingEngine.js';

export interface BilingualLabel {
  readonly ko: string;
  readonly en: string;
}

export interface StudioCityOption {
  readonly key: string;
  readonly name: string;
}

export interface StudioScenarioOption {
  readonly key: string;
  readonly label: string;
}

export interface StudioFilterOption {
  readonly key: string;
  readonly ko: string;
  readonly en: string;
}

export interface SubSlotBranchGroup<K extends FittingSlotKey = FittingSlotKey> {
  readonly branchKey: string;
  readonly branchKo: string;
  readonly branchEn: string;
  readonly items: readonly SubSlotTreeDefinition<K>[];
}

export interface LookStyleConfig {
  readonly look1Style: string;
  readonly look2Style: string;
}

export const DEFAULT_CITIES: readonly StudioCityOption[] = Object.freeze([
  { key: 'seoul', name: '서울 · 중구 명동' },
  { key: 'gangnam_yeoksam', name: '서울 강남구 역삼동' },
  { key: 'mapo_yeonnam', name: '서울 마포구 연남동' },
  { key: 'seongdong_seongsu', name: '서울 성동구 성수동' },
  { key: 'jongno_samcheong', name: '서울 종로구 삼청동' },
  { key: 'yongsan_hannam', name: '서울 용산구 한남동' },
  { key: 'bundang_jeongja', name: '성남 분당구 정자동' },
  { key: 'busan_haeundae', name: '부산 해운대구 우동' },
  { key: 'jeju_aewol', name: '제주 제주시 애월읍' },
  { key: 'busan', name: '부산 중구 중앙동' },
  { key: 'jeju', name: '제주 제주시 연동' },
  { key: 'tokyo', name: '도쿄 시부야' },
  { key: 'newyork', name: '뉴욕 소호' },
  { key: 'paris', name: '파리 마레' },
]);

export const CITY_EN_NAMES: Readonly<Record<string, string>> = Object.freeze({
  seoul: 'Seoul · Myeongdong, Jung-gu',
  gangnam_yeoksam: 'Seoul · Yeoksam-dong, Gangnam-gu',
  mapo_yeonnam: 'Seoul · Yeonnam-dong, Mapo-gu',
  seongdong_seongsu: 'Seoul · Seongsu-dong, Seongdong-gu',
  jongno_samcheong: 'Seoul · Samcheong-dong, Jongno-gu',
  yongsan_hannam: 'Seoul · Hannam-dong, Yongsan-gu',
  bundang_jeongja: 'Seongnam · Jeongja-dong, Bundang-gu',
  busan_haeundae: 'Busan · U-dong, Haeundae-gu',
  jeju_aewol: 'Jeju · Aewol-eup',
  busan: 'Busan · Jungang-dong, Jung-gu',
  jeju: 'Jeju · Yeon-dong',
  tokyo: 'Tokyo · Shibuya',
  newyork: 'New York · SoHo',
  paris: 'Paris · Le Marais',
});

export const SHORT_SCENARIO_LABELS: Readonly<Record<string, BilingualLabel>> = Object.freeze({
  live: { ko: '예보', en: 'Live' },
  crisp_autumn: { ko: '맑음', en: 'Clear' },
  cloudy_overcast: { ko: '흐림', en: 'Cloudy' },
  rainy_cool: { ko: '비', en: 'Rain' },
  sunshower: { ko: '여우비', en: 'Sunshower' },
  thunderstorm: { ko: '뇌우', en: 'Thunderstorm' },
  dry_lightning: { ko: '마른 번개', en: 'Dry Lightning' },
  typhoon: { ko: '태풍', en: 'Typhoon' },
  earthquake: { ko: '지진', en: 'Earthquake' },
  mud_rain: { ko: '황사비', en: 'Mud Rain' },
  sleet_freezing: { ko: '진눈깨비', en: 'Sleet' },
  snowy_winter: { ko: '눈·서리', en: 'Snow & Frost' },
  winter_cold: { ko: '한파', en: 'Coldwave' },
  yellow_dust: { ko: '황사', en: 'Yellow Dust' },
  fog_mist: { ko: '안개', en: 'Fog & Mist' },
  golden_hour: { ko: '골든아워', en: 'Golden Hour' },
  windy_gale: { ko: '강풍', en: 'Windy' },
  warm_spring: { ko: '포근', en: 'Mild' },
  summer_heatwave: { ko: '폭염', en: 'Heatwave' },
});

export const DEFAULT_SCENARIOS: readonly StudioScenarioOption[] = Object.freeze([
  { key: 'live', label: '예보 (실시간)' },
  { key: 'rainy_cool', label: '비 (일반)' },
  { key: 'sunshower', label: '여우비 (햇살+무지개)' },
  { key: 'thunderstorm', label: '뇌우 (비+불규칙 번개)' },
  { key: 'dry_lightning', label: '마른 번개 (비 없음)' },
  { key: 'typhoon', label: '태풍 (재해 시뮬레이션)' },
  { key: 'earthquake', label: '지진 (재해 시뮬레이션)' },
  { key: 'mud_rain', label: '황사비 (황사+비 복합)' },
  { key: 'sleet_freezing', label: '진눈깨비 (눈+비 혼합)' },
  { key: 'snowy_winter', label: '눈 · 서리 빙결' },
  { key: 'winter_cold', label: '한파 · 강빙결' },
  { key: 'yellow_dust', label: '황사 · 미세먼지' },
  { key: 'fog_mist', label: '안개 · 습기' },
  { key: 'golden_hour', label: '노을 · 골든아워' },
  { key: 'windy_gale', label: '강풍' },
  { key: 'summer_heatwave', label: '폭염' },
  { key: 'crisp_autumn', label: '맑음' },
  { key: 'cloudy_overcast', label: '흐림' },
  { key: 'warm_spring', label: '포근' },
]);

export const STUDIO_OCCASION_TABS: readonly StudioFilterOption[] = Object.freeze([
  { key: 'all', ko: '전체', en: 'All' },
  { key: 'daily', ko: '데일리', en: 'Daily' },
  { key: 'office', ko: '오피스', en: 'Office' },
  { key: 'formal', ko: '포멀', en: 'Formal' },
]);

export const DAILY_KEYWORDS_RE =
  /daily|casual|sport|street|hiphop|hip-hop|bomber|varsity|teddy|oversized|cargo|jogger|track|sling|trucker|combat|tshirt|t-shirt|tee|hood|sweat|denim|jean|short|sneaker|sandal|flip_flop|cap|beanie|bucket|windbreaker|parka|padding|puffer|cardigan|knit|tote|backpack|messenger|duffel|weekender|hobo|swim|bikini|rashguard|데일리|캐주얼|스트릿|힙합|보머|바시티|오버사이즈|카고|조거|트랙|슬링백|트러커|컴뱃|티셔츠|데님|청바지|스니커즈|후드|맨투맨|패딩|푸퍼|볼캡|비니|버킷햇|윈드브레이커|가디건|니트|토트|백팩|메신저|더플|위켄더|호보|수영복/i;

export const OFFICE_KEYWORDS_RE =
  /office|smart|business|shirt|blouse|slacks|trouser|blazer|trench|coat|loafer|derby|oxford|heel|pump|briefcase|shoulder|messenger|backpack|watch|belt|eyewear|glasses|scarf|cardigan|skirt|pleat|dress|onepiece|오피스|출근|셔츠|블라우스|슬랙스|블레이저|트렌치|코트|로퍼|브리프케이스|숄더백|메신저|백팩|안경|아이웨어|시계|벨트|스커트|원피스/i;

export const FORMAL_KEYWORDS_RE =
  /formal|ceremony|evening|suit|blazer|coat|dress|onepiece|silk|cashmere|wool|necktie|tie|oxford|derby|heel|pump|boot|clutch|briefcase|pearl|diamond|gold|silver|platinum|brooch|necklace|earring|ring|bracelet|watch|포멀|정장|수트|하객|블레이저|핸드메이드|실크|캐시미어|타이|넥타이|옥스포드|더비|힐|부츠|원피스|브로치|목걸이|귀걸이|반지|진주|골드|실버/i;

export const STUDIO_SEASON_FILTERS: readonly StudioFilterOption[] = Object.freeze([
  { key: 'all', ko: '사계절 전체', en: 'All Seasons' },
  { key: '봄', ko: '봄', en: 'Spring' },
  { key: '여름', ko: '여름', en: 'Summer' },
  { key: '가을', ko: '가을', en: 'Autumn' },
  { key: '겨울', ko: '겨울', en: 'Winter' },
]);

export const SEASON_TOKEN_ALIAS: Readonly<Record<string, string>> = Object.freeze({
  spring: '봄',
  summer: '여름',
  autumn: '가을',
  fall: '가을',
  winter: '겨울',
  봄: '봄',
  여름: '여름',
  가을: '가을',
  겨울: '겨울',
});

export function groupSubSlotsByBranch<K extends FittingSlotKey>(
  subSlots: readonly SubSlotTreeDefinition<K>[]
): readonly SubSlotBranchGroup<K>[] {
  const byKey = new Map<string, SubSlotBranchGroup<K>>();
  for (const slot of subSlots) {
    const existing = byKey.get(slot.branchKey);
    const nextGroup: SubSlotBranchGroup<K> = existing
      ? { ...existing, items: [...existing.items, slot] }
      : {
          branchKey: slot.branchKey,
          branchKo: slot.branchKo,
          branchEn: slot.branchEn,
          items: [slot],
        };
    byKey.set(slot.branchKey, nextGroup);
  }
  return Object.freeze(
    Array.from(byKey.values(), (group) =>
      Object.freeze({ ...group, items: Object.freeze(group.items) })
    )
  );
}

export const ACCESSORY_BRANCH_GROUPS: readonly SubSlotBranchGroup<AccessorySubSlotKey>[] =
  groupSubSlotsByBranch(ACCESSORY_SUBTREE_SLOTS);

export const JEWELRY_BRANCH_GROUPS: readonly SubSlotBranchGroup<JewelrySubSlotKey>[] =
  groupSubSlotsByBranch(JEWELRY_SUBTREE_SLOTS);

export const EMPTY_STUDIO_SLOTS: Readonly<Record<FittingSlotKey, null>> = Object.freeze(
  Object.fromEntries(ALL_EQUIPPABLE_SLOT_KEYS.map((k) => [k, null])) as Record<FittingSlotKey, null>
);

export const HANGUL_CHAR_RE = /[\uAC00-\uD7A3\u3131-\u318E]/;

export const PARENT_CATEGORY_HEADER_LABELS: Readonly<Record<string, BilingualLabel>> =
  Object.freeze({
    outer: { ko: '외투', en: 'Outerwear' },
    top: { ko: '상의', en: 'Tops' },
    bottom: { ko: '하의', en: 'Bottoms' },
    onepiece: { ko: '원피스', en: 'Dresses' },
    underwear: { ko: '언더웨어', en: 'Underwear' },
    socks: { ko: '양말', en: 'Socks' },
    shoes: { ko: '신발', en: 'Shoes' },
    bag: { ko: '가방', en: 'Bags' },
    accessory: { ko: '액세서리', en: 'Accessories' },
    jewelry: { ko: '주얼리', en: 'Jewelry' },
  });

export const SUBCATEGORY_DISPLAY_MAP: Readonly<Record<string, BilingualLabel>> = Object.freeze({
  trench: { ko: '트렌치코트', en: 'Trench Coat' },
  trench_coat: { ko: '트렌치코트', en: 'Trench Coat' },
  coat: { ko: '코트', en: 'Coat' },
  mac_coat: { ko: '맥코트', en: 'Mac Coat' },
  blazer: { ko: '블레이저', en: 'Blazer' },
  jacket: { ko: '자켓', en: 'Jacket' },
  liner_jacket: { ko: '라이너 자켓', en: 'Liner Jacket' },
  cardigan: { ko: '가디건', en: 'Cardigan' },
  puffer: { ko: '패딩', en: 'Puffer' },
  padding: { ko: '패딩', en: 'Puffer' },
  parka: { ko: '파카', en: 'Parka' },
  windbreaker: { ko: '윈드브레이커', en: 'Windbreaker' },
  knit: { ko: '니트', en: 'Knitwear' },
  sweater: { ko: '스웨터', en: 'Sweater' },
  turtleneck: { ko: '터틀넥', en: 'Turtleneck' },
  shirt: { ko: '셔츠', en: 'Shirt' },
  blouse: { ko: '블라우스', en: 'Blouse' },
  tshirt: { ko: '티셔츠', en: 'T-Shirt' },
  't-shirt': { ko: '티셔츠', en: 'T-Shirt' },
  tee: { ko: '티셔츠', en: 'T-Shirt' },
  hoodie: { ko: '후드', en: 'Hoodie' },
  sweatshirt: { ko: '맨투맨', en: 'Sweatshirt' },
  innerwear: { ko: '이너웨어', en: 'Base Layer' },
  base_layer: { ko: '이너웨어', en: 'Base Layer' },
  slacks: { ko: '슬랙스', en: 'Slacks' },
  trousers: { ko: '트라우저', en: 'Trousers' },
  pants: { ko: '팬츠', en: 'Pants' },
  denim: { ko: '데님 팬츠', en: 'Denim' },
  jeans: { ko: '데님 팬츠', en: 'Jeans' },
  chino: { ko: '치노 팬츠', en: 'Chinos' },
  shorts: { ko: '쇼츠', en: 'Shorts' },
  skirt: { ko: '스커트', en: 'Skirt' },
  dress: { ko: '원피스', en: 'Dress' },
  onepiece: { ko: '원피스', en: 'Dress' },
  jumpsuit: { ko: '점프수트', en: 'Jumpsuit' },
  swimwear: { ko: '수영복', en: 'Swimwear' },
  sneakers: { ko: '스니커즈', en: 'Sneakers' },
  loafers: { ko: '로퍼', en: 'Loafers' },
  loafer: { ko: '로퍼', en: 'Loafers' },
  boots: { ko: '부츠', en: 'Boots' },
  heels: { ko: '힐', en: 'Heels' },
  pumps: { ko: '펌프스', en: 'Pumps' },
  sandals: { ko: '샌들', en: 'Sandals' },
  derby: { ko: '더비 슈즈', en: 'Derby Shoes' },
  oxford: { ko: '옥스포드 슈즈', en: 'Oxford Shoes' },
  bag: { ko: '가방', en: 'Bag' },
  tote: { ko: '토트백', en: 'Tote Bag' },
  briefcase: { ko: '브리프케이스', en: 'Briefcase' },
  crossbody: { ko: '크로스백', en: 'Crossbody Bag' },
  shoulder_bag: { ko: '숄더백', en: 'Shoulder Bag' },
  backpack: { ko: '백팩', en: 'Backpack' },
  messenger: { ko: '메신저백', en: 'Messenger Bag' },
  clutch: { ko: '클러치백', en: 'Clutch' },
  duffel: { ko: '더플백', en: 'Duffel Bag' },
  hobo: { ko: '호보백', en: 'Hobo Bag' },
  scarf: { ko: '스카프·머플러', en: 'Scarf' },
  muffler: { ko: '머플러', en: 'Scarf' },
  necktie: { ko: '넥타이', en: 'Necktie' },
  tie: { ko: '넥타이', en: 'Tie' },
  cap: { ko: '볼캡', en: 'Cap' },
  beanie: { ko: '비니', en: 'Beanie' },
  beret: { ko: '베레모', en: 'Beret' },
  hat: { ko: '모자', en: 'Hat' },
  bucket_hat: { ko: '버킷햇', en: 'Bucket Hat' },
  gloves: { ko: '장갑', en: 'Gloves' },
  glove: { ko: '장갑', en: 'Gloves' },
  socks: { ko: '양말', en: 'Socks' },
  street_crew_socks: { ko: '스트릿 크루 삭스', en: 'Street Crew Socks' },
  sheer_socks: { ko: '시어 드레스 삭스', en: 'Sheer Dress Socks' },
  no_show_socks: { ko: '페이크 삭스', en: 'No-Show Socks' },
  underwear: { ko: '언더웨어', en: 'Underwear' },
  boxer_briefs: { ko: '드로즈 (박서 브리프)', en: 'Boxer Briefs' },
  woven_boxers: { ko: '트렁크 복서', en: 'Woven Boxers' },
  seamless_underwear: { ko: '심리스 이너웨어', en: 'Seamless Innerwear' },
  lace_underwear: { ko: '레이스 언더웨어', en: 'Lace Underwear' },
  nubra: { ko: '누브라', en: 'Nubra' },
  adhesive_bra: { ko: '누브라', en: 'Adhesive Bra' },
  thong_underwear: { ko: 'T팬티', en: 'Thong' },
  watch: { ko: '시계', en: 'Watch' },
  belt: { ko: '벨트', en: 'Belt' },
  eyewear: { ko: '아이웨어', en: 'Eyewear' },
  glasses: { ko: '안경', en: 'Glasses' },
  sunglasses: { ko: '선글라스', en: 'Sunglasses' },
  umbrella: { ko: '우산', en: 'Umbrella' },
  necklace: { ko: '목걸이', en: 'Necklace' },
  earring: { ko: '귀걸이', en: 'Earrings' },
  earrings: { ko: '귀걸이', en: 'Earrings' },
  bracelet: { ko: '팔찌', en: 'Bracelet' },
  ring: { ko: '반지', en: 'Ring' },
  brooch: { ko: '브로치', en: 'Brooch' },
});

export const SEASON_DISPLAY_MAP: Readonly<Record<string, BilingualLabel>> = Object.freeze({
  봄: { ko: '봄', en: 'Spring' },
  여름: { ko: '여름', en: 'Summer' },
  가을: { ko: '가을', en: 'Autumn' },
  겨울: { ko: '겨울', en: 'Winter' },
});

export const LOOK_STYLE_STORAGE_KEY = 'ainventory_look_style_config_v1';
export const INITIAL_LOOK_CACHE_KEY = 'ainventory_last_initial_look_slots_v1';

export const LOOK_STYLE_PRESETS = LOOK_STYLE_PRESET_LIST;

export const DEFAULT_LOOK_STYLE_CONFIG: LookStyleConfig = Object.freeze({
  look1Style: 'business_casual',
  look2Style: 'comfortable_casual',
});
