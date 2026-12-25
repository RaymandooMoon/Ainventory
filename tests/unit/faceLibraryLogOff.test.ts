import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { faceLibraryLogOff, switchFaceLibraryLogOff } from '../../scripts/viteFaceLibraryLogOff.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('Face library usage log', () => {
  it('is switched off in the installed version of the library', () => {
    const before = read('node_modules/@mediapipe/tasks-vision/vision_bundle.mjs');
    const after = switchFaceLibraryLogOff(before);
    assert.ok(before.includes('odml.pa.googleapis.com'));
    assert.ok(!after.includes('odml.pa.googleapis.com'));
    assert.match(after, /flush\((\w+),(\w+)\)\{this\.\w+=\[\];\1\?\.\(\);return;if\(this\.error\)/);
  });

  it('stops the build when the sender is not where it is expected', () => {
    assert.throws(() => switchFaceLibraryLogOff('export const nothing = 1;'), /tasks-vision changed/);
  });

  it('refuses to ship any file that still names the address', () => {
    const check = faceLibraryLogOff().generateBundle as (this: { error(m: string): never }, o: unknown, b: unknown) => void;
    const context = { error(message: string): never { throw new Error(message); } };
    const chunk = (code: string) => ({ 'a.js': { type: 'chunk', fileName: 'a.js', code } });
    assert.throws(() => check.call(context, {}, chunk('fetch("https://odml.pa.googleapis.com/v1/log")')), /a\.js would send/);
    assert.doesNotThrow(() => check.call(context, {}, chunk('fetch("/api")')));
  });

  it('is part of the app build and the site build', () => {
    for (const file of ['vite.config.ts', 'vite.site.config.ts']) assert.match(read(file), /faceLibraryLogOff\(\)/);
  });
});
