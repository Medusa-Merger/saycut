// Media files: saved on the device, decoded on demand. Nothing here is ever uploaded.
import * as MB from '../lib/mediabunny.mjs';
import { SR, ENV, clamp, envelope, stretch, noiseProfile, wavBlob, findBeats, MOODS } from './dsp.js';

export const uid = (p = '') => p + Math.random().toString(36).slice(2, 7);

// ---------- Storage ----------
let dbp;
const open = () => dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open('saycut', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('media', { keyPath: 'id' }); r.result.createObjectStore('projects', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const tx = async (store, mode, fn) => { const db = await open(); return new Promise((ok, no) => { const t = db.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); }); };
export const store = {
  get: (s, id) => tx(s, 'readonly', (o) => o.get(id)),
  all: (s) => tx(s, 'readonly', (o) => o.getAll()),
  put: (s, v) => tx(s, 'readwrite', (o) => o.put(v)),
  del: (s, id) => tx(s, 'readwrite', (o) => o.delete(id)),
};

/** Every loaded file: id -> { id, name, kind, blob, dur, w, h, hasAudio, env, words, look, beats, ... } */
export const media = new Map();
const live = new Map(); // id -> decoders and caches, never saved

const SAVED = ['id', 'name', 'kind', 'blob', 'dur', 'w', 'h', 'hasAudio', 'env', 'words', 'look', 'beats', 'bpm', 'made', 'thumbs', 'noise', 'added', 'dots', 'study', 'exact'];
export async function saveMedia(m) {
  const o = {}; for (const k of SAVED) if (m[k] !== undefined) o[k] = m[k];
  try { await store.put('media', o); m.unsaved = false; } catch { m.unsaved = true; }
  return !m.unsaved;
}
export async function loadMedia(id) {
  if (media.has(id)) return media.get(id);
  const m = await store.get('media', id).catch(() => null);
  if (m) media.set(id, m);
  return m;
}

async function L(m) {
  let l = live.get(m.id);
  if (l) return l.ready ? l : l.wait;
  l = { pages: new Map() }; live.set(m.id, l);
  l.wait = (async () => {
    l.url = URL.createObjectURL(m.blob);
    if (m.kind === 'image') l.img = await bitmap(m.blob);
    else {
      try {
        l.input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(m.blob) });
        l.v = await l.input.getPrimaryVideoTrack(); l.a = await l.input.getPrimaryAudioTrack();
        l.vOk = !!l.v && typeof VideoDecoder !== 'undefined' && await l.v.canDecode().catch(() => false);
        l.aOk = !!l.a && (typeof AudioDecoder !== 'undefined' || /pcm/.test(l.a.codec || '')) && await l.a.canDecode().catch(() => false);
        l.t0 = l.input.getFirstTimestamp ? Math.max(0, await l.input.getFirstTimestamp().catch(() => 0)) : 0;
      } catch { l.input = null; }
    }
    l.ready = true; return l;
  })();
  return l.wait;
}
export const urlOf = (m) => { const l = live.get(m.id); if (l?.url) return l.url; L(m); return live.get(m.id).url; };
export const imageOf = (m) => { const l = live.get(m.id); if (!l) L(m); return l?.img || null; };

async function bitmap(blob) {
  try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch { const i = new Image(); i.src = URL.createObjectURL(blob); await i.decode(); return i; }
}
const probe = (url, tag) => new Promise((ok, no) => {
  const e = document.createElement(tag); e.preload = 'metadata'; e.muted = true; e.playsInline = true;
  const t = setTimeout(() => no(new Error('This file took too long to open')), 15000);
  e.onloadedmetadata = () => { clearTimeout(t); ok(e); }; e.onerror = () => { clearTimeout(t); no(new Error('This browser can’t read that file')); }; e.src = url;
});

