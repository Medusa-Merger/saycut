// Loads the speech model once (46 MB, kept on the device) and runs it off the main thread.
import { saveMedia, speechAudio } from './media.js';
export { FILLERS } from './speech-core.js';
let worker, model, tokens, seq = 0; const waiting = new Map();

async function part(url, onBytes) {
  const cache = await globalThis.caches?.open('saycut-model').catch(() => null), hit = await cache?.match(url).catch(() => null);
  if (hit) { const b = new Uint8Array(await hit.arrayBuffer()); onBytes(b.length); return b; }
  const r = await fetch(url); if (!r.ok) throw new Error('The speech model didn’t download. Check your connection and try again.');
  const read = r.body.getReader(), got = []; let n = 0; for (;;) { const { done, value } = await read.read(); if (done) break; got.push(value); n += value.length; onBytes(value.length); }
  const b = new Uint8Array(n); let o = 0; for (const g of got) { b.set(g, o); o += g.length; }
  await cache?.put(url, new Response(b.slice(0))).catch(() => {}); return b;
}
async function load(say) {
  if (model) return; let got = 0; const total = 46419854, on = (n) => { got += n; say('Getting the speech model', Math.min(1, got / total)); };
  const at = (f) => new URL('../model/' + f, import.meta.url).href;
  const [a, b, t] = await Promise.all([part(at('speech-0.bin'), on), part(at('speech-1.bin'), on), fetch(at('tokens.txt')).then((r) => r.text())]);
  model = new Uint8Array(a.length + b.length); model.set(a); model.set(b, a.length); if (model.length !== total) { model = null; throw new Error('The speech model arrived incomplete. Try again.'); }
  tokens = t.trim().split('\n').map((l) => l.slice(0, l.lastIndexOf(' ')));
}
export async function transcribe(m, say = () => {}) {
  if (m.words) return m.words; if (!m.hasAudio) return m.words = [];
  await load(say); say('Listening', 0);
  const audio = await speechAudio(m), first = !worker;
  if (first) { worker = new Worker(new URL('./speech-worker.js', import.meta.url), { type: 'module' }); worker.onmessage = ({ data }) => { const j = waiting.get(data.id); if (!j) return; if (data.progress !== undefined) return j.say('Listening', data.progress); waiting.delete(data.id); data.error ? j.no(new Error(data.error)) : j.ok(data.words); }; worker.onerror = (e) => { for (const j of waiting.values()) j.no(new Error(e.message || 'Speech recognition stopped')); waiting.clear(); worker = null; }; }
  const id = ++seq; const words = await new Promise((ok, no) => { waiting.set(id, { ok, no, say }); worker.postMessage({ id, audio, ...(first ? { model, tokens } : {}) }, [audio.buffer]); });
  m.words = words; m.wordsRev = (m.wordsRev || 0) + 1; await saveMedia(m); return words;
}
