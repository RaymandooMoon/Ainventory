const STUB_URL = new URL('./captureCheckStub.mjs', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (
    specifier.endsWith('/possessionAntiSpoofService.js') &&
    String(context.parentURL || '').endsWith('/server/api.js')
  ) {
    return { url: STUB_URL, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
