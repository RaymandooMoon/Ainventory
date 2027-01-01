import { useEffect, useState } from 'react';
import { getCurrentDeviceMemberId, GUEST_DEVICE_OWNER_ID } from '../../services/deviceOwner.ts';
import { apiFetch } from '../../utils/api.ts';
import {
  AI_QUOTA_UPDATED_EVENT,
  formatVisionStartAllowance,
  type VisionAllowanceQuota,
} from '../../utils/visionQuotaNotice.ts';

interface VisionStartAllowanceNoticeProps {
  readonly lang: string;
  readonly className: string;
  readonly batchRunning?: boolean;
}

export function VisionStartAllowanceNotice({
  lang,
  className,
  batchRunning = false,
}: VisionStartAllowanceNoticeProps) {
  const memberId = getCurrentDeviceMemberId();
  const [snapshot, setSnapshot] = useState<{
    memberId: string;
    quota: VisionAllowanceQuota | null;
  } | null>(null);

  useEffect(() => {
    if (memberId === GUEST_DEVICE_OWNER_ID) return;
    const controller = new AbortController();
    const publish = (quota: VisionAllowanceQuota | null) => {
      if (memberId === getCurrentDeviceMemberId()) setSnapshot({ memberId, quota });
    };
    const onUpdate = (event: Event) => {
      // An earlier GET must not replace a newer analysis response.
      controller.abort();
      publish((event as CustomEvent<VisionAllowanceQuota | null>).detail);
    };
    window.addEventListener(AI_QUOTA_UPDATED_EVENT, onUpdate);
    // Recheck once the batch finishes, since parallel rows may have held and released slots.
    if (!batchRunning) {
      void apiFetch<VisionAllowanceQuota>('/auth/quota', { signal: controller.signal })
        .then((quota) => {
          if (!controller.signal.aborted) publish(quota);
        })
        .catch(() => {
          if (!controller.signal.aborted) publish(null);
        });
    }
    return () => {
      controller.abort();
      window.removeEventListener(AI_QUOTA_UPDATED_EVENT, onUpdate);
    };
  }, [batchRunning, memberId]);

  if (snapshot?.memberId !== memberId || memberId === GUEST_DEVICE_OWNER_ID) return null;
  const text = formatVisionStartAllowance(snapshot.quota, lang);
  return text ? <span className={className} role="status">{text}</span> : null;
}