export async function addFile(file, extra = {}) {
  const ext = (file.name || '').split('.').pop().toLowerCase();
  const kind = extra.kind || (file.type.startsWith('image/') || /^(jpe?g|png|webp|gif|heic|avif)$/.test(ext) ? 'image' : file.type.startsWith('audio/') || /^(mp3|m4a|wav|aac|ogg|flac)$/.test(ext) ? 'audio' : 'video');
  const m = { id: uid('m'), name: file.name || 'Clip', kind, blob: file, added: Date.now(), ...extra };
  const l = await L(m);
  try {
    if (kind === 'image') { m.w = l.img.width; m.h = l.img.height; m.dur = 0; }
    else {
      if (l.v) { m.w = l.v.displayWidth; m.h = l.v.displayHeight; }
      if (l.input) m.dur = await l.input.computeDuration().catch(() => 0) - (l.t0 || 0);
      if (!m.dur || (kind === 'video' && !m.w)) { const e = await probe(l.url, kind); m.dur = e.duration; m.w ||= e.videoWidth; m.h ||= e.videoHeight; }
      if (!isFinite(m.dur) || m.dur <= 0) throw new Error('This file has no readable length');
      if (kind === 'video' && !m.w) m.kind = 'audio';
      m.hasAudio = !!l.a || (!l.input);
    }
  } catch (e) { live.delete(m.id); throw e; }
  media.set(m.id, m);
  return m;
}
/** The slower part of an import: small pictures for the timeline, and the loudness curve. */
export async function analyse(m, onStep = () => {}) {
  if (m.kind !== 'audio' && !m.thumbs) { onStep('pictures'); m.thumbs = await makeThumbs(m).catch(() => null); }
  if (m.kind !== 'image' && m.hasAudio && !m.env) {
    onStep('sound'); const step = 10, parts = [];
    try {
      for (let t = 0; t < m.dur; t += step) { const [a, b] = await pcm(m, t, Math.min(m.dur, t + step)); const mono = a.map((v, i) => (v + b[i]) / 2); parts.push(envelope(mono)); }
      m.env = new Float32Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { m.env.set(p, o); o += p.length; }
      let top = 0; for (const v of m.env) top = Math.max(top, v); if (top < 0.0005) m.hasAudio = false;
    } catch (e) { console.warn('no sound', e); m.hasAudio = false; }
  }
  await saveMedia(m); return m;
}

