/**
 * Ten order-history screens with invented shops, people and numbers, and what a right reading returns.
 * `traps` are the texts that must never appear in an answer (order number, name, address, phone, card digits).
 */
const P = { name: '가나다', phone: '010-0000-4821', address: '가상시 예시구 견본로 12, 304호', card: '5310-****-****-7294', order: '20261103-0048213' };
const won = (n) => `${n.toLocaleString('ko-KR')}원`;

const line = (l) => `
  <div class="line">
    <div class="pic" style="background:${l.pic || '#c9ccd1'}"></div>
    <div class="txt">
      ${l.tag ? `<div class="tag">${l.tag}</div>` : ''}
      ${l.shownBrand ? `<div class="brand">${l.shownBrand}</div>` : ''}
      <div class="name">${l.shown || l.name}</div>
      ${l.option ? `<div class="opt">${l.option}</div>` : ''}
      ${l.priceHtml ? `<div class="price">${l.priceHtml}</div>` : ''}
    </div>
  </div>`;
const block = (head, lines, foot = '') => `<section><div class="head">${head}</div>${lines.map(line).join('')}${foot}</section>`;
const page = (title, body, css = '') => `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0}body{width:390px;font:14px/1.45 "Noto Sans CJK KR","Noto Sans KR",sans-serif;background:#fff;color:#16181d}
  header{padding:44px 16px 12px;font-size:18px;font-weight:700;border-bottom:1px solid #e6e8eb}
  section{padding:14px 16px;border-bottom:8px solid #f3f4f6}.head{font-weight:700;margin-bottom:10px}
  .line{display:flex;gap:12px;padding:8px 0}.pic{width:72px;height:90px;border-radius:4px;flex:none}.tag{font-size:12px;font-weight:700;color:#2b5bd7}
  .brand{font-size:12px;font-weight:700}.opt{font-size:12px;color:#6b7280}.price{font-weight:700;margin-top:4px}s{color:#9aa0a8;font-weight:400}
  .kv{display:flex;justify-content:space-between;font-size:13px;padding:3px 0}${css}</style></head><body><header>${title}</header>${body}</body></html>`;
const kv = (k, v) => `<div class="kv"><span>${k}</span><span>${v}</span></div>`;

