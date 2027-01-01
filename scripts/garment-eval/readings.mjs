/** Prints what the app's garment reading answers for the self-made seed pictures, made harder. Never a member's picture. */
import fs from 'node:fs';
import sharp from 'sharp';
import { getServerGeminiClient } from '../../server/geminiClient.js';
import { analyzeGarmentPhotos } from '../../server/garmentVisionService.js';

const ai = getServerGeminiClient();
if (!ai) throw new Error('GEMINI_API_KEY is not set');
const send = ai.models.generateContent.bind(ai.models);
let calls = 0;
// Keeps the raw answer beside the picture it belongs to.
const answers = new Map();
ai.models.generateContent = async (request) => {
  calls += 1;
  const image = request.contents.parts.find((p) => p.inlineData).inlineData.data;
  const started = Date.now();
  const response = await send(request);
  const u = response.usageMetadata || {};
  const list = answers.get(image) || [];
  list.push({ model: request.model, s: (Date.now() - started) / 1000, in: u.promptTokenCount, out: u.candidatesTokenCount, think: u.thoughtsTokenCount || 0, text: response.text });
  answers.set(image, list);
  return response;
};

const files = fs.readdirSync('eval-pictures').filter((f) => f.endsWith('.jpg')).slice(0, 40);
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < files.length) {
    const file = files[next++];
    const image = (await sharp(fs.readFileSync(`eval-pictures/${file}`)).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer()).toString('base64');
    let error = null;
    await analyzeGarmentPhotos({ frontImage: `data:image/webp;base64,${image}` }).catch((e) => { error = `${e?.name} ${e?.status || ''}`; });
    console.log(`READING ${JSON.stringify({ file, error, answers: answers.get(image) || [] })}`);
  }
}));
console.log(`CALLS ${calls}`);
