import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// If publication slips, update this one KST posting day before rebuilding.
const noticeDay: string | null = '2026-12-28';
// Change each notice only with its corresponding release. These flags affect text only.
const publishInForce = { closure: false, visits: false };

const copy = {
  ko: {
    notice: '30일 전 변경 예고',
    active: '시행 중',
    dates: (posted: string, start: string) => `공고일 ${posted} · 시행 예정일 ${start} (한국 시간)`,
    closure: '회원 탈퇴 시 공유 옷장의 옷과 사진',
    until: '아래 변경 사항은 시행 예정일보다 일찍 적용하지 않습니다. 예정일이 지나도 새 기준을 실제로 시행할 때까지 기존 탈퇴 기준이 적용됩니다.',
    current: '현재 적용 중',
    rule: '회원이 탈퇴하면 그 회원이 소유자로 기록된 모든 옷의 정보와 사진을 삭제합니다. 함께 쓰는 공유 옷장과 이미 나간 공유 옷장의 옷도 포함됩니다. 옷 정보를 수정하거나 옷을 공유로 표시해도 소유자는 바뀌지 않습니다. 앱에서 다른 구성원에게 옷의 소유권을 넘기는 기능은 없습니다.',
    outfits: '다른 구성원의 옷과 사진, 코디는 남습니다. 삭제된 옷이 들어 있던 코디에서는 그 옷만 빠집니다.',
    reuse: '남아 있는 옷에 같은 파일을 쓰고 있으면 그 파일은 지우지 않습니다.',
    intro: '계정을 삭제하면 계정 기록과 로그인 정보를 바로 지웁니다. 되돌릴 수 없습니다.',
    files: '아래 파일은 바로 삭제를 시도하고, 실패하면 정기적으로 다시 시도합니다.',
    visits: '홈페이지와 소개 페이지 방문 기록',
    wait: '시행 예정일 전에는 아래 방문 기록을 수집하지 않습니다. 예정일이 지나도 방문 기록 기능을 켜기 전까지는 수집하지 않습니다.',
    fields: '방문 횟수와 유입 경로를 파악하기 위해 서버가 홈페이지와 소개 페이지의 열람 기록을 남깁니다. 알려진 자동 요청은 최대한 제외합니다. 기록 저장에 실패해도 서버는 페이지를 전송합니다. 기록 항목은 시각, 연 페이지, 접속 국가, 이전 사이트의 도메인, 기기 종류, 미리 정한 목록에 있는 짧은 출처 코드뿐입니다.',
    excluded: '이 기록에는 IP 주소, 쿠키, 방문자 식별자, URL 원문, 쿼리 문자열, 목록에 없는 출처 값을 저장하지 않습니다.',
    storage: '방문 기록 처리를 맡은 Cloudflare, Inc.(미국, 전 세계 네트워크)는 Cloudflare KV에 저장된 방문별 원본 기록을 90일간 보관한 뒤 삭제합니다. Cloudflare의 기존 접속량 집계는 별도로 계속됩니다.',
  },
  en: {
    notice: '30-day advance notice',
    active: 'In effect',
    dates: (posted: string, start: string) => `Posted ${posted} · Planned start ${start} (KST)`,
    closure: 'Shared closet garments and photos when a member deletes their account',
    until: 'The new rule below will take effect no earlier than the planned start date. Even if that date passes, the current account deletion rule applies until we put the new rule into effect.',
    current: 'Current rule',
    rule: 'When a member deletes their account, we check each garment’s recorded owner. We delete the records and photos for all garments that member owns. This includes garments in shared closets they still use or have left. Editing a garment or marking it as shared does not change its owner. The app has no option to transfer ownership to another member.',
    outfits: 'Other members keep their garments, photos and outfits. If we delete a garment from an outfit, the outfit stays without that garment.',
    reuse: 'If a remaining garment uses the same file, we keep that file.',
    intro: 'When you delete your account, we immediately delete your account records and sign-in data. This cannot be undone.',
    files: 'We try to delete the files below immediately and retry regularly if deletion fails.',
    visits: 'Visits to the homepage and introduction page',
    wait: 'We will not collect the visit records described below before the planned start date. Even if that date passes, collection will not begin until we turn on logging.',
    fields: 'To count visits and understand how people find us, our server records when people open the homepage or introduction page. We exclude known automated requests where possible. If saving a record fails, the server still sends the page. We record only the time, page, country, referring domain, device type and a short source tag from a fixed list.',
    excluded: 'These records exclude IP addresses, cookies, visitor identifiers, raw URLs, query strings and unrecognized source values.',
    storage: 'Our processor, Cloudflare, Inc. (United States, global network), retains raw visit records saved in Cloudflare KV for 90 days and then deletes them. Cloudflare continues to compile its existing traffic totals separately.',
  },
};

