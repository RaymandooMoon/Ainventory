// Screen text is untrusted. Strip identifiers before extracting fields or truncating strings.
const PRIVATE_TEXT = [
  /(?:[\p{L}\p{N}._%+-]+)\s*@\s*[\p{L}\p{N}_-]+(?:\s*\.\s*[\p{L}\p{N}_-]+)+/gu,
  /(?:e-?mail|이메일|연락처|휴대전화|전화번호)\s*[:：]\s*/giu,
  /(?:수령인|수취인|주문자|받는\s*(?:분|사람)|성명|이름|배송지|주소|(?:recipient|customer|address|(?:full )?name)(?=\s*[:：])|ship(?:ping)?\s+to)\s*[:：-]?[^|;\n]*/giu,
  /(?:서울|인천|대구|대전|부산|광주|울산|세종|제주)(?:특별자치시|특별시|광역시|시)?\s+[가-힣]+(?:구|군|시)\s*[^|;\n]*/gu,
  /(?:[가-힣]+(?:도|시|군|구|읍|면)\s+){0,4}[가-힣\d]+(?:대로|로|길|동|리)\s*\d[^|;\n]*/gu,
  /(?:우편번호|zip(?:\s+code)?)\s*[:：]?\s*\d{5}(?:-\d{4})?|\d+동\s*\d+호|\d+호\b/giu,
  /\bP\.?\s*O\.?\s+Box\s+\d+[^|;\n]*/giu,
  /\d+[-\w]*\s+(?:[\w.-]+\s+){1,6}(?:st(?:reet)?|rd|road|ave(?:nue)?|lane|ln|dr(?:ive)?|blvd|boulevard|way|court|ct)\b[^|;\n]*/giu,
  /(?:주문\s*(?:번호|ID|No\.?|#)|\b(?:order|ord)[ _-]*(?:number|no\.?|id)?\b|#(?=\w*\d))\s*[:#.-]?\s*(?=[a-z._-]*\d)[a-z\d._-]+(?:[ .-]+\d+)*/giu,
  /(?:\b(?:card|tel|phone|mobile)\b|카드|휴대폰|연락처|전화)(?:\s*번호)?\s*[:#.-]?\s*[+()\d*•xX. -]*\d[()\d*•xX. -]*/giu,
  /(?<!\d)(?:\+?82[ .-]?)?0?1[016789][ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/gu,
  /(?:[\dXx*•●]{4}[ .-]*){2,4}[\dXx*•●]{4}(?![ .-]*[\dXx*•●])/gu,
  /[+(]?(?:[\d*•][ .()–-]*){6,}[\d*•]|(?:[xX*•][ .-]*){4,}\d{4}/gu,
  /\b(?=[a-z\d-]*\d{5})[a-z]+[-\d]+\b/giu,
];

export function cleanOrderText(value) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  let text = value.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\p{Cc}/gu, ' ');
  for (const pattern of PRIVATE_TEXT) text = text.replace(pattern, ' ');
  if (text.includes('@')) return '';
  text = text.replace(/(?:\+|\(\s*\)|\[\s*\]|\s)+$/gu, '').replace(/\s+/gu, ' ').trim();
  return /[\p{L}\p{N}]/u.test(text) ? text.slice(0, 160) : '';
}

export function normalizePurchaseDate(value, today = new Date().toISOString().slice(0, 10)) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})[일.]?$/u.exec(value.trim());
  if (!match || match[1] === '0000') return null;
  const date = match[1] + '-' + match[2].padStart(2, '0') + '-' + match[3].padStart(2, '0');
  const parsed = new Date(date);
  return date <= today && Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(date) ? date : null;
}

const currencies = new Set(Intl.supportedValuesOf('currency'));

export function normalizeLinePrice(line) {
  if (!line || line.is_order_total || line.price_is_total || (line.price_scope && line.price_scope !== 'line')) return null;
  const basis = line.price_basis || 'unknown';
  if (!['paid', 'listed', 'unknown'].includes(basis)) return null;
  const raw = line.price_amount;
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  const amountText = String(raw).trim();
  const printed = cleanOrderText(line.currency).toUpperCase();
  const symbolCurrency = /[₩원]/u.test(amountText) ? 'KRW' : amountText.startsWith('€') ? 'EUR' : '';
  if (symbolCurrency && printed && symbolCurrency !== printed) return null;
  const currency = printed || symbolCurrency;
  if (!currencies.has(currency)) return null;
  const match = /^(?:₩|\$|€|£|¥)?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*원?$/u.exec(amountText);
  if (!match) return null;
  const amount = Number(match[1].replaceAll(',', '') + '.' + (match[2] || '0'));
  if (amount >= 1e9 || (currency === 'KRW' && !Number.isInteger(amount))) return null;
  return { amount, currency, basis };
}
