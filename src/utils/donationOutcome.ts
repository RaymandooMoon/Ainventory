import type { GarmentRecord } from '../contracts/carbonDesignContract.ts';
import { tx } from './i18n.ts';

export type DonationItemResult =
  | {
      status: 'saved';
      garment: GarmentRecord;
    }
  | {
      status: 'queued';
      garment: GarmentRecord;
    }
  | {
      status: 'failed';
      id: number;
      error?: string;
    };

export interface DonationBatchOutcome {
  saved: GarmentRecord[];
  queued: GarmentRecord[];
  failedIds: Set<number>;
  firstError: string;
}

export interface DonationOutcomeCounts {
  saved: number;
  queued: number;
  failed: number;
}

function enItemWord(count: number): string {
  return count === 1 ? 'item' : 'items';
}

function formatQueuedSentence(queued: number, lang: string): string {
  return tx(
    lang,
    `${queued}벌은 연결되면 기부 완료로 저장돼요. 아직 서버에는 저장되지 않았어요.`,
    `${queued} ${enItemWord(queued)} will be saved as donated once you are back online. Not saved on the server yet.`
  );
}

export function summarizeDonationResults(
  results: readonly DonationItemResult[]
): DonationBatchOutcome {
  const saved: GarmentRecord[] = [];
  const queued: GarmentRecord[] = [];
  const failedIds = new Set<number>();
  let firstError = '';

  for (const result of results) {
    if (result.status === 'saved') {
      saved.push(result.garment);
    } else if (result.status === 'queued') {
      queued.push(result.garment);
    } else {
      failedIds.add(Number(result.id));
      if (!firstError && result.error) {
        firstError = result.error;
      }
    }
  }

  return { saved, queued, failedIds, firstError };
}

export function formatDonationOutcomeMessage(
  counts: DonationOutcomeCounts,
  lang: string = 'ko'
): string {
  const saved = Math.max(0, Number(counts.saved) || 0);
  const queued = Math.max(0, Number(counts.queued) || 0);
  const failed = Math.max(0, Number(counts.failed) || 0);

  if (saved === 0 && queued === 0 && failed === 0) return '';

  if (queued === 0 && failed === 0) {
    return tx(
      lang,
      `${saved}벌을 기부 완료로 표시했어요.`,
      `Marked ${saved} ${enItemWord(saved)} as donated.`
    );
  }

  if (saved === 0 && queued === 0) {
    return tx(
      lang,
      '기부 상태를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.',
      'Could not update donation status. Please try again.'
    );
  }

  if (queued === 0) {
    return tx(
      lang,
      `${saved}벌은 완료했고 ${failed}벌은 저장하지 못했어요. 다시 시도해 주세요.`,
      `Updated ${saved} ${enItemWord(saved)}, but ${failed} could not be saved. Please try again.`
    );
  }

  const parts: string[] = [];
  if (saved > 0) {
    parts.push(
      tx(
        lang,
        `${saved}벌을 기부 완료로 표시했어요.`,
        `Marked ${saved} ${enItemWord(saved)} as donated.`
      )
    );
  }
  parts.push(formatQueuedSentence(queued, lang));
  if (failed > 0) {
    parts.push(
      tx(
        lang,
        `${failed}벌은 저장하지 못했어요. 다시 시도해 주세요.`,
        `${failed} ${enItemWord(failed)} could not be saved. Please try again.`
      )
    );
  }
  return parts.join(' ');
}

export function formatDonationStatusNotice(
  counts: Pick<DonationOutcomeCounts, 'saved' | 'queued'>,
  lang: string = 'ko'
): string {
  const saved = Math.max(0, Number(counts.saved) || 0);
  const queued = Math.max(0, Number(counts.queued) || 0);
  const parts: string[] = [];

  if (saved > 0) {
    parts.push(
      tx(
        lang,
        `${saved}벌을 기부 완료로 표시했어요. 옷장에서 정리되었고 기록에는 남아 있어요.`,
        `Marked ${saved} ${enItemWord(saved)} as donated. Removed from your active closet and kept in history.`
      )
    );
  }
  if (queued > 0) {
    parts.push(formatQueuedSentence(queued, lang));
  }
  return parts.join(' ');
}
