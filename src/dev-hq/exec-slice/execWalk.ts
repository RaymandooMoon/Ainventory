import type { SimExecutiveAgent } from './execAutonomousLife.ts';
import { EXEC_SUITE_H, EXEC_SUITE_W } from './execSuiteSceneData.ts';

// Measure distance in stage widths. UV units have different lengths on the two axes.
const HEIGHT_IN_WIDTHS = EXEC_SUITE_H / EXEC_SUITE_W;
const SPEED = 0.075;
export const STEP_LENGTH = 0.036;

/** Consume the frame's travel budget across waypoints, stopping at room boundaries. */
export function advanceWalk(agent: SimExecutiveAgent, dt: number): boolean {
  let remaining = SPEED * Math.max(0, dt);
  while (agent.pathIdx < agent.path.length) {
    const point = agent.path[agent.pathIdx];
    const du = point.u - agent.u;
    const dv = point.v - agent.v;
    const distance = Math.hypot(du, dv * HEIGHT_IN_WIDTHS);
    if (distance > 0 && remaining <= 0) return false;
    // Hold facing on nearly vertical segments instead of flipping on tiny path corrections.
    if (Math.abs(du) > distance * 0.15) agent.facingLeft = du < 0;
    if (distance > remaining) {
      agent.u += du * (remaining / distance);
      agent.v += dv * (remaining / distance);
      agent.strideDist += remaining;
      return false;
    }
    agent.u = point.u;
    agent.v = point.v;
    agent.pathIdx++;
    agent.strideDist += distance;
    remaining -= distance;
  }
  return true;
}

export function walkCycle(key: string, distance: number) {
  const steps = distance / STEP_LENGTH;
  const phase = Math.floor(steps * 2 + 0.5) % 4;
  // Forge's fourth capture faces left. Reuse the forward passing pose on that beat.
  const frame = key === 'forge' && phase === 3 ? 1 : phase;
  const lift = Math.sin(Math.PI * steps) ** 2;
  return { frame, lift };
}

// Namespaced keys let the original four poses stay available during decoding.
const gaitKeys = (mode: string) => Array.from({ length: 8 }, (_, i) => `v3-anchor-${mode}-${i}`);
const free = gaitKeys('walk');
const loaded = gaitKeys('carry');
export const ANCHOR_GAIT_KEYS = [...free, ...loaded] as const;

export function anchorGaitFrame(distance: number, carrying: boolean, ready: (key: string) => boolean) {
  const keys = carrying ? loaded : free;
  if (!keys.every(ready)) return null;
  const stride = distance / (2 * STEP_LENGTH);
  return keys[Math.round(stride * keys.length) % keys.length];
}
