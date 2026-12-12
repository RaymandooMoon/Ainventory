/**
 * Track E — Priority / deferred image loading policy for the 2-room /dev canvas.
 * Loads only the active room + current solar lighting bucket immediately on mount,
 * and queues inactive rooms + opposite lighting textures for idle or on-demand loading.
 */
import type { RoomId } from './boardroomSceneData.ts';

export type SolarTimeBucket = 'day' | 'golden' | 'noir';
export type AssetLightingBucket = SolarTimeBucket | 'shared';
export type AssetLoadPriority = 'eager' | 'deferred';

export function resolveSolarTimeBucket(solarHour: number): SolarTimeBucket {
  const h = ((solarHour % 24) + 24) % 24;
  if (h >= 19.0 || h < 6.0) return 'noir';
  if (h >= 16.5 && h < 19.0) return 'golden';
  return 'day';
}

export function classifyAssetPriority(
  activeRoomId: RoomId,
  solarHour: number,
  assetRoom: RoomId,
  assetLighting: AssetLightingBucket
): AssetLoadPriority {
  if (assetRoom !== activeRoomId) return 'deferred';
  if (assetLighting === 'shared') return 'eager';
  return resolveSolarTimeBucket(solarHour) === assetLighting ? 'eager' : 'deferred';
}

export interface DeferredImageQueue {
  readonly load: (
    src: string,
    assetRoom: RoomId,
    assetLighting: AssetLightingBucket
  ) => HTMLImageElement;
  readonly flushRoom: (roomId: RoomId) => void;
  readonly flushAll: () => void;
  readonly scheduleIdleWarmup: () => () => void;
}

export function createPriorityImageLoader(
  initialRoom: RoomId,
  initialSolarHour: number,
  cacheBust: string
): DeferredImageQueue {
  const pendingByRoom: Record<RoomId, Array<{ img: HTMLImageElement; url: string }>> = {
    'exec-suite': [],
    'boardroom-suite': [],
  };

  const withBust = (src: string) => (src.includes('?') ? src : `${src}?v=${cacheBust}`);

  const materialize = (entry: { img: HTMLImageElement; url: string }) => {
    if (!entry.img.getAttribute('src')) {
      entry.img.src = entry.url;
    }
  };

  return {
    load(src, assetRoom, assetLighting) {
      const img = new Image();
      img.decoding = 'async';
      img.setAttribute('data-src', src);
      const fullUrl = withBust(src);
      const priority = classifyAssetPriority(initialRoom, initialSolarHour, assetRoom, assetLighting);
      if (priority === 'eager') {
        img.src = fullUrl;
      } else {
        img.dataset.deferredSrc = fullUrl;
        pendingByRoom[assetRoom].push({ img, url: fullUrl });
      }
      return img;
    },
    flushRoom(roomId) {
      const list = pendingByRoom[roomId];
      while (list.length > 0) {
        const entry = list.shift();
        if (entry) materialize(entry);
      }
    },
    flushAll() {
      this.flushRoom('exec-suite');
      this.flushRoom('boardroom-suite');
    },
    scheduleIdleWarmup() {
      let cancelled = false;
      let innerTimer: number | undefined;
      let idleId: number | undefined;
      const w = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      const startWarmup = () => {
        if (cancelled) return;
        this.flushRoom(initialRoom);
        innerTimer = window.setTimeout(() => {
          if (!cancelled) this.flushAll();
        }, 900);
      };
      // Wait past First Contentful Paint / critical-path room draw before warming alternate lighting & rooms
      const outerTimer = window.setTimeout(() => {
        if (cancelled) return;
        if (typeof w.requestIdleCallback === 'function') {
          idleId = w.requestIdleCallback(startWarmup, { timeout: 2000 });
        } else {
          startWarmup();
        }
      }, 1200);
      return () => {
        cancelled = true;
        window.clearTimeout(outerTimer);
        if (innerTimer !== undefined) window.clearTimeout(innerTimer);
        if (idleId !== undefined) w.cancelIdleCallback?.(idleId);
      };
    },
  };
}
