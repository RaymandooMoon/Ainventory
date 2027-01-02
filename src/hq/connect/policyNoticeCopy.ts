import type { HqLang } from '../hqCopy.ts';

export const ADMIN_KEY_NOTICE = {
  en: {
    title: 'Our terms and privacy policy change on 27 January 2027 (Korean time)',
    changes: [
      'From 27 January 2027 (KST), you must be at least 16 to add or replace an OpenAI or Anthropic admin key. From that date, we also ask office owners to confirm they’re 16 or older for existing keys.',
      'We keep your account ID and the time you confirm for each key. Keys already added keep working while they wait for this answer.',
      'If you added or replaced one in someone else’s office before that date, it stays there when you delete your account, because we keep no lasting record of who added it.',
      'From 27 January 2027 (KST), the terms and privacy policy name a Google account as the only way to sign up. GitHub sign-up isn’t available.',
    ],
  },
  ko: {
    title: '2027년 1월 27일(한국 시간)에 이용약관과 개인정보처리방침이 바뀝니다',
    changes: [
      '2027년 1월 27일(한국 시간)부터 OpenAI 또는 Anthropic 관리자 키를 등록하거나 교체하려면 만 16세 이상이어야 합니다. 이날부터 이미 등록된 키에 대해서도 사무실 소유자에게 만 16세 이상인지 묻습니다.',
      '키마다 확인한 사람의 계정 ID와 확인 시각을 보관합니다. 이미 등록된 키는 확인을 기다리는 동안에도 계속 동작합니다.',
      '2027년 1월 27일 전에 다른 사람 사무실에 등록하거나 교체한 키는 계정과 키를 잇는 기록이 없어, 계정을 삭제해도 그 사무실에 남습니다.',
      '2027년 1월 27일(한국 시간)부터 이용약관과 개인정보처리방침에 가입 방법을 Google 계정으로만 적습니다. GitHub 가입은 열려 있지 않습니다.',
    ],
  },
} as const;

/** The general notice includes the later admin key change until the new texts take effect. */
export const POLICY_NOTICE_COPY: Readonly<Record<HqLang, Readonly<{ title: string; changes: readonly string[]; until: string; terms: string; privacy: string }>>> = {
  en: {
    title: 'Our terms and privacy policy change on 4 January 2027 (Korean time)',
    changes: [
      'They name the operator and privacy officer: Raymond Moon, an individual developer.',
      'Only new members need to confirm they’re 14 or older at sign-up. We keep the time they confirm.',
      ...ADMIN_KEY_NOTICE.en.changes,
      'They say that an Anthropic Console admin key can’t be made read-only and can also manage your organization.',
      'They list everything we keep when a sign-up is refused or an account is deleted.',
      'They say that copies in automatic backups go when those backups expire, not the moment you delete your account.',
      'They correct what Cloudflare does for us: it routes website traffic.',
    ],
    until: 'Until 3 January 2027 (Korean time) the present texts apply. If you don’t agree, you can delete your account before then: sign in and open Account at the bottom of this page. Questions: raymond@ainvtry.com.',
    terms: 'Read the new terms',
    privacy: 'Read the new privacy policy',
  },
  ko: {
    title: '2027년 1월 4일(한국 시간)에 이용약관과 개인정보처리방침이 바뀝니다',
    changes: [
      '운영자와 개인정보 보호책임자가 Raymond Moon(개인 개발자)이라고 적습니다.',
      '처음 가입하는 분께만 만 14세 이상인지 한 번 묻고, 확인한 시각을 보관합니다.',
      ...ADMIN_KEY_NOTICE.ko.changes,
      'Anthropic Console 관리자 키는 읽기 전용으로 만들 수 없고 조직을 관리하는 권한도 가진다고 적습니다.',
      '가입을 거절하거나 계정을 삭제할 때 남는 기록의 항목을 모두 적습니다.',
      '계정을 삭제해도 자동 백업에 있던 사본은 그 백업이 만료될 때 지워진다고 적습니다.',
      'Cloudflare에 맡기는 일을 웹 트래픽 전달로 바로잡습니다.',
    ],
    until: '2027년 1월 3일(한국 시간)까지는 지금 글이 적용됩니다. 동의하지 않으면 그 전에 계정을 삭제할 수 있습니다. 로그인한 뒤 이 화면 맨 아래의 계정에서 지웁니다. 문의: raymond@ainvtry.com',
    terms: '바뀌는 이용약관 보기',
    privacy: '바뀌는 개인정보처리방침 보기',
  },
};

/** The terms give one retention period for two kinds of record. Shown until the corrected sentence takes effect. */
export const RETENTION_NOTICE = {
  en: {
    title: 'One sentence in our terms changes on 2 February 2027 (Korean time)',
    now: 'Now: 7 days of usage, approval and activity history.',
    next: 'New: 7 days of usage, approval requests and activity log. We keep each AI’s past work logs for 90 days.',
    why: 'We already keep each AI’s past work logs for 90 days, as the privacy policy says. The terms left this out. The periods themselves do not change.',
    until: 'Until 1 February 2027 (Korean time) the present sentence stays. If you don’t agree, you can delete your account before then: sign in and open Account at the bottom of this page. Questions: raymond@ainvtry.com.',
    terms: 'Read the terms of 2 February',
  },
  ko: {
    title: '2027년 2월 2일(한국 시간)에 이용약관의 한 문장이 바뀝니다',
    now: '지금: 사용량·승인·활동 기록 7일 보관.',
    next: '바뀐 뒤: 사용량·승인 요청·감사 로그 7일 보관. AI별 지난 일 기록은 90일 보관합니다.',
    why: 'AI별 지난 일 기록은 개인정보처리방침에 적힌 대로 지금도 90일 동안 보관합니다. 이용약관에 빠져 있던 것을 적습니다. 보관 기간 자체는 바뀌지 않습니다.',
    until: '2027년 2월 1일(한국 시간)까지는 지금 문장이 그대로입니다. 동의하지 않으면 그 전에 계정을 삭제할 수 있습니다. 로그인한 뒤 이 화면 맨 아래의 계정에서 지웁니다. 문의: raymond@ainvtry.com',
    terms: '2월 2일 이용약관 보기',
  },
} as const;