// ---------- Pictures ----------
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(2, Math.round(w)); c.height = Math.max(2, Math.round(h)); return c; };
const seekTo = (v, t) => new Promise((ok) => {
  const done = () => { v.removeEventListener('seeked', done); clearTimeout(k); (v.requestVideoFrameCallback && !document.hidden) ? (() => { let d = 0; const f = () => { if (!d) { d = 1; ok(); } }; v.requestVideoFrameCallback(f); setTimeout(f, 120); })() : ok(); };
  const k = setTimeout(done, 4000); v.addEventListener('seeked', done); v.currentTime = Math.max(0, t);
});
/** Frames a second in a video file, or 0 when it can't be read. */
export async function rateOf(m) { if (m.kind !== 'video') return 0; const l = await L(m); return l.rate ??= l.v ? await l.v.computePacketStats(120).then((s) => s.averagePacketRate).catch(() => 0) : 0; }
const stills = new Map();
/** One frame kept as a picture. Very short shots use these in the preview, because a phone can't start a video that fast. */
export function stillOf(m, t, done) { const k = m.id + '@' + t.toFixed(2); let s = stills.get(k); if (!s) { stills.set(k, s = { c: null }); if (stills.size > 160) stills.delete(stills.keys().next().value); queue = queue.then(() => eachFrame(m, [t], 720, (f) => { const c = canvas(f.width, f.height); c.getContext('2d').drawImage(f, 0, 0); s.c = c; done?.(); })).catch(() => {}); } return s.c; }
let queue = Promise.resolve();
/** Calls fn(canvas, i) for frames at the given ascending times, scaled to fit `width`. */
export async function eachFrame(m, times, width, fn) {
  const W = Math.round(Math.min(width, m.w)), H = Math.round(W * m.h / m.w), l = await L(m);
  if (m.kind === 'image') { const c = canvas(W, H); c.getContext('2d').drawImage(l.img, 0, 0, W, H); for (let i = 0; i < times.length; i++) await fn(c, i); return; }
  if (l.vOk) {
    const sink = new MB.CanvasSink(l.v, { width: W, height: H, fit: 'fill', poolSize: 2 }); let i = 0;
    for await (const f of sink.canvasesAtTimestamps(times.map((t) => t + l.t0))) { if (f) await fn(f.canvas, i); i++; }
    return;
  }
  const v = await probe(l.url, 'video'), c = canvas(W, H); v.preload = 'auto';
  for (let i = 0; i < times.length; i++) { await seekTo(v, times[i]); c.getContext('2d').drawImage(v, 0, 0, W, H); await fn(c, i); }
  v.removeAttribute('src'); v.load();
}
/** One wide picture holding evenly spaced frames. */
async function makeThumbs(m) {
  const h = 96, w = Math.round(clamp(h * m.w / m.h, 40, 180)), n = m.kind === 'image' ? 1 : clamp(Math.ceil(m.dur / 1.2), 3, 40), c = canvas(w * n, h), x = c.getContext('2d');
  await eachFrame(m, Array.from({ length: n }, (_, i) => (i + 0.5) * (m.dur || 0) / n), w * 1.5, (f, i) => { x.drawImage(f, i * w, 0, w, h); });
  const url = c.toDataURL('image/jpeg', 0.72);
  return { url, n, w, h };
}
/** A numbered, time-stamped sheet of frames for Claude to look at. */
export async function contactSheet(m, count = 16) {
  const n = m.kind === 'image' ? 1 : clamp(Math.ceil(m.dur / 1.5), 4, count), cols = m.kind === 'image' ? 1 : m.w > m.h ? 4 : 6, cw = m.kind === 'image' ? 700 : m.w > m.h ? 320 : 210, ch = Math.round(cw * m.h / m.w);
  const c = canvas(cols * cw, Math.ceil(n / cols) * ch), x = c.getContext('2d');
  const times = Array.from({ length: n }, (_, i) => (i + 0.5) * (m.dur || 0) / n);
  await eachFrame(m, times, cw, (f, i) => {
    const X = (i % cols) * cw, Y = Math.floor(i / cols) * ch; x.drawImage(f, X, Y, cw, ch);
    if (m.kind !== 'image') { x.fillStyle = '#000c'; x.fillRect(X, Y, 74, 24); x.fillStyle = '#fff'; x.font = '600 16px sans-serif'; x.fillText(times[i].toFixed(1) + 's', X + 6, Y + 18); }
  });
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.8));
}
/** Frames in order for export: await next(t) with rising times. */
export async function frameReader(m, maxSide, times) {
  const l = await L(m);
  if (m.kind === 'image') return { next: async () => l.img, close() {} };
  const k = Math.min(1, maxSide / Math.max(m.w, m.h)), W = Math.round(m.w * k / 2) * 2, H = Math.round(m.h * k / 2) * 2;
  if (l.vOk) {
    const sink = new MB.CanvasSink(l.v, { width: W, height: H, fit: 'fill', poolSize: 3 }), it = sink.canvasesAtTimestamps(times.map((t) => t + l.t0)); let last = null;
    return { next: async () => { const r = await it.next(); if (r.value) last = r.value.canvas; return last; }, close: () => it.return?.() };
  }
  const v = await probe(l.url, 'video'); v.preload = 'auto';
  return { next: async (t) => { await seekTo(v, t); return v; }, close() { v.removeAttribute('src'); v.load(); } };
}

