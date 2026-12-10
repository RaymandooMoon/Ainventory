/**
 * Exec-suite 2.5D renderer entry. The implementation is split by concern
 * (scene state, input, step, draw, render, controller) so each file stays
 * under 800 lines; behaviour is unchanged.
 */
import { createExecScene } from './execSuiteScene.ts';
import { createExecInput } from './execSuiteInput.ts';
import { createExecStep } from './execSuiteStep.ts';
import { createExecDraw } from './execSuiteDraw.ts';
import { createExecRender } from './execSuiteRender.ts';
import { startExecController } from './execSuiteController.ts';
import type { ExecSuiteController, ExecSuiteMountOptions } from './execSuiteTypes.ts';

export type { SliceCameraPreset, SliceAppEventKind, LightsMode, ExecLiveActorState, ExecSuiteSnapshot, PlatformBridgeVisualEvent, ExecSuiteController, ExecSceneMutableState, ExecSuiteMountOptions } from './execSuiteTypes.ts';

export function mountExecSuiteSlice(canvas: HTMLCanvasElement, options: ExecSuiteMountOptions = {}): ExecSuiteController {
  const scene = createExecScene(canvas, options);
  const input = createExecInput(scene);
  const step = createExecStep(scene);
  const draw = createExecDraw(scene);
  const render = createExecRender(scene, input, draw);
  return startExecController(scene, input, step, render);
}
