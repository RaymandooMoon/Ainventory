import { useId, useState } from 'react';
import { Camera, Check, Images, Plus } from 'lucide-react';
import {
  FIRST_FORTY_GOAL,
  FIRST_OUTFIT_GOAL,
  FIRST_OUTFIT_KINDS,
  nextFirstFortyGoal,
  type FirstFortySummary,
} from '../../services/firstFortyQuest.ts';
import { tx } from '../../utils/i18n.ts';
import { VisionStartAllowanceNotice } from '../common/VisionStartAllowanceNotice.tsx';
import { kindLabel, missingKindsText } from './firstFortyCopy.ts';
import './FirstForty.css';

export interface FirstFortyLook {
  /** The stage shows tomorrow (not today). */
  readonly isTomorrow: boolean;
  readonly pending: boolean;
  /** Clothes on the stage, and how many of them came with the app. */
  readonly itemCount: number;
  readonly givenByAppCount: number;
  readonly canSwap: boolean;
  readonly planning: boolean;
  readonly planned: boolean;
  readonly onShowTomorrow: () => void;
  readonly onSwap: () => void;
  readonly onPlan: () => void;
}

interface FirstFortyCardProps {
  readonly lang: string;
  readonly summary: FirstFortySummary;
  readonly hasOwnPhoto: boolean;
  readonly look: FirstFortyLook;
  readonly onAddOne: () => void;
  readonly onAddMany: () => void;
  readonly onClose: () => void;
}

const TENS = [10, 20, 30, 40] as const;

/** Two things the member already did stand in front, drawn differently because they are no garments. */
function FirstTenTrack({ lang, count, hasOwnPhoto }: { lang: string; count: number; hasOwnPhoto: boolean }) {
  const doneSteps = hasOwnPhoto ? 2 : 1;
  return (
    <>
      <div className="ff-track">
        <span className="ff-done" aria-hidden="true">
          {Array.from({ length: doneSteps }, (_, index) => (
            <span key={index} className="ff-cell is-done">
              <Check size={13} strokeWidth={2.4} />
            </span>
          ))}
        </span>
        <div
          className="ff-cells"
          role="progressbar"
          aria-label={tx(lang, '내일 코디까지 넣은 옷', "Clothes added toward tomorrow's outfit")}
          aria-valuemin={0}
          aria-valuemax={FIRST_OUTFIT_GOAL}
          aria-valuenow={count}
          aria-valuetext={tx(lang, `10벌 중 ${count}벌`, `${count} of 10`)}
        >
          {Array.from({ length: FIRST_OUTFIT_GOAL }, (_, index) => (
            <span key={index} className={`ff-cell ${index < count ? 'is-filled' : ''}`} aria-hidden="true" />
          ))}
        </div>
      </div>
      <p className="ff-note">
        {hasOwnPhoto
          ? tx(
              lang,
              `앞 2칸은 이미 한 일이에요. 가입은 내 옷장을 만드는 데, 내 사진은 코디를 입혀 보는 데 쓰여요. 옷이 아니라서 수에는 넣지 않았고, 옷은 지금 ${count}벌이에요.`,
              `The first two boxes are things you already did. Signing up made your closet, and your photo is used to try outfits on. They are not clothes and are not counted. You have ${count} so far.`
            )
          : tx(
              lang,
              `앞 1칸은 이미 한 일이에요. 가입은 내 옷장을 만드는 데 쓰여요. 옷이 아니라서 수에는 넣지 않았고, 옷은 지금 ${count}벌이에요.`,
              `The first box is something you already did. Signing up made your closet. It is not clothing and is not counted. You have ${count} so far.`
            )}
      </p>
    </>
  );
}

function TensTrack({ lang, count }: { lang: string; count: number }) {
  return (
    <div
      className="ff-tens"
      role="progressbar"
      aria-label={tx(lang, '40벌까지 넣은 옷', 'Clothes added toward 40')}
      aria-valuemin={0}
      aria-valuemax={FIRST_FORTY_GOAL}
      aria-valuenow={count}
      aria-valuetext={tx(lang, `40벌 중 ${count}벌`, `${count} of 40`)}
    >
      {TENS.map((goal) => {
        const part = Math.min(1, Math.max(0, (count - (goal - 10)) / 10));
        const reached = count >= goal;
        return (
          <span key={goal} className="ff-ten" aria-hidden="true">
            {goal > 10 && (
              <span className="ff-ten-bar">
                <span style={{ width: `${part * 100}%` }} />
              </span>
            )}
            <span className={`ff-ten-dot ${reached ? 'is-reached' : ''}`}>
              {reached ? <Check size={15} strokeWidth={2.4} /> : goal}
            </span>
          </span>
        );
      })}
    </div>
  );
}