// ---------- Sound ----------
const PAGE = 5, MAX_PAGES = 48;
async function page(m, k) {
  const l = await L(m); let p = l.pages.get(k);
  if (p) { l.pages.delete(k); l.pages.set(k, p); return p; }
  p = (async () => {
    const n = PAGE * SR, out = [new Float32Array(n), new Float32Array(n)], from = k * PAGE;
    if (l.aOk) {
      l.sink ||= new MB.AudioBufferSink(l.a);
      for await (const { buffer: b, timestamp } of l.sink.buffers(from + l.t0, from + PAGE + l.t0)) {
        const r = b.sampleRate / SR, at = (timestamp - l.t0 - from) * SR, C = b.numberOfChannels;
        const i0 = Math.max(0, Math.ceil(at)), i1 = Math.min(n, Math.ceil(at + b.length / r));
        for (let c = 0; c < 2; c++) {
          const s = b.getChannelData(Math.min(c, C - 1)), o = out[c], mid = C > 2 ? b.getChannelData(2) : null;
          for (let i = i0; i < i1; i++) { const x = (i - at) * r, j = x | 0, f = x - j, v = s[j] + ((s[j + 1] ?? s[j]) - s[j]) * f; o[i] = mid ? v + 0.7 * (mid[j] || 0) : v; }
        }
      }
    } else if (m.hasAudio !== false) {
      l.whole ||= (async () => new OfflineAudioContext(2, 8, SR).decodeAudioData(await m.blob.arrayBuffer()))();
      const b = await l.whole; for (let c = 0; c < 2; c++) out[c].set(b.getChannelData(Math.min(c, b.numberOfChannels - 1)).subarray(from * SR, from * SR + n));
    }
    return out;
  })();
  l.pages.set(k, p); if (l.pages.size > MAX_PAGES) l.pages.delete(l.pages.keys().next().value);
  p.catch(() => l.pages.delete(k));
  return p;
}
/** Stereo samples between two times, silent outside the file. */
export async function pcm(m, t0, t1) {
  const a = Math.round(t0 * SR), n = Math.max(0, Math.round((t1 - t0) * SR)), out = [new Float32Array(n), new Float32Array(n)], P = PAGE * SR;
  const end = Math.ceil((m.dur || 0) * SR);
  for (let k = Math.max(0, Math.floor(a / P)); k * P < Math.min(end, a + n); k++) {
    const p = await page(m, k), s = Math.max(a, k * P), e = Math.min(a + n, (k + 1) * P, end);
    if (e > s) for (let c = 0; c < 2; c++) out[c].set(p[c].subarray(s - k * P, e - k * P), s - a);
  }
  return out;
}
const slow = new Map();
/** Samples for a clip played at another speed. Rendered once per clip, then kept. */
export async function pcmAtSpeed(m, from, to, speed) {
  const key = [m.id, from.toFixed(3), to.toFixed(3), speed].join(); let p = slow.get(key);
  if (!p) { p = pcm(m, from, Math.min(to, from + 600)).then((c) => stretch(c, speed)); slow.set(key, p); if (slow.size > 8) slow.delete(slow.keys().next().value); }
  return p;
}
export async function noiseOf(m) {
  if (m.noise) return m.noise;
  const [a] = await pcm(m, 0, Math.min(m.dur, 40)); m.noise = noiseProfile(a); saveMedia(m); return m.noise;
}
export async function beatsOf(m) {
  // Music made by the app has a known tempo. Projects saved before that was kept get it back from the mood.
  if (m.made === 'music' && !m.exact) { const bpm = MOODS[m.name.split(' ')[0].toLowerCase()]?.bpm; if (bpm) { m.bpm = bpm; m.beats = Array.from({ length: Math.floor(m.dur * bpm / 60) }, (_, i) => i * 60 / bpm); m.exact = true; saveMedia(m); } }
  if (m.beats) return m.beats;
  const [a, b] = await pcm(m, 0, Math.min(m.dur, 240)), r = findBeats(a.map((v, i) => (v + b[i]) / 2)); m.beats = r.beats; m.bpm = r.bpm; saveMedia(m); return m.beats;
}
/** 16 kHz mono, for speech recognition. */
export async function speechAudio(m) {
  const out = new Float32Array(Math.ceil(m.dur * 16000)), F = 3;
  for (let t = 0; t < m.dur; t += 20) {
    const [a, b] = await pcm(m, t, Math.min(m.dur, t + 20) + 0.01), o = Math.round(t * 16000);
    for (let i = 0; i * F + 2 < a.length && o + i < out.length; i++) { const k = i * F; out[o + i] = (a[k] + b[k] + a[k + 1] + b[k + 1] + a[k + 2] + b[k + 2]) / 6; }
  }
  return out;
}
/** Turn samples made by the app (music, effects) into a media item. */
export async function addSamples(chans, name, extra = {}) {
  const blob = wavBlob(chans), m = await addFile(new File([blob], name + '.wav', { type: 'audio/wav' }), { kind: 'audio', name, ...extra });
  await analyse(m); return m;
}
export { MB, ENV };