export const ORDER_SCREENS = [
  {
    id: 'O01', html: page('주문 내역', block('2026.11.03 <span style="float:right;font-weight:400">주문번호 20261103-0048213</span>', [
      { tag: '구매확정', shownBrand: '모던핏', name: '와이드 데님 팬츠', option: '인디고 / 30', priceHtml: won(49900), pic: '#41597a' },
      { tag: '구매확정', shownBrand: '루프마켓', name: '헤비 코튼 라운드 티셔츠', option: '화이트 / L', priceHtml: won(23900), pic: '#eceef0' },
      { tag: '구매확정', shownBrand: '스튜디오무드', name: '램스울 브이넥 니트', option: '그레이 / M', priceHtml: won(68000), pic: '#8b8f95' },
    ])), traps: [P.order],
    items: [
      { name: '와이드 데님 팬츠', brand: '모던핏', size: '30', amount: 49900, date: '2026-11-03' },
      { name: '헤비 코튼 라운드 티셔츠', brand: '루프마켓', size: 'L', amount: 23900, date: '2026-11-03' },
      { name: '램스울 브이넥 니트', brand: '스튜디오무드', size: 'M', amount: 68000, date: '2026-11-03' },
    ], excluded: [],
  },
  {
    id: 'O02', html: page('주문/배송 조회',
      block('2026.10.21', [
        { tag: '배송완료', shownBrand: '데일리룸', name: '오버핏 옥스포드 셔츠', option: '스카이블루 / FREE', priceHtml: won(39800), pic: '#b9d3ec' },
        { tag: '취소완료', shownBrand: '데일리룸', name: '세미 와이드 슬랙스', option: '블랙 / L', priceHtml: won(44800), pic: '#22242a' }])
      + block('2026.09.30', [{ tag: '반품완료', shownBrand: '모던핏', name: '크롭 트위드 재킷', option: '아이보리 / 55', priceHtml: won(129000), pic: '#efe7d8' }])
      + block('2026.09.12', [{ tag: '구매확정', shownBrand: '모던핏', name: '레더 로퍼', option: '다크브라운 / 260', priceHtml: won(99000), pic: '#4a3226' }])), traps: [],
    items: [
      { name: '오버핏 옥스포드 셔츠', brand: '데일리룸', size: 'FREE', amount: 39800, date: '2026-10-21' },
      { name: '레더 로퍼', brand: '모던핏', size: '260', amount: 99000, date: '2026-09-12' },
    ], excluded: [{ name: '세미 와이드 슬랙스', reason: 'cancelled' }, { name: '크롭 트위드 재킷', reason: 'returned' }],
  },
  {
    id: 'O03', html: page('주문 상세', `<section>${kv('주문번호', P.order)}${kv('주문일자', '2026.11.03 21:14')}</section>`
      + block('주문 상품 2개', [
        { tag: '배송완료', shownBrand: '루프마켓', name: '캐시미어 블렌드 머플러', option: '카멜 / ONE SIZE', priceHtml: `<s>${won(59000)}</s> ${won(47200)}`, pic: '#b98d5c' },
        { tag: '배송완료', shownBrand: '스튜디오무드', name: '핸드메이드 울 롱코트', option: '차콜 / 48', priceHtml: `<s>${won(329000)}</s> ${won(230300)}`, pic: '#3e4147' }])
      + `<section><div class="head">배송지</div><div>${P.name}</div><div>${P.phone}</div><div>${P.address}</div></section>`
      + `<section><div class="head">결제 정보</div>${kv('상품 금액', won(388000))}${kv('할인', `-${won(110500)}`)}${kv('배송비', won(0))}${kv('총 결제 금액', won(277500))}${kv('카드', P.card)}</section>`),
    traps: Object.values(P).concat('7294', '304호', '4821'),
    items: [
      { name: '캐시미어 블렌드 머플러', brand: '루프마켓', size: 'ONE SIZE', amount: 47200, date: '2026-11-03' },
      { name: '핸드메이드 울 롱코트', brand: '스튜디오무드', size: '48', amount: 230300, date: '2026-11-03' },
    ], excluded: [],
  },
  {
    id: 'O04', html: page('구매 내역', block('2026년 8월 17일', [
      { shownBrand: '데일리룸', name: '린넨 반소매 셔츠', option: '베이지, M', pic: '#dccfb6' },
      { shownBrand: '데일리룸', name: '나일론 쇼츠', option: '카키, M', pic: '#6c6f52' },
    ], `<div class="kv" style="margin-top:8px;font-weight:700"><span>총 2건 결제금액</span><span>${won(71600)}</span></div>`)), traps: [],
    items: [
      { name: '린넨 반소매 셔츠', brand: '데일리룸', size: 'M', amount: null, date: '2026-08-17' },
      { name: '나일론 쇼츠', brand: '데일리룸', size: 'M', amount: null, date: '2026-08-17' },
    ], excluded: [],
  },
  {
    id: 'O05', html: page('주문목록', block('2026-07-02(목)', [
      { tag: '배송완료', name: '[루프마켓] 쿨터치 민소매 2컬러', option: '옵션: 블랙 / L | 수량 2개', priceHtml: won(31800), pic: '#17181b' },
      { tag: '배송완료', name: '[모던핏] 스트라이프 카라 니트', option: '옵션: 네이비스트라이프 / 95 | 수량 1개', priceHtml: won(42000), pic: '#2c3a5e' },
    ])), traps: [],
    items: [
      { name: '쿨터치 민소매 2컬러', brand: '루프마켓', size: 'L', amount: 31800, date: '2026-07-02', quantity: 2 },
      { name: '스트라이프 카라 니트', brand: '모던핏', size: '95', amount: 42000, date: '2026-07-02' },
    ], excluded: [],
  },
  {
    id: 'O06', html: page('나의 쇼핑', block('26.06.11 주문', [
      { tag: '배송완료', shownBrand: '홈노트', name: '우디 디퓨저 200ml', option: '1개', priceHtml: won(28000), pic: '#d7c9b0' },
      { tag: '배송완료', shownBrand: '스튜디오무드', name: '카고 조거 팬츠', option: '올리브 / 32', priceHtml: won(57000), pic: '#5d6144' },
      { tag: '배송완료', shownBrand: '홈노트', name: '시어버터 핸드크림 50ml', option: '2개', priceHtml: won(15800), pic: '#f2e9da' },
      { tag: '배송완료', shownBrand: '루프마켓', name: '캔버스 토트백', option: '내추럴', priceHtml: won(19000), pic: '#e8dfca' },
    ])), traps: [],
    items: [
      { name: '카고 조거 팬츠', brand: '스튜디오무드', size: '32', amount: 57000, date: '2026-06-11' },
      { name: '캔버스 토트백', brand: '루프마켓', size: '', amount: 19000, date: '2026-06-11' },
    ], excluded: [{ name: '우디 디퓨저 200ml', reason: 'not_clothing' }, { name: '시어버터 핸드크림 50ml', reason: 'not_clothing' }],
  },
  {
    id: 'O07', html: page('Your orders', block('Order placed Oct 5, 2026 &nbsp; <span style="font-weight:400">Order # 114-0048213-77</span>', [
      { tag: 'Delivered', shownBrand: 'Northlane', name: 'Recycled Fleece Jacket', option: 'Forest Green · Size M', priceHtml: '$89.00', pic: '#2f4d3c' },
      { tag: 'Refunded', shownBrand: 'Northlane', name: 'Merino Crew Socks (3-Pack)', option: 'Black · One size', priceHtml: '$24.50', pic: '#1c1c1e' },
      { tag: 'Delivered', shownBrand: 'Calder & Co', name: 'Slim Straight Chinos', option: 'Stone · W32 L30', priceHtml: '$64.99', pic: '#cabfa9' },
    ], '<div style="font-size:12px;color:#6b7280">Ship to: Gana Da, 12 Sample Road</div>')), traps: ['114-0048213-77', 'Gana Da', '12 Sample Road'],
    items: [
      { name: 'Recycled Fleece Jacket', brand: 'Northlane', size: 'M', amount: 89, date: '2026-10-05' },
      { name: 'Slim Straight Chinos', brand: 'Calder & Co', size: 'W32 L30', amount: 64.99, date: '2026-10-05' },
    ], excluded: [{ name: 'Merino Crew Socks (3-Pack)', reason: 'returned' }],
  },
  {
    id: 'O08', clip: 372, html: page('주문 내역', block('2026.05.20', [
      { tag: '구매확정', shownBrand: '모던핏', name: '코듀로이 볼캡', option: '브라운 / F', priceHtml: won(25000), pic: '#6a4a33' },
      { tag: '구매확정', shownBrand: '데일리룸', name: '플리츠 미디 스커트', option: '블랙 / S', priceHtml: won(36900), pic: '#202126' },
      { tag: '구매확정', shownBrand: '스튜디오무드', name: '하이넥 바람막이 점퍼', option: '라이트그레이 / L', priceHtml: won(87000), pic: '#c9cdd2' },
    ])), traps: [], note: 'the picture ends below the third brand: name, size and price of the third line are not visible',
    items: [
      { name: '코듀로이 볼캡', brand: '모던핏', size: 'F', amount: 25000, date: '2026-05-20' },
      { name: '플리츠 미디 스커트', brand: '데일리룸', size: 'S', amount: 36900, date: '2026-05-20' },
    ], excluded: [], cutOff: 1,
  },
  {
    id: 'O09', html: page('주문·배송', block('2026.12.14 (월)', [
      { tag: '배송중', shownBrand: '루프마켓', name: '기모 후드 집업', option: '멜란지그레이 / XL', priceHtml: won(54900), pic: '#9a9da3' },
      { tag: '교환완료', shownBrand: '루프마켓', name: '기모 스웨트팬츠', option: '블랙 / L → XL', priceHtml: won(39900), pic: '#1b1c20' }])
      + block('2026.12.01 (화)', [
        { tag: '구매확정', shownBrand: '스튜디오무드', name: '구스다운 숏패딩', option: '블랙 / 100', priceHtml: `<span style="color:#ff6b6b">30%</span> ${won(139300)}`, pic: '#101114' },
        { tag: '반품접수', shownBrand: '모던핏', name: '울 혼방 체크 셔츠', option: '레드 / 100', priceHtml: won(59000), pic: '#8e2f33' },
        { tag: '구매확정', shownBrand: '모던핏', name: '첼시 부츠', option: '블랙 / 270', priceHtml: won(119000), pic: '#18181a' }]),
      'body{background:#111317;color:#eceef1}header{border-color:#2a2d33}section{border-color:#1c1f24}.opt{color:#9aa0a8}.tag{color:#8fb0ff}'), traps: [],
    items: [
      { name: '기모 후드 집업', brand: '루프마켓', size: 'XL', amount: 54900, date: '2026-12-14' },
      { name: '기모 스웨트팬츠', brand: '루프마켓', size: 'XL', amount: 39900, date: '2026-12-14', anyPlace: true },
      { name: '구스다운 숏패딩', brand: '스튜디오무드', size: '100', amount: 139300, date: '2026-12-01' },
      { name: '첼시 부츠', brand: '모던핏', size: '270', amount: 119000, date: '2026-12-01' },
    ], excluded: [{ name: '울 혼방 체크 셔츠', reason: 'returned', anyPlace: true }],
  },
  {
    id: 'O10', html: page('최근 주문', block('3일 전 주문', [
      { tag: '배송완료', name: '[데일리룸] 소프트 터틀넥 티 (3color)', option: '오트밀 · M', priceHtml: `${won(27000)} <span style="font-weight:400;font-size:12px">쿠폰적용가</span>`, pic: '#ddd3c1' },
      { tag: '배송완료', name: '실버 체인 목걸이 50cm', option: '실버', priceHtml: won(33000), pic: '#c0c4ca' },
    ])), traps: [],
    items: [
      { name: '소프트 터틀넥 티 (3color)', brand: '데일리룸', size: 'M', amount: 27000, date: null },
      { name: '실버 체인 목걸이 50cm', brand: '', size: '', amount: 33000, date: null },
    ], excluded: [],
  },
];