type Pages = { privacy: string; deletion: string };
type Language = keyof typeof copy;

function startDay(posted: string) {
  // Do calendar arithmetic on the date label, independent of the build host's time zone.
  const date = new Date(posted + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(posted) || date.toISOString().slice(0, 10) !== posted) {
    throw new Error('Expected a valid KST notice date (YYYY-MM-DD)');
  }
  date.setUTCDate(date.getUTCDate() + 30);
  return date.toISOString().slice(0, 10);
}

function dateTag(day: string, lang: Language) {
  const label = new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'en-US', {
    dateStyle: 'long', timeZone: 'Asia/Seoul',
  }).format(new Date(day + 'T00:00:00+09:00'));
  return `<time datetime="${day}">${label}</time>`;
}

function section(id: string, heading: string, dates: string, paragraphs: string[]) {
  return `<aside class="notice" aria-labelledby="${id}">
  <h2 id="${id}">${heading}</h2>
  <p class="muted">${dates}</p>
  ${paragraphs.filter(Boolean).map(text => `<p>${text}</p>`).join('\n  ')}
</aside>`;
}

function replaceOnce(html: string, pattern: RegExp, replacement: string) {
  if (html.match(pattern)?.length !== 1) throw new Error(`Expected one policy slot: ${pattern}`);
  return html.replace(pattern, replacement);
}

export function renderPolicyPages(
  pages: Pages, posted: string | null = noticeDay, now = new Date(), inForce = publishInForce
): Pages {
  const anyActive = inForce.closure || inForce.visits;
  if (posted === null) {
    if (anyActive) throw new Error('Cannot publish without a notice date');
    return pages;
  }
  const start = startDay(posted);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(now);
  if (anyActive && today < start) throw new Error('The 30-day notice period has not elapsed');
  if (today < posted) return pages;

  const result = { ...pages };
  for (const lang of ['ko', 'en'] as const) {
    const c = copy[lang];
    const dates = c.dates(dateTag(posted, lang), dateTag(start, lang));
    const closure = section(`closure-${lang}`, `${inForce.closure ? c.active : c.notice} · ${c.closure}`, dates,
      [inForce.closure ? '' : c.until, c.rule, c.outfits, c.reuse]);
    const visits = section(`visits-${lang}`, `${inForce.visits ? c.active : c.notice} · ${c.visits}`, dates,
      [inForce.visits ? '' : c.wait, c.fields, c.excluded, c.storage]);

    for (const page of ['privacy', 'deletion'] as const) {
      const slot = new RegExp(`<!-- policy-notices-${lang} -->`, 'g');
      result[page] = replaceOnce(result[page], slot, page === 'privacy' ? closure + '\n' + visits : closure);
      const oldRule = new RegExp(`<li data-closure="${lang}">([^<]+)</li>`, 'g');
      result[page] = replaceOnce(result[page], oldRule, inForce.closure ? '' : `<li><strong>${c.current}</strong> · $1</li>`);
    }
    if (inForce.closure) {
      result.deletion = replaceOnce(result.deletion, new RegExp(`<p class="muted" data-deletion-intro="${lang}">[^<]+</p>`, 'g'),
        `<p class="muted">${c.intro}</p>`);
      result.deletion = replaceOnce(result.deletion, new RegExp(`<p data-deletion-files="${lang}">[^<]+</p>`, 'g'),
        `<p>${c.files} ${c.reuse}</p>`);
    }
  }
  return result;
}

export function writePolicyPages(outDir: string) {
  const privacy = join(outDir, 'privacy/index.html');
  const deletion = join(outDir, 'account-deletion/index.html');
  const pages = { privacy: readFileSync(privacy, 'utf8'), deletion: readFileSync(deletion, 'utf8') };
  const result = renderPolicyPages(pages);
  if (result === pages) return;
  writeFileSync(privacy, result.privacy);
  writeFileSync(deletion, result.deletion);
}
