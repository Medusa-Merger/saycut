// The Reel panels: fast montage edits, a shoot planner, and a tool that studies another video's rhythm.
import { MOODS } from './dsp.js';
import { media } from './media.js';
import { layout, clipAt } from './model.js';
import { musicOf, study, clicks, snapped } from './reel.js';

const PLAN = {
  whip: ['Whip pan', [['Night', 'Whip the camera fast past street lights: left, right and diagonal. Shutter 1/30 s or slower. 5 takes each']]],
  shape: ['Match cut', [['Day', '6 to 8 objects of one shape, straight on and centred, half the frame high, with space all around']]],
  action: ['One movement', [['People', 'The same action by several people or in several places. Same distance, height and lens. Mark the floor']]],
  ramp: ['Speed ramp', [['Day', 'One person or thing crossing the frame at 120 frames a second, with 2 seconds of empty frame before and after']]],
  dive: ['Dive into it', [['Details', 'A wall, screen or table of photos, then a full-frame shot of what one of them shows']]],
  flicker: ['Light flicker', [['Night', 'A lamp or headlights switching on and off about 10 times. Phone on a stand, focus and brightness locked']]],
  flash: ['Flash', [['Night', 'A camera flash or torch pointed at the lens. Keep the moment before and after']]],
  spin: ['Spin', [['People', 'Two shots with a jump or a turn, both going the same way round']]],
  across: ['Graphic over the cut', [['Details', 'One object or a hand against a plain wall, to cut out and place on top']]],
  burst: ['Burst', [['Details', 'Extreme close-ups that fill the frame: hands, eyes, fabric, tools. 2 to 3 seconds each, 15 or more']]],
};
const ALWAYS = [['Day', 'The strongest shot you can get, for the opening'], ['Day', 'Every main action twice: once close, once wide'], ['Day', '2 wide, still, bright shots of about 5 seconds, as breathers']];

