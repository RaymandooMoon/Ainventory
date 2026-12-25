/**
 * @mediapipe/tasks-vision posts usage counts and timings (no picture, no landmarks) to
 * https://odml.pa.googleapis.com/v1/log. Face photos are handled on the device, so nothing about
 * them should leave it: this build step empties the sender's queue instead of posting it.
 * The build stops when the library changes and the sender is no longer where it is expected.
 */
const ADDRESS = 'https://odml.pa.googleapis.com/v1/log';
const FLUSH = /flush\((\w+),(\w+)\)\{if\(this\.error\)/g;

/** @param {string} code */
export function switchFaceLibraryLogOff(code) {
  if (code.split(ADDRESS).length !== 2 || (code.match(FLUSH) ?? []).length !== 1) {
    throw new Error('@mediapipe/tasks-vision changed: check scripts/viteFaceLibraryLogOff.mjs before shipping it.');
  }
  const queue = /else if\(0===this\.(\w+)\.length\)/.exec(code.slice(code.search(FLUSH)))?.[1];
  if (!queue) throw new Error('@mediapipe/tasks-vision changed: its log queue was not found.');
  return code
    .replace(FLUSH, (_all, done, failed) => `flush(${done},${failed}){this.${queue}=[];${done}?.();return;if(this.error)`)
    .replace(ADDRESS, 'about:blank');
}

/** @returns {import('vite').Plugin} */
export function faceLibraryLogOff() {
  return {
    name: 'face-library-log-off',
    enforce: 'pre',
    transform(code, id) {
      if (!/@mediapipe\/tasks-vision\/vision_bundle\.(mjs|js)$/.test(id.split('?')[0])) return null;
      return { code: switchFaceLibraryLogOff(code), map: null };
    },
    // Last look at what ships, in case a new version brings the sender in through another file.
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        const text = file.type === 'chunk' ? file.code : typeof file.source === 'string' ? file.source : '';
        if (text.includes(new URL(ADDRESS).host)) this.error(`${file.fileName} would send usage logs to ${ADDRESS}.`);
      }
    },
  };
}
