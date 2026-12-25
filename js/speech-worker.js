import * as ort from '../lib/ort.mjs';
import { recognise } from './speech-core.js';
ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL('../lib/', import.meta.url).href;
let ready;
onmessage = async ({ data }) => {
  try {
    ready ||= (async () => ({ session: await ort.InferenceSession.create(data.model, { executionProviders: ['wasm'] }), tokens: data.tokens }))();
    const { session, tokens } = await ready;
    const words = await recognise(ort, session, tokens, data.audio, (p) => postMessage({ id: data.id, progress: p }));
    postMessage({ id: data.id, words });
  } catch (e) { ready = null; postMessage({ id: data.id, error: String(e?.message || e) }); }
};