function KindTiles({ lang, summary, onAdd }: { lang: string; summary: FirstFortySummary; onAdd: () => void }) {
  const firstTen = summary.count < FIRST_OUTFIT_GOAL;
  const isEn = lang === 'en';
  return (
    <div className="ff-kinds">
      {FIRST_OUTFIT_KINDS.map(({ kind, wanted }) => {
        const have = summary.kinds[kind];
        const open = firstTen && have < wanted;
        const label = kindLabel(kind, lang);
        return (
          <button
            key={kind}
            type="button"
            className="ff-kind"
            aria-label={
              open
                ? tx(lang, `${label} 넣기, ${wanted}벌 중 ${have}벌`, `Add ${label.toLowerCase()}, ${have} of ${wanted}`)
                : tx(lang, `${label} 넣기, 지금 ${have}벌`, `Add ${label.toLowerCase()}, ${have} so far`)
            }
            onClick={onAdd}
          >
            <span className="ff-kind-name">{label}</span>
            <span className="ff-kind-count">{open ? `${have} / ${wanted}` : isEn ? have : `${have}벌`}</span>
            <Plus size={16} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

/** Says how the numbers were made where a member could count differently. */
function CountNotes({ lang, summary }: { lang: string; summary: FirstFortySummary }) {
  const { dresses, others, givenByApp } = summary;
  const notes = [
    dresses > 0 &&
      tx(
        lang,
        `원피스 ${dresses}벌은 상의와 하의 양쪽에 보여요. 전체 수에는 한 번만 셌어요.`,
        `Dresses (${dresses}) show under both tops and bottoms. They count once in the total.`
      ),
    others > 0 &&
      tx(lang, `가방이나 모자 같은 다른 종류 ${others}개도 전체 수에 들어가요.`, `Other kinds such as bags or hats (${others}) count in the total too.`),
    givenByApp > 0 &&
      tx(lang, `처음에 넣어 드린 옷 ${givenByApp}벌은 세지 않았어요.`, `The ${givenByApp} starter clothes we added are not counted.`),
  ].filter(Boolean);
  return notes.length > 0 ? <p className="ff-note">{notes.join(' ')}</p> : null;
}

function LookActions({ lang, look, leads }: { lang: string; look: FirstFortyLook; leads: boolean }) {
  return (
    <div className="ff-actions">
      {look.canSwap && (
        <button type="button" className="ff-btn" onClick={look.onSwap}>
          {tx(lang, '다른 코디', 'Another outfit')}
        </button>
      )}
      <button
        type="button"
        className={`ff-btn ${leads ? 'is-primary' : ''}`}
        disabled={look.planning || look.planned}
        onClick={look.onPlan}
      >
        {look.planned && <Check size={16} aria-hidden="true" />}
        {look.planned
          ? tx(lang, '추가했어요', 'Added')
          : look.planning
            ? tx(lang, '추가하는 중이에요', 'Adding')
            : tx(lang, '내일 예정에 추가', "Add to tomorrow's plan")}
      </button>
    </div>
  );
}

function resolveLookText(lang: string, summary: FirstFortySummary, look: FirstFortyLook) {
  if (summary.missing.length > 0) {
    return {
      ready: false,
      title: missingKindsText(summary.missing, lang),
      sub: tx(
        lang,
        `지금 ${summary.count}벌이에요. 넣으면 내일 코디를 보여 드려요.`,
        `You have ${summary.count} items. Add some and we will show tomorrow's outfit.`
      ),
    };
  }
  if (!look.isTomorrow) {
    return {
      ready: false,
      title: tx(lang, '내일 코디를 볼 수 있어요', "Tomorrow's outfit is ready to see"),
      sub: tx(lang, '내일 날씨에 맞춰 골라요.', "Picked for tomorrow's weather."),
    };
  }
  if (look.itemCount === 0) {
    return look.pending
      ? { ready: false, title: tx(lang, '내일 코디를 고르고 있어요', "Picking tomorrow's outfit"), sub: '' }
      : {
          ready: false,
          title: tx(lang, '지금 있는 옷으로는 내일 코디를 못 골랐어요', "We could not pick an outfit for tomorrow from these clothes"),
          sub: tx(lang, '세탁 바구니에 든 옷은 빼고 골라요.', 'Clothes in the laundry basket are left out.'),
        };
  }
  return {
    ready: true,
    title: tx(lang, `${summary.count}벌로 만든 내일 코디예요`, `Tomorrow's outfit from your ${summary.count} items`),
    sub:
      look.givenByAppCount > 0
        ? tx(lang, `처음에 넣어 드린 옷 ${look.givenByAppCount}벌도 들어 있어요.`, `It includes ${look.givenByAppCount} starter clothes we added.`)
        : tx(lang, '넣은 옷으로만 골랐어요.', 'Picked only from clothes you added.'),
  };
}

export default function FirstFortyCard({
  lang,
  summary,
  hasOwnPhoto,
  look,
  onAddOne,
  onAddMany,
  onClose,
}: FirstFortyCardProps) {
  const titleId = useId();
  const nextId = useId();
  const [continued, setContinued] = useState(false);
  const { count } = summary;
  const firstTen = count < FIRST_OUTFIT_GOAL;
  const goal = nextFirstFortyGoal(count);
  const left = goal - count;
  const lookText = resolveLookText(lang, summary, look);
  // At exactly ten the outfit leads; before and after, the way to the next goal does.
  const lookLeads = count === FIRST_OUTFIT_GOAL;
  const canLook = summary.missing.length === 0;
  const showAdd = !lookLeads || continued || !canLook;
  const goalTitle = firstTen
    ? tx(lang, `내일 코디까지 ${left}벌 남았어요`, `${left} more until tomorrow's outfit`)
    : tx(lang, `${goal}벌까지 ${left}벌 남았어요`, `${left} more to reach ${goal}`);

  const lookBlock = (
    <div className={lookLeads ? 'ff-look' : 'ff-look is-row'}>
      <div>
        {lookLeads ? (
          <h2 id={titleId} className="ff-title" aria-live="polite">{lookText.title}</h2>
        ) : (
          <h3 className="ff-subtitle" aria-live="polite">{lookText.title}</h3>
        )}
        {lookText.sub && <p className="ff-note">{lookText.sub}</p>}
      </div>
      {lookText.ready && <LookActions lang={lang} look={look} leads={lookLeads} />}
      {!look.isTomorrow && canLook && (
        <div className="ff-actions">
          <button type="button" className={`ff-btn ${lookLeads ? 'is-primary' : ''}`} onClick={look.onShowTomorrow}>
            {tx(lang, '내일 코디 보기', "See tomorrow's outfit")}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <section className="ff-card" data-testid="first-forty-card" aria-labelledby={titleId}>
      {lookLeads ? (
        <>
          {lookBlock}
          <div className="ff-next">
            <div>
              <h3 className="ff-subtitle">{tx(lang, `다음은 ${goal}벌까지`, `Next: ${goal}`)}</h3>
              <p className="ff-note">
                {tx(lang, '옷이 늘면 코디에 나올 옷도 늘어요.', 'More clothes give your outfits more to choose from.')}
              </p>
            </div>
            {canLook && (
              <button
                type="button"
                className="ff-btn"
                aria-expanded={continued}
                aria-controls={nextId}
                onClick={() => setContinued((open) => !open)}
              >
                {continued ? tx(lang, '접기', 'Close') : tx(lang, '이어서 넣기', 'Keep adding')}
              </button>
            )}
          </div>
        </>
      ) : (
        <div>
          <h2 id={titleId} className="ff-title" aria-live="polite">{goalTitle}</h2>
          <p className="ff-note">
            {firstTen
              ? tx(lang, '자주 입는 옷부터 종류별로 넣어 주세요.', 'Start with what you wear often, a few of each kind.')
              : tx(lang, `지금 ${count}벌이에요. 마지막 목표는 40벌이에요.`, `You have ${count}. The last goal is 40.`)}
          </p>
        </div>
      )}

      <div id={nextId} className="ff-add" hidden={!showAdd}>
        {firstTen ? (
          <FirstTenTrack lang={lang} count={count} hasOwnPhoto={hasOwnPhoto} />
        ) : (
          <TensTrack lang={lang} count={count} />
        )}
        <KindTiles lang={lang} summary={summary} onAdd={onAddOne} />
        <CountNotes lang={lang} summary={summary} />
        <div className="ff-actions">
          <button type="button" className="ff-btn is-primary" onClick={onAddOne}>
            <Camera size={17} aria-hidden="true" />
            {tx(lang, '한 벌 찍기', 'One photo')}
          </button>
          <button type="button" className="ff-btn" onClick={onAddMany}>
            <Images size={17} aria-hidden="true" />
            {tx(lang, '사진 여러 장', 'Several photos')}
          </button>
        </div>
        <VisionStartAllowanceNotice lang={lang} className="ff-note" />
      </div>

      {!firstTen && !lookLeads && lookBlock}

      <button type="button" className="ff-later" onClick={onClose}>
        {tx(lang, '나중에 할게요', 'Maybe later')}
      </button>
    </section>
  );
}
