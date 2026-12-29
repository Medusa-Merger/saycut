// Makes the finished file, frame by frame, on the device.
import { MB, media, frameReader } from './media.js';
import { layout, duration } from './model.js';
import { Renderer } from './render.js';
import { mix } from './mix.js';
import { SR } from './dsp.js';

let aac;
async function audioCodec(webm) {
  if (webm) return await MB.canEncodeAudio('opus') ? 'opus' : null;
  if (await MB.canEncodeAudio('aac').catch(() => false)) return 'aac';
  try { aac ||= import('../lib/aac-encoder.mjs').then((x) => x.registerAacEncoder()); await aac; if (await MB.canEncodeAudio('aac')) return 'aac'; } catch (e) { console.warn(e); }
  return await MB.canEncodeAudio('opus').catch(() => false) ? 'opus' : null;
}
export async function exportVideo(p, { height = 1080, fps = 30, quality = 'high', signal, onProgress = () => {} }) {
  if (typeof VideoEncoder === 'undefined') throw new Error('This browser can’t make video files. On iPhone, update to iOS 16.4 or later.');
  const short = Math.min(p.w, p.h), k = height / short, w = Math.round(p.w * k / 2) * 2, h = Math.round(p.h * k / 2) * 2, dur = duration(p), total = Math.max(1, Math.round(dur * fps));
  const bitrate = Math.round(w * h * fps * { small: 0.07, high: 0.1, best: 0.17 }[quality]);
  let codec = null; for (const c of ['avc', 'hevc', 'vp9', 'vp8']) if (await MB.canEncodeVideo(c, { width: w, height: h, bitrate }).catch(() => false)) { codec = c; break; }
  if (!codec) throw new Error('This device can’t export at that size. Try a smaller one.');
  const webm = codec === 'vp9' || codec === 'vp8', target = new MB.BufferTarget(), out = new MB.Output({ format: webm ? new MB.WebMOutputFormat() : new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d', { alpha: false }), R = new Renderer(w, h), L = layout(p);
  const vs = new MB.CanvasSource(cv, { codec, bitrate, keyFrameInterval: 2 }); out.addVideoTrack(vs, { frameRate: fps });
  const ac = await audioCodec(webm); let as = null; if (ac) { as = new MB.AudioBufferSource({ codec: ac, bitrate: 192000 }); out.addAudioTrack(as); }
  await document.fonts.ready; await out.start();
  // Work out in advance which source frames each item will ask for, so they can be decoded in one pass.
  const want = new Map(), times = Array.from({ length: total }, (_, i) => i / fps + 1e-4);
  for (const t of times) for (const n of Renderer.needs(p, t, L)) { const e = want.get(n.it.id) || { m: n.m, times: [] }; e.times.push(n.src); want.set(n.it.id, e); }
  const readers = new Map(), t0 = performance.now(); let heard = 0;
  const lock = await navigator.wakeLock?.request('screen').catch(() => null);
  try {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      const t = times[i], needs = Renderer.needs(p, t, L), got = new Map();
      for (const [id, r] of readers) if (!needs.some((n) => n.it.id === id)) { (await r).close(); readers.delete(id); }
      for (const n of needs) { let r = readers.get(n.it.id); if (!r) { const e = want.get(n.it.id); readers.set(n.it.id, r = await frameReader(e.m, Math.max(w, h) * 1.5, e.times)); } got.set(n.it.id, await r.next(n.src)); }
      R.draw(g, p, t, (n) => got.get(n.it.id), { layout: L, fps });
      if (as) while (heard < Math.min(dur, t + 1)) { // sound stays just ahead of the picture
        const n = Math.round(Math.min(1, dur - heard) * SR); if (n < 1) { heard = dur; break; }
        const ch = await mix(p, heard, n, L), b = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: SR }); b.copyToChannel(ch[0], 0); b.copyToChannel(ch[1], 1); await as.add(b); heard += n / SR;
      }
      await vs.add(i / fps, 1 / fps);
      if (i % 5 === 0) { const f = (i + 1) / total, s = (performance.now() - t0) / 1000; onProgress(f, s > 2 ? s / f - s : null, cv); await new Promise((r) => setTimeout(r)); }
    }
    vs.close(); as?.close(); await out.finalize();
  } catch (e) { await out.cancel().catch(() => {}); throw e; } finally { for (const r of readers.values()) (await r).close(); lock?.release?.(); }
  return { blob: new Blob([target.buffer], { type: webm ? 'video/webm' : 'video/mp4' }), ext: webm ? 'webm' : 'mp4', w, h, dur, codec, sound: ac };
}
