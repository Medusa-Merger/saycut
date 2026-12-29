// Every edit the app can make, by name. The buttons and Claude both go through here.
import { clamp, silences, makeMusic, makeSound, MOODS, SOUNDS } from './dsp.js';
import { media, addSamples, beatsOf, saveMedia } from './media.js';
import { transcribe, FILLERS } from './speech.js';
import { ASPECTS, CLIP, LAYER, layout, duration, find, ripple, makeClip, makeLayer, splitAt, cutRange, cutSource, clipAt } from './model.js';
import { LOOKS, ADJ, EFFECTS, MOVES, TRANSITIONS, CAPTIONS, FONTS, CUTS, BOXES } from './render.js';
import { reelOps } from './reel.js';

const num = (v, name, a = -Infinity, b = Infinity) => { const n = Number(v); if (!Number.isFinite(n)) throw new Error(`${name} must be a number`); return clamp(n, a, b); };
const pick = (v, set, name) => { const k = String(v); if (!(k in set)) throw new Error(`${name} "${k}" is not one of ${Object.keys(set).join(', ')}`); return k; };
const colour = (v) => { const s = String(v ?? ''); if (s && !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(s)) throw new Error(`"${s}" must be a #rrggbb colour`); return s; };
const need = (p, id) => { const f = find(p, String(id)); if (!f) throw new Error(`There is no item "${id}"`); return f; };
const file = (id) => { const m = media.get(String(id)); if (!m) throw new Error(`There is no file "${id}"`); return m; };
const LIMIT = { speed: [0.1, 8], vol: [0, 3], opacity: [0, 1], scale: [0.05, 8], x: [-2, 3], y: [-2, 3], rot: [-360, 360], fx: [0, 1], fy: [0, 1], size: [0.015, 0.6], width: [0.1, 1.2], radius: [0, 0.5], lookAmount: [0, 1], effectAmount: [0, 1], fadeIn: [0, 10], fadeOut: [0, 10], start: [0, 36000], dur: [0.03, 36000], lit: [0.03, 1], dim: [0.02, 0.9], spacing: [-0.2, 1], pace: [0.05, 10], in: [0, 36000], out: [0, 36000], weight: [100, 900] };
const SETS = { look: LOOKS, effect: EFFECTS, move: MOVES, box: BOXES, fit: { fill: 1, fit: 1, blur: 1 }, align: { left: 1, center: 1, right: 1 }, blend: { normal: 1, screen: 1, multiply: 1, overlay: 1, lighten: 1 }, role: { music: 1, voice: 1, sound: 1 }, font: Object.fromEntries(FONTS.map((f) => [f, 1])) };
const TEXT_IN = { none: 1, pop: 1, fade: 1, rise: 1, slide: 1, drop: 1, type: 1, words: 1 }, OUT = { none: 1, fade: 1, pop: 1, slide: 1 }, ANIM = { none: 1, pop: 1, fade: 1, rise: 1 };

/** Copy only known, valid settings onto an item. */
export function assign(it, o, isClip) {
  const base = isClip ? CLIP : LAYER[it.type], bad = [];
  for (const [k, v] of Object.entries(o)) {
    if (['op', 'id', 'ids', 'type', 'root', 'media', 'trans', 'after'].includes(k)) continue;
    if (k === 'text' && it.type === 'text') { it.text = String(v).slice(0, 600); continue; }
    if (!(k in base) && !['start', 'dur'].includes(k)) { bad.push(k); continue; }
    if (k === 'adj') { it.adj = { ...it.adj }; for (const [a, x] of Object.entries(v || {})) if (a in ADJ) it.adj[a] = num(x, a, -1, 1); else bad.push('adj.' + a); }
    else if (k === 'keys') { if (!v) { it.keys = null; continue; } it.keys = {}; for (const [a, l] of Object.entries(v)) if (['x', 'y', 'scale', 'rot', 'opacity', 'vol', 'fx', 'fy', 'size'].includes(a) && Array.isArray(l) && l.length) it.keys[a] = l.map(([t, x]) => [num(t, 'time', 0), num(x, a, ...LIMIT[a])]).sort((p, q) => p[0] - q[0]); }
    else if (k === 'key') it.key = v ? { color: colour(v.color || '#00d000'), amount: num(v.amount ?? 0.35, 'amount', 0.02, 1), soft: num(v.soft ?? 0.3, 'soft', 0, 1) } : null;
    else if (k === 'hits') it.hits = Array.isArray(v) && v.length ? v.map((x) => num(x, 'hits', 0)) : null;
    else if (['color', 'bg', 'stroke', 'border'].includes(k)) it[k] = colour(v);
    else if (k === 'in' && it.type === 'text') it.in = pick(v, TEXT_IN, 'in');
    else if (k === 'out' && it.type === 'text') it.out = pick(v, OUT, 'out');
    else if (k === 'anim') it.anim = pick(v, ANIM, 'anim');
    else if (SETS[k]) it[k] = pick(v, SETS[k], k);
    else if (typeof base[k] === 'boolean') it[k] = !!v;
    else it[k] = num(v, k, ...(LIMIT[k] || []));
  }
  const m = media.get(it.media);
  if (m && m.kind !== 'image') { if (isClip) { it.in = clamp(it.in, 0, m.dur - 0.05); it.out = clamp(it.out, it.in + 0.05, m.dur); } else if (!it.loop) it.dur = Math.min(it.dur, Math.max(0.1, (m.dur - it.in) / it.speed)); }
  if (isClip && !(it.out > it.in)) it.out = it.in + 0.5;
  if (bad.length) throw new Error(`Unknown settings: ${bad.join(', ')}`);
}

