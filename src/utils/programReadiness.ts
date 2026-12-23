import type { WebGLRenderer } from 'three';

// compileAsync watches only each material's current program. A double-sided
// transparent material, for example, also links a separate back-face program.
export function programsReady(renderer: WebGLRenderer, from = 0): boolean {
  const gl = renderer.getContext();
  if (gl.isContextLost()) throw new Error('context lost');
  const ext = gl.getExtension('KHR_parallel_shader_compile');
  if (!ext) return true;
  const programs = renderer.info.programs ?? [];
  for (let i = from; i < programs.length; i++) {
    const program = programs[i].program as WebGLProgram;
    if (!gl.getProgramParameter(program, ext.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('shader link failed');
  }
  return true;
}

export async function waitForBasePrograms(
  renderer: WebGLRenderer,
  passes: Promise<unknown>[],
  bootStart: number,
  stopped: () => boolean
): Promise<void> {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      Promise.all(passes),
      new Promise<null>(resolve => {
        deadline = setTimeout(() => resolve(null), Math.max(0, 6000 - (performance.now() - bootStart)));
      }),
    ]);
    if (stopped()) return;
    if (result?.includes(false)) throw new Error('compile failed');
    if (!result && !renderer.getContext().getExtension('KHR_parallel_shader_compile')) {
      throw new Error('compile timeout');
    }
  } finally {
    clearTimeout(deadline);
  }
  // Ignore stranded promises, but never force a draw on an unfinished GPU
  // program. A permanently wedged driver gets the existing poster instead.
  while (!stopped() && !programsReady(renderer)) {
    if (performance.now() - bootStart >= 30000) throw new Error('compile timeout');
    await new Promise(resolve => setTimeout(resolve, 16));
  }
}
