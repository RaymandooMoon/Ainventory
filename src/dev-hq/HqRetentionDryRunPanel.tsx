import { useCallback, useEffect, useRef, useState } from 'react';
import type { DevHqLocale } from './devHqTypes';
import {
  fetchHqRetentionDryRun,
  hqRetentionBucketLabel,
  type HqRetentionDryRun,
} from './hqRetentionDryRunApi';

const DAY_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function formatLocalDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function formatCutoff(cutoff: string): string {
  if (DAY_ONLY_RE.test(cutoff)) return cutoff;
  return formatLocalDateTime(cutoff);
}

export function HqRetentionDryRunPanel({
  locale,
  chairmanToken,
}: {
  locale: DevHqLocale;
  chairmanToken: string;
}) {
  const isKo = locale === 'ko';
  const [data, setData] = useState<HqRetentionDryRun | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const requestSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setLoading(true);
    setErrorStatus(null);
    const result = await fetchHqRetentionDryRun(chairmanToken);
    if (requestSeqRef.current !== seq) return;
    // `in` narrows the result union under the non-strict checkJs config too.
    if ('data' in result) {
      setData(result.data);
      setErrorStatus(null);
    } else {
      setData(null);
      setErrorStatus(result.status);
    }
    setLoading(false);
  }, [chairmanToken]);

  useEffect(() => {
    void load();
    return () => {
      requestSeqRef.current += 1;
    };
  }, [load]);

  const numberLocale = isKo ? 'ko-KR' : 'en-US';

  return (
    <div className="devhq-devmon-list devhq-retention-panel" data-devhq-retention="true">
      <div className="devhq-retention-head">
        <p className="devhq-retention-note">
          {isKo
            ? '삭제하지 않고 지금 지우면 몇 건인지 셉니다.'
            : 'Counts what a purge would delete now. Nothing is deleted.'}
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

      {errorStatus !== null ? (
        <div className="devhq-devmon-empty" role="alert">
          {errorStatus === 403
            ? isKo
              ? '의장 로그인 후 볼 수 있습니다.'
              : 'Sign in as Chairman to view.'
            : isKo
              ? '불러오지 못했습니다.'
              : 'Could not load.'}
        </div>
      ) : !data ? (
        <div className="devhq-devmon-empty">{isKo ? '불러오는 중…' : 'Loading…'}</div>
      ) : (
        <>
          <div className="devhq-devmon-row devhq-retention-summary">
            <div className="devhq-devmon-row-top">
              <span className="devhq-devmon-time">
                {isKo ? '측정 시각' : 'Measured at'} {formatLocalDateTime(data.generatedAt)}
              </span>
              <span className="devhq-retention-count devhq-retention-total">
                {isKo
                  ? `합계 ${data.totalRows.toLocaleString(numberLocale)}건`
                  : `Total ${data.totalRows.toLocaleString(numberLocale)}`}
              </span>
            </div>
          </div>

          {data.categories.map((cat) => (
            <div
              key={`${cat.bucket}:${cat.table}:${cat.cutoff}`}
              className="devhq-devmon-row devhq-retention-row"
            >
              <div className="devhq-devmon-row-top">
                <span className="devhq-devmon-row-title">
                  {hqRetentionBucketLabel(cat.bucket, isKo)}
                </span>
                <span className="devhq-retention-count">
                  {cat.rows.toLocaleString(numberLocale)}
                </span>
              </div>
              <div className="devhq-devmon-row-top devhq-retention-meta">
                <span className="devhq-devmon-time">{cat.table}</span>
                <span className="devhq-devmon-time">
                  {isKo ? '기준' : 'Cutoff'} {formatCutoff(cat.cutoff)}
                </span>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
