/**
 * Touch and motion input for the Charm stage: swipe to switch AI, long press
 * to pet, pinch to zoom out, tilt to move the gaze, shake to startle.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { classifyPointerGesture, gazeFromTilt, isPinchOut, isShakeMotion } from './charmModel.ts';

export interface CharmGestureHandlers {
  onNext: () => void;
  onPrevious: () => void;
  onPet: () => void;
  onShake: () => void;
  onZoomOut: () => void;
}

interface PointerStart {
  x: number;
  y: number;
  t: number;
}

const SHAKE_COOLDOWN_MS = 1500;
const GAZE_STEP = 10;

type OrientationCtor = { requestPermission?: () => Promise<'granted' | 'denied'> };

/** Only touch devices get the "turn on tilt" prompt; a desktop browser may expose the API without a sensor. */
function orientationNeedsPermission(): boolean {
  if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') return false;
  if (!window.matchMedia?.('(pointer: coarse)').matches) return false;
  return typeof (DeviceOrientationEvent as unknown as OrientationCtor).requestPermission === 'function';
}

const distance = (points: PointerStart[]) => (points.length < 2 ? 0 : Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y));

function useMotionInput(enabled: boolean, onShake: () => void) {
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const lastShake = useRef(0);
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined;
    const onOrientation = (event: DeviceOrientationEvent) => {
      const next = gazeFromTilt(event.beta, event.gamma);
      const snap = (v: number) => Math.round(v * GAZE_STEP) / GAZE_STEP;
      setGaze((prev) => (prev.x === snap(next.x) && prev.y === snap(next.y) ? prev : { x: snap(next.x), y: snap(next.y) }));
    };
    const onMotion = (event: DeviceMotionEvent) => {
      const now = Date.now();
      if (now - lastShake.current < SHAKE_COOLDOWN_MS || !isShakeMotion(event.accelerationIncludingGravity)) return;
      lastShake.current = now;
      onShake();
    };
    window.addEventListener('deviceorientation', onOrientation);
    window.addEventListener('devicemotion', onMotion);
    return () => {
      window.removeEventListener('deviceorientation', onOrientation);
      window.removeEventListener('devicemotion', onMotion);
    };
  }, [enabled, onShake]);
  return gaze;
}

export function useCharmGestures(handlers: CharmGestureHandlers) {
  const pointers = useRef(new Map<number, PointerStart>());
  const pinchStart = useRef(0);
  const [motionAllowed, setMotionAllowed] = useState(() => !orientationNeedsPermission());
  const gaze = useMotionInput(motionAllowed, handlers.onShake);

  const requestMotion = useCallback(async () => {
    const ctor = DeviceOrientationEvent as unknown as OrientationCtor;
    try {
      setMotionAllowed((await ctor.requestPermission?.()) === 'granted');
    } catch {
      setMotionAllowed(false);
    }
  }, []);

  const onPointerDown = (event: ReactPointerEvent) => {
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY, t: event.timeStamp });
    pinchStart.current = distance([...pointers.current.values()]);
  };

  const onPointerMove = (event: ReactPointerEvent) => {
    if (pointers.current.size < 2 || !pointers.current.has(event.pointerId)) return;
    const live = [...pointers.current.entries()].map(([id, p]) => (id === event.pointerId ? { ...p, x: event.clientX, y: event.clientY } : p));
    if (isPinchOut(pinchStart.current, distance(live))) {
      pointers.current.clear();
      handlers.onZoomOut();
    }
  };

  const onPointerUp = (event: ReactPointerEvent) => {
    const start = pointers.current.get(event.pointerId);
    const wasSingle = pointers.current.size === 1;
    pointers.current.delete(event.pointerId);
    if (!start || !wasSingle) return;
    const gesture = classifyPointerGesture(event.clientX - start.x, event.clientY - start.y, event.timeStamp - start.t);
    if (gesture === 'next') handlers.onNext();
    else if (gesture === 'previous') handlers.onPrevious();
    else if (gesture === 'long-press') handlers.onPet();
  };

  const onPointerCancel = (event: ReactPointerEvent) => {
    pointers.current.delete(event.pointerId);
  };

  return {
    gaze,
    needsMotionPermission: !motionAllowed && orientationNeedsPermission(),
    requestMotion,
    stageHandlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel },
  };
}