const spoken = async (p, say) => { const seen = new Set(); for (const c of p.main) { const m = media.get(c.media); if (m && !seen.has(m.id) && m.kind !== 'image') { seen.add(m.id); await transcribe(m, say); } } for (const l of p.layers) if (l.role === 'voice') await transcribe(media.get(l.media), say); return seen; };
const targets = (p, o) => o.id || o.ids ? [].concat(o.ids || o.id).map((id) => need(p, id).it) : [...p.main];

export const OPS = {
  add_clip(p, o) { const m = file(o.media); if (m.kind === 'audio') throw new Error('That file is sound only; use add_audio'); return ripple(p, () => { const c = makeClip(m), i = o.index === undefined ? p.main.length : clamp(Math.round(o.index), 0, p.main.length); const { index, ...r } = o; p.main.splice(i, 0, c); assign(c, r, true); return c.id; }); },
  set(p, o) { for (const it of targets(p, o)) { const isClip = p.main.includes(it); if (isClip) ripple(p, () => assign(it, o, true)); else assign(it, o, false); } },
  split(p, o) { const b = splitAt(p, num(o.at, 'at')); if (!b) throw new Error('Nothing to split there'); return b.id; },
  cut(p, o) { const a = num(o.from, 'from'), b = num(o.to, 'to'); if (!(b > a)) throw new Error('to must be after from'); ripple(p, () => cutRange(p, a, b)); },
  remove(p, o) { for (const id of [].concat(o.ids || o.id)) { const f = need(p, id); if (f.where === 'main') ripple(p, () => p.main.splice(f.i, 1)); else p.layers.splice(f.i, 1); } },
  move(p, o) { const f = need(p, o.id); if (f.where === 'main') ripple(p, () => { p.main.splice(f.i, 1); p.main.splice(clamp(Math.round(num(o.index, 'index')), 0, p.main.length), 0, f.it); }); else f.it.start = num(o.start, 'start', 0); },
  order(p, o) { const ids = o.ids || []; ripple(p, () => { const m = new Map(p.main.map((c) => [c.id, c])), next = ids.map((i) => m.get(i)).filter(Boolean); for (const c of p.main) if (!next.includes(c)) next.push(c); p.main = next; }); },
  duplicate(p, o) { const f = need(p, o.id), c = structuredClone(f.it); c.id = (f.where === 'main' ? 'c' : c.type[0]) + Math.random().toString(36).slice(2, 7); if (f.where === 'main') { c.root = c.id; ripple(p, () => p.main.splice(f.i + 1, 0, c)); } else { c.start += c.dur; p.layers.push(c); } return c.id; },
  transition(p, o) { const type = o.type === 'none' ? null : pick(o.type || 'fade', { ...TRANSITIONS, ...CUTS }, 'transition'), more = {}, dur = num(o.dur ?? 0.5, 'dur', 0.1, 3); for (const [k, a, b] of [['x', 0, 1], ['y', 0, 1], ['close', 0.12, 1], ['r', 0.1, 0.5], ['seed', 0, 1e6]]) if (o[k] !== undefined) more[k] = num(o[k], k, a, b); ripple(p, () => { for (const c of o.after ? [need(p, o.after).it] : p.main.slice(0, -1)) c.trans = type ? { type, dur, ...more } : null; }); },
  add_text(p, o) { const l = makeLayer('text', { text: String(o.text ?? 'Your text') }); assign(l, { start: 0, dur: 3, ...o }); p.layers.push(l); return l.id; },
  add_overlay(p, o) { const m = file(o.media); if (m.kind === 'audio') throw new Error('That file is sound only'); const l = makeLayer(m.kind, { media: m.id, dur: m.kind === 'image' ? 3 : Math.min(m.dur, 5), vol: m.kind === 'image' ? 0 : 1 }); assign(l, o); p.layers.push(l); return l.id; },
  add_audio(p, o) { const m = file(o.media); const l = makeLayer('audio', { media: m.id, dur: m.dur }); if (o.role === 'voice' || o.role === 'sound') { l.fadeOut = 0; l.vol = 1; } assign(l, o); p.layers.push(l); return l.id; },
  async music(p, o, say) {
    const mood = pick(o.mood || 'upbeat', MOODS, 'mood'), start = num(o.start ?? 0, 'start', 0), dur = num(o.dur ?? Math.max(4, duration(p) - start), 'dur', 2, 600), len = Math.min(dur, 90);
    say?.('Making music'); await new Promise((r) => setTimeout(r, 30));
    const m = await addSamples(makeMusic({ mood, seconds: len, bpm: o.bpm && num(o.bpm, 'bpm'), seed: Math.round(num(o.seed ?? Math.random() * 1e6, 'seed')) }), `${mood[0].toUpperCase() + mood.slice(1)} music`, { made: 'music' });
    { const bpm = clamp(o.bpm || MOODS[mood].bpm, 60, 180); m.bpm = bpm; m.beats = Array.from({ length: Math.floor(len * bpm / 60) }, (_, i) => i * 60 / bpm); m.exact = true; await saveMedia(m); }
    if (o.replace !== false) p.layers = p.layers.filter((l) => !(l.type === 'audio' && l.role === 'music'));
    const l = makeLayer('audio', { media: m.id, start, dur, loop: dur > len, vol: num(o.vol ?? 0.55, 'vol', 0, 3), fadeOut: 1.5 }); p.layers.push(l); return `${l.id} (file ${m.id}, ${o.bpm || MOODS[mood].bpm} bpm)`;
  },
  async sound(p, o) { const name = pick(o.name, SOUNDS, 'sound'); const out = []; let m = [...media.values()].find((x) => x.made === 'fx-' + name); m ||= await addSamples(makeSound(name), SOUNDS[name], { made: 'fx-' + name }); for (const at of [].concat(o.at ?? 0)) { const l = makeLayer('audio', { media: m.id, role: 'sound', start: num(at, 'at', 0), dur: m.dur, vol: num(o.vol ?? 0.7, 'vol', 0, 3), fadeOut: 0 }); p.layers.push(l); out.push(l.id); } return out.join(' '); },
  async captions(p, o, say) {
    const c = p.captions; if (o.on === false) { c.on = false; return; } c.on = true;
    if (o.style) { c.style = pick(o.style, CAPTIONS, 'style'); c.color = c.accent = c.font = ''; }
    for (const k of ['color', 'accent']) if (o[k] !== undefined) c[k] = colour(o[k]); if (o.font) c.font = pick(o.font, SETS.font, 'font');
    if (o.y !== undefined) c.y = num(o.y, 'y', 0.05, 0.95); if (o.size !== undefined) c.size = num(o.size, 'size', 0.4, 2.5); if (o.words !== undefined) c.words = num(o.words, 'words', 1, 12);
    await spoken(p, say); const n = p.main.reduce((s, x) => s + (media.get(x.media)?.words?.length || 0), 0) + p.layers.reduce((s, l) => s + (l.role === 'voice' ? media.get(l.media)?.words?.length || 0 : 0), 0); if (!n) { c.on = false; throw new Error('No speech was found in these clips'); }
  },
  fix_words(p, o) { const m = file(o.media); if (!m.words) throw new Error('Not transcribed yet'); let n = 0; for (const [i, w] of o.words || []) if (m.words[i]) { m.words[i] = { ...m.words[i], w: String(w).slice(0, 60), hide: String(w).trim() === '' }; n++; } m.wordsRev = (m.wordsRev || 0) + 1; return `${n} words changed`; },
  async cut_silence(p, o) {
    let n = 0, saved = 0; const pad = num(o.pad ?? 0.12, 'pad', 0, 1), min = num(o.min ?? 0.5, 'min', 0.15, 5);
    ripple(p, () => { for (const c of o.id || o.ids ? targets(p, o) : [...p.main]) { const m = media.get(c.media); if (!m?.env || !m.hasAudio) continue; const q = silences(m.env, { min, from: c.in, to: c.out }).map(([a, b]) => [a + (a <= c.in + 0.02 ? 0 : pad), b - (b >= c.out - 0.05 ? 0 : pad)]).filter(([a, b]) => b - a > 0.08 && b - a < (c.out - c.in) - 0.3); if (q.length) { n += cutSource(p, c, q); saved += q.reduce((s, [a, b]) => s + b - a, 0) / c.speed; } } });
    return n ? `Cut ${n} pause${n > 1 ? 's' : ''}, ${saved.toFixed(1)} s shorter` : 'No pauses long enough to cut';
  },
  async cut_fillers(p, o, say) {
    await spoken(p, say); let n = 0; const extra = (o.words || []).map((w) => String(w).toLowerCase());
    ripple(p, () => { for (const c of [...p.main]) { const w = media.get(c.media)?.words; if (!w) continue; const q = []; w.forEach((x, i) => { const k = x.w.toLowerCase().replace(/[^a-z']/g, ''); if (x.b < c.in || x.a > c.out || !(FILLERS.test(k) || extra.includes(k))) return; const a = i ? Math.max(w[i - 1].b + 0.03, x.a - 0.12) : x.a, b = w[i + 1] ? Math.min(w[i + 1].a - 0.02, x.b + 0.12) : x.b; if (b - a > 0.08) q.push([a, b]); }); if (q.length) n += cutSource(p, c, q); } });
    return n ? `Took out ${n} filler word${n > 1 ? 's' : ''}` : 'No filler words found';
  },
  async cut_words(p, o) { const m = file(o.media); if (!m.words) throw new Error('Not transcribed yet'); const a = m.words[Math.round(num(o.from, 'from'))], b = m.words[Math.round(num(o.to ?? o.from, 'to'))]; if (!a || !b) throw new Error('Word numbers are out of range'); ripple(p, () => { for (const c of p.main.filter((c) => c.media === m.id)) if (a.a < c.out && b.b > c.in) cutSource(p, c, [[a.a - 0.02, b.b + 0.02]]); }); },
  async to_beat(p, o) {
    const l = o.id ? need(p, o.id).it : p.layers.find((l) => l.type === 'audio' && l.role === 'music'); if (!l) throw new Error('Add music first'); const every = Math.round(num(o.every ?? 4, 'every', 1, 16));
    const raw = await beatsOf(media.get(l.media)); let beats = raw.map((b) => l.start + (b - l.in) / l.speed).filter((b) => b > 0.1).filter((_, i) => i % every === every - 1); if (!beats.length) throw new Error('No clear beat in that sound');
    ripple(p, () => { p.main.forEach((c) => { c.trans = null; }); let t = 0; for (const c of p.main) { const m = media.get(c.media), max = m.kind === 'image' ? 60 : (m.dur - c.in) / c.speed, len = (c.out - c.in) / c.speed, ok = beats.filter((b) => b - t > 0.25 && b - t <= max); if (!ok.length) { t += len; continue; } const b = ok.reduce((x, y) => Math.abs(y - t - len) < Math.abs(x - t - len) ? y : x); c.out = c.in + (b - t) * c.speed; t = b; } });
    return `Cuts now land on the beat (${media.get(l.media).bpm} bpm)`;
  },
  aspect(p, o) { const k = pick(o.ratio, ASPECTS, 'ratio'); [p.w, p.h] = ASPECTS[k]; },
  project(p, o) { if (o.name) p.name = String(o.name).slice(0, 80); if (o.bg) p.bg = colour(o.bg); if (o.duck !== undefined) p.duck = !!o.duck; },
  freeze(p, o) { const t = num(o.at, 'at'), s = clipAt(p, t); if (!s) throw new Error('No clip there'); const src = s.c.in + (t - s.start) * s.c.speed; ripple(p, () => { const b = splitAt(p, t), i = p.main.indexOf(s.c), f = { ...structuredClone(s.c), id: 'c' + Math.random().toString(36).slice(2, 7), in: Math.max(0, src - 0.02), out: src + 0.1, speed: 0.1 / num(o.dur ?? 1, 'dur', 0.2, 10), vol: 0, trans: null }; f.root = f.id; p.main.splice(b ? i + 1 : i, 0, f); }); },
};

Object.assign(OPS, reelOps({ num, need, file, colour, ops: OPS }));

export async function run(p, ops, say) {
  const log = [];
  for (const o of ops) {
    const fn = OPS[o?.op]; if (!fn) { log.push({ op: o?.op, error: `Unknown op. Use one of ${Object.keys(OPS).join(', ')}` }); continue; }
    try { const r = await fn(p, o, say); log.push({ op: o.op, ok: r ?? true }); } catch (e) { log.push({ op: o.op, error: e.message }); }
  }
  return log;
}