export function reelPanels(app, { h, seg, check, slide, note, btn }) {
  const o = { mood: '', seconds: 0, bursts: 2, look: 'none', bridges: true, slow: 0.45, fast: 1.8, only: false, ring: true, ghost: false, r: 0.33, count: 8, hold: '3', seed: 0 };
  const state = (label, key, a, b, step, show) => slide(label, () => o[key], (v) => { o[key] = v; app.guides(); }, a, b, step, show), pick = (key, v) => { o[key] = v; };
  const back = () => h('div', { className: 'act' }, btn('‹ Reel edits', () => app.open('reel')));
  /** Open a panel for the clip under the playhead when none is selected. */
  const onClip = (name) => () => { if (!app.p.main.includes(app.item())) { const s = clipAt(app.p, app.player.t); if (!s) return app.toast('Add some clips first.'); app.sel = s.c.id; app.tl.draw(); } app.open(name); };
  const row = (title, text, fn) => h('button', { type: 'button', onclick: fn }, h('b', { textContent: title }), h('small', { textContent: text }));
  const act = (...b) => h('div', { className: 'act' }, b), it = () => app.item(), go = (ops, sel) => app.do([].concat(ops), sel).then((r) => { app.panel(); return r; });
  const free = () => { if (app.sel) { app.sel = null; app.tl.draw(); app.box(); } };
  o.view = () => o;

  return { o, panels: {
    reel: ['Reel edits', () => [h('div', { className: 'rows' },
      row('Beat montage', 'Cut all your clips to the music, with bursts and fast transitions', () => { free(); app.open('montage'); }),
      row('On a cut', 'Whip, streaks, pixel stretch, zoom, spin, flash and more', onClip('transition')),
      row('Speed ramp', 'Fast in, slow for the best moment, fast out', onClip('ramp')),
      row('Light flicker', 'Lights that flash with the music', onClip('flicker')),
      row('Line up shots', 'Match cuts on one shape, or one movement made of many shots', onClip('lineup')),
      row('Graphic over a cut', 'A picture that stays put while the shot changes', onClip('across')),
      row('Fast text', 'One-frame word, word by word, end title', () => { free(); app.open('text'); }),
      row('Dark looks and boxes', 'Black and white, one colour, and black bars', () => { free(); app.open('look'); }),
      row('Follow the subject', 'Tracked points and numbers on whatever moves', onClip('effect')),
      row('Plan a shoot', 'A list of what to film for the edits you want', () => app.open('plan')),
      row('Study a video', 'See how another reel is cut, then use its rhythm', () => app.open('study')))]],

    montage: ['Beat montage', () => {
      const l = musicOf(app.p); if (!o.seconds) { const have = app.p.main.reduce((s, c) => s + (c.out - c.in) / c.speed, 0); o.seconds = Math.min(30, Math.max(8, Math.round(have * 0.8))); }
      const run = (more = {}) => go({ op: 'montage', seconds: o.seconds, bursts: Math.round(o.bursts), bridges: o.bridges, seed: o.seed, ...(o.look !== 'none' ? { look: o.look } : {}), ...(o.mood ? { mood: o.mood } : {}), ...more }).then(() => { o.mood = ''; app.player.seek(0); app.tl.fit(); app.panel(); });
      const fix = (q) => go({ op: 'set_beat', ...q });
      return [back(), h('h3', { textContent: 'Music' }), seg({ '': l ? 'Keep my music' : 'Pick for me', ...Object.fromEntries(Object.keys(MOODS).map((k) => [k, k[0].toUpperCase() + k.slice(1)])) }, () => o.mood, (k) => pick('mood', k)), state('Length', 'seconds', 5, 90, 1, (v) => v + 's'), state('Bursts', 'bursts', 0, 6, 1, (v) => v), h('h3', { textContent: 'Look' }), seg({ none: 'As filmed', mix: 'Half black and white', inkmono: 'Dark mono', green: 'Green', blue: 'Blue', amber: 'Amber' }, () => o.look, (k) => pick('look', k)), check('Fast transitions', 'On about one cut in four', () => o.bridges, (v) => { o.bridges = v; }),
        act(btn('Make the montage', () => { o.seed = 1 + Math.floor(Math.random() * 1e5); return run(); }, 'go')), note('This replaces your main track and mutes the clips. Undo brings everything back.'),
        l ? h('h3', { textContent: 'Is it on the beat?' }) : null, l ? act(btn('Hear the clicks', async () => app.player.preview(await clicks(l))), btn('Clicks too slow', () => fix({ times: 2 })), btn('Clicks too fast', () => fix({ times: 0.5 })), btn('Between the beats', () => fix({ shift: 0.5 })), btn('A bit too slow', () => fix({ times: 4 / 3 })), btn('A bit too fast', () => fix({ times: 0.75 }))) : null, l ? note('Fix the clicks until they sit on the beat, then make the montage again.') : null];
    }],

    ramp: ['Speed ramp', () => [back(), note('Put the playhead on the best moment. That part plays slowly.'), state('Slow part', 'slow', 0.15, 0.8, 0.05, (v) => v.toFixed(2) + '×'), state('Fast part', 'fast', 1.2, 4, 0.1, (v) => v.toFixed(1) + '×'), check('Keep only the ramp', 'Cuts away the rest of the clip', () => o.only, (v) => { o.only = v; }), act(btn('Ramp around the playhead', () => { const c = it(), s = layout(app.p).find((x) => x.c === c), t = app.player.t; return go({ op: 'ramp', id: c.id, slow: o.slow, fast: o.fast, only: o.only, ...(s && t >= s.start && t <= s.end ? { at: t } : {}) }); }, 'go')), note('Clips filmed at 60 or 120 frames a second slow down best.')]],

    flicker: ['Light flicker', () => { const c = it(); return [back(), note('Dims the shot and lets it flash with the music. Best on lamps, stage lights and headlights.'), c.hits ? slide('Dimmed to', () => c.dim ?? 0.12, (v) => { it().dim = v; }, 0.02, 0.8, 0.02) : null, c.hits ? slide('Flash lasts', () => c.lit ?? 0.1, (v) => { it().lit = v; }, 0.03, 0.5, 0.01, (v) => v.toFixed(2) + 's') : null, act(btn(c.hits ? 'Set the flashes again' : 'Flicker on the beat', () => go({ op: 'flicker', id: c.id }), 'go'), c.hits ? btn('Turn off', () => go({ op: 'flicker', id: c.id, on: false })) : null), note('Kept to three flashes a second or fewer, because faster flashing can trigger seizures in some people.')]; }],

    lineup: ['Line up shots', () => {
      const c = it(), i = app.p.main.indexOf(c), n = app.p.main.length, step = (d) => { const x = app.p.main[i + d]; if (!x) return; app.sel = x.id; app.player.seek(layout(app.p).find((s) => s.c === x).start + 0.01); app.tl.draw(); app.panel(); }, most = Math.max(2, Math.min(20, n - i)); if (o.count > most) o.count = most;
      return [back(), h('h3', { textContent: `Clip ${i + 1} of ${n}` }), act(btn('‹ Before', () => step(-1)), btn('Next ›', () => step(1)), btn('Find the round shape', () => go({ op: 'find_shape', id: c.id, r: o.r }))), note('Drag and pinch the picture to fit. Do this for each clip.'), check('Show the ring', '', () => o.ring, (v) => { o.ring = v; app.guides(); }), check('See the shot before', 'Half see-through, for matching bodies', () => o.ghost, (v) => { o.ghost = v; app.guides(); }), state('Ring', 'r', 0.12, 0.48, 0.01), n - i < 2 ? note('Go back to the first clip of the sequence to run it.') : state('Clips', 'count', 2, most, 1, (v) => v), n - i < 2 ? null : act(btn('Run as a match cut', () => go({ op: 'shape_chain', id: c.id, count: o.count, r: o.r }), 'go'), btn('Run as one movement', () => go({ op: 'action_run', id: c.id, count: o.count }))), note('Match cut: 5 frames each, and the shape stays for a moment. One movement: 2 to 3 frames each. Both start at this clip.')];
    }],

    across: ['Graphic over a cut', () => {
      const c = it(), i = app.p.main.indexOf(c), list = app.p.media.map((id) => media.get(id)).filter((m) => m && m.kind !== 'audio' && m.made !== 'card').reverse(); if (i < 0) return [back(), note('Select the clip before the cut.')]; if (i > app.p.main.length - 2) return [back(), note('Select a clip that has another one after it.')];
      return [back(), note('Goes over the cut after the selected clip. A picture with a see-through background works best.'), seg({ 3: 'Just the cut', shot: 'Whole next shot' }, () => o.hold, (k) => pick('hold', k)), act(btn('Add a picture', () => { app.keepNext = true; app.pick('image/*,video/*'); })), h('div', { className: 'list' }, list.map((m) => h('div', {}, m.thumbs ? h('img', { className: 'pic', src: m.thumbs.url, alt: '' }) : h('span', { className: 'pic' }), h('p', { textContent: m.name }), btn('Put on cut', async () => { const at = layout(app.p)[i].end; await app.do([{ op: 'across', after: c.id, media: m.id, hold: o.hold === 'shot' ? 'shot' : 3 }], true); app.player.seek(at + 0.02); }))))];
    }],

    plan: ['Plan a shoot', () => {
      const P = app.p.plan ||= { edits: ['whip', 'ramp', 'burst'], seconds: 30, done: [] }, save = () => { clearTimeout(app.st); app.st = setTimeout(() => app.store(), 300); }, bpm = media.get(musicOf(app.p)?.media)?.bpm || 100, beats = Math.round(P.seconds * bpm / 60), holds = Math.round(beats * 0.5);
      const shots = [...ALWAYS, ['Day', `About ${Math.max(12, Math.round(holds * 2))} different everyday shots, 5 seconds each, so there is plenty to choose from`], ...P.edits.flatMap((k) => PLAN[k]?.[1] || [])], groups = ['Day', 'People', 'Details', 'Night'].map((g) => [g, shots.filter(([x]) => x === g).map(([, t]) => t)]).filter(([, l]) => l.length);
      const text = () => groups.map(([g, l]) => `${g}\n${l.map((t) => `${P.done.includes(t) ? '[x]' : '[ ]'} ${t}`).join('\n')}`).join('\n\n');
      return [back(), h('h3', { textContent: 'Edits you want' }), h('div', { className: 'seg' }, Object.entries(PLAN).map(([k, [n]]) => h('button', { type: 'button', textContent: n, ariaPressed: String(P.edits.includes(k)), onclick() { P.edits = P.edits.includes(k) ? P.edits.filter((x) => x !== k) : [...P.edits, k]; save(); app.panel(); } }))), slide('Length', () => P.seconds, (v) => { P.seconds = v; save(); }, 10, 90, 5, (v) => v + 's'), note(`${beats} beats at ${bpm} bpm.`),
        ...groups.flatMap(([g, l]) => [h('h3', { textContent: g }), h('div', { className: 'todo' }, l.map((t) => h('label', {}, h('input', { type: 'checkbox', checked: P.done.includes(t), onchange(e) { P.done = e.target.checked ? [...P.done, t] : P.done.filter((x) => x !== t); save(); } }), h('span', { textContent: t }))))]), note('Ask people before you film them, and use music you’re allowed to post.'), act(btn('Copy the list', async () => { try { await navigator.clipboard.writeText(text()); app.toast('Copied'); } catch { app.save(new Blob([text()], { type: 'text/plain' }), 'Shot list.txt'); } }))];
    }],

    study: ['Study a video', () => {
      const list = app.p.media.map((id) => media.get(id)).filter((m) => m?.kind === 'video').reverse(), pc = (v) => Math.round(v * 100) + '%';
      return [back(), note('Add a reel you like. The app finds its cuts and beat on this device. It isn’t added to your video.'), act(btn('Add a video to study', () => { app.keepNext = true; app.pick('video/*'); }, 'go')), ...list.map((m) => { const s = m.study; return h('div', { className: 'study' }, h('div', { className: 'list' }, h('div', {}, m.thumbs ? h('img', { className: 'pic', src: m.thumbs.url, alt: '' }) : null, h('p', {}, m.name, h('small', { textContent: `${m.dur.toFixed(1)} s` })), s ? null : btn('Study', async () => { await app.job('Studying the cuts', (say) => study(m, say)); app.panel(); }))),
        s ? h('div', { className: 'bars', role: 'img', ariaLabel: `${s.lens.length} shots, drawn by length` }, s.lens.map((x) => h('i', { style: `flex:${x}` }))) : null,
        s ? note([`${s.lens.length} shots in ${s.dur.toFixed(0)} s${s.part ? ' (first 90 s only)' : ''}. Outside the bursts, a typical shot lasts ${s.typical.toFixed(2)} s.`, s.bpm ? `About ${s.bpm} bpm. ${pc(s.on)} of the longer shots start on the beat${s.on > s.chance * 1.6 ? '' : ', which is close to what chance gives'}.` : 'No clear beat found.', `${s.bursts} fast burst${s.bursts === 1 ? '' : 's'}. ${pc(s.mono)} black and white.${s.flashes ? ` ${s.flashes} flash${s.flashes === 1 ? '' : 'es'}.` : ''}`].join(' ')) : null,
        s && s.lens.length > 2 ? act(btn('Cut my clips to this rhythm', () => { free(); return go({ op: 'copy_rhythm', media: m.id }).then(() => { app.player.seek(0); app.tl.fit(); }); })) : null); })];
    }],
  }, slam: async () => { const w = await app.prompt('Which word?', 'NOW'); if (w?.trim()) { const at = await snapped(app.p, app.player.t); await app.do([{ op: 'slam', text: w.trim(), at }], true); app.player.seek(at + 0.005); } }, words: async () => { const w = await app.prompt('Your words', ''); if (w?.trim()) app.do([{ op: 'words_on_beat', text: w.trim(), start: await snapped(app.p, app.player.t) }], true); }, end: async () => { const w = await app.prompt('Your name or title', ''); if (w?.trim()) app.do([{ op: 'end_card', text: w.trim() }], true); } };
}
