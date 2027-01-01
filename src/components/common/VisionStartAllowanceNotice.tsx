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
    let controller: AbortController | null = null;
    let timer = 0;
    // Answers of parallel analyses can arrive out of order, so an update only says "ask again":
    // the number shown is always the server's own, from the newest request.
    const load = () => {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      const publish = (quota: VisionAllowanceQuota | null) => {
        if (!current.signal.aborted && memberId === getCurrentDeviceMemberId()) setSnapshot({ memberId, quota });
      };
      apiFetch<VisionAllowanceQuota>('/auth/quota', { signal: current.signal }).then(publish, () => publish(null));
    };
    const onUpdate = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(load, 300);
    };
    window.addEventListener(AI_QUOTA_UPDATED_EVENT, onUpdate);
    // Recheck once the batch finishes, since parallel rows may have held and released slots.
    if (!batchRunning) load();
    return () => {
      window.clearTimeout(timer);
      controller?.abort();
      window.removeEventListener(AI_QUOTA_UPDATED_EVENT, onUpdate);
    };
  }, [batchRunning, memberId]);

  if (snapshot?.memberId !== memberId || memberId === GUEST_DEVICE_OWNER_ID) return null;
  const text = formatVisionStartAllowance(snapshot.quota, lang);
  return text ? <span className={className} role="status">{text}</span> : null;
}
