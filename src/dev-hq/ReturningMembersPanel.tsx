import { useCallback, useEffect, useRef, useState } from 'react';
import type { DevHqLocale } from './devHqTypes';

interface Count {
  hidden?: boolean;
  members?: number;
  returned?: number;
  percent?: number | null;
}
interface Group extends Count {
  key: string;
}
interface Counted {
  total: Count;
  groups: Group[];
}
interface Report {
  minGroup: number;
  asOf: string;
  weeksAsOf: string;
  recordingFrom: string | null;
  members: Counted;
  weeks: (Counted & { week: number; firstDay: number; lastDay: number })[];
}

export function ReturningMembersPanel({
  locale,
  chairmanToken,
}: {
  locale: DevHqLocale;
  chairmanToken: string;
}) {
  const isKo = locale === 'ko';
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<'' | 'sign-in' | 'load'>('');
  const requestSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setFailed('');
    let next: Report | null = null;
    let problem: '' | 'sign-in' | 'load' = '';
    try {
      const token = chairmanToken.trim();
      const res = await fetch('/api/dev-hq/returning-members', {
        credentials: 'include',
        cache: 'no-store',
        headers: { Accept: 'application/json', ...(token ? { 'X-Chairman-Token': token } : {}) },
      });
      const json = res.ok ? await res.json() : null;
      if (json?.ok === true && Array.isArray(json.weeks)) next = json as Report;
      else problem = res.status === 403 ? 'sign-in' : 'load';
    } catch {
      problem = 'load';
    }
    if (requestSeqRef.current !== seq) return;
    setReport(next);
    setFailed(problem);
    setLoading(false);
  }, [chairmanToken]);

  useEffect(() => {
    void load();
    return () => {
      requestSeqRef.current += 1;
    };
  }, [load]);

  const tooFew = isKo ? '가림' : 'Hidden';
  const people = (n = 0) => (isKo ? `${n.toLocaleString('ko-KR')}명` : n.toLocaleString('en-US'));
  const groupName = (key: string) =>
    key === '0' ? (isKo ? '옷 없음' : 'No clothes') : isKo ? `옷 ${key.replace('+', '벌 이상').replace('-', '~')}${key.endsWith('+') ? '' : '벌'}` : `${key} clothes`;
  const returnedText = (c: Count) =>
    c.hidden
      ? tooFew
      : c.members
        ? isKo
          ? `${people(c.members)} 중 ${people(c.returned)} (${c.percent}%)`
          : `${people(c.returned)} of ${people(c.members)} (${c.percent}%)`
        : people(0);

  const block = (title: string, counted: Counted, text: (c: Count) => string) => (
    <div className="devhq-devmon-row devhq-retention-row" key={title}>
      <div className="devhq-devmon-row-top">
        <span className="devhq-devmon-row-title">{title}</span>
        <span className="devhq-retention-count">{text(counted.total)}</span>
      </div>
      {counted.groups.map((g) => (
        <div className="devhq-devmon-row-top devhq-retention-meta" key={g.key}>
          <span className="devhq-devmon-time">{groupName(g.key)}</span>
          <span className="devhq-devmon-time">{text(g)}</span>
        </div>
      ))}
    </div>
  );

  return (
    <div className="devhq-devmon-list devhq-retention-panel" data-devhq-returning="true">
      <div className="devhq-retention-head">
        <p className="devhq-retention-note">
          {isKo
            ? '가입하고 1주 뒤와 4주 뒤에 앱을 다시 연 회원 수입니다.'
            : 'Members who opened the app again one week and four weeks after sign-up.'}
        </p>
        <button
          type="button"
          className="devhq-retention-refresh"
          disabled={loading}
          onClick={() => void load()}
        >
          {loading ? '…' : isKo ? '새로고침' : 'Refresh'}
        </button>
      </div>

      {failed ? (
        <div className="devhq-devmon-empty" role="alert">
          {failed === 'sign-in'
            ? isKo ? '의장 로그인 후 볼 수 있습니다.' : 'Sign in as Chairman to view.'
            : isKo ? '불러오지 못했습니다.' : 'Could not load.'}
        </div>
      ) : !report ? (
        <div className="devhq-devmon-empty">{isKo ? '불러오는 중…' : 'Loading…'}</div>
      ) : (
        <>
          {report.recordingFrom ? (
            <p className="devhq-retention-note">
              {isKo
                ? `${report.weeksAsOf} 0시 기준입니다. 셀 회원이 ${report.minGroup}명 이상 달라질 때만 새 숫자로 바꿉니다. 탈퇴한 회원은 빠져 있어 비율이 실제보다 높게 나옵니다.`
                : `As of ${report.weeksAsOf} 00:00 in Korea. They change only when at least ${report.minGroup} members make the difference. Deleted accounts are missing, so the shares read higher than they are.`}
            </p>
          ) : null}
          {report.recordingFrom ? (
            report.weeks.map((w) =>
              block(
                isKo
                  ? `${w.week}주 뒤 (가입 ${w.firstDay}~${w.lastDay}일 뒤)`
                  : `Week ${w.week} (${w.firstDay} to ${w.lastDay} days after sign-up)`,
                w,
                returnedText
              )
            )
          ) : (
            <div className="devhq-devmon-empty">
              {isKo
                ? '아직 기록하지 않습니다. 개인정보처리방침에 알린 뒤 시작합니다.'
                : 'Not recorded yet. It starts after notice in the privacy policy.'}
            </div>
          )}
          {block(isKo ? '지금 회원' : 'Members now', report.members, (c) => (c.hidden ? tooFew : people(c.members)))}
          <p className="devhq-retention-note">
            {isKo
              ? `지금 회원은 ${report.asOf} 0시 기준이고 월요일마다 바뀝니다. 옷 수는 지금 남아 있는 옷으로 셉니다. ${report.minGroup}명보다 적은 묶음이 하나라도 있으면 옷 수별 숫자를 모두 가립니다. 관리자, 의장, 체험 계정은 뺍니다.`
              : `Members now: as of ${report.asOf} 00:00 in Korea, updated on Mondays. Groups go by the clothes members still have. If any group has fewer than ${report.minGroup} members, the whole split by clothes is hidden. Admin, owner and demo accounts are left out.`}
            {report.recordingFrom ? (isKo ? ` ${report.recordingFrom}부터 기록했습니다.` : ` Recorded since ${report.recordingFrom}.`) : ''}
          </p>
        </>
      )}
    </div>
  );
}
