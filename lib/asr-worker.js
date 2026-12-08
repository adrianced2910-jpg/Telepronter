// Reconocimiento de voz en el teléfono (Whisper). Corre aparte para no congelar la app.
import { pipeline, env } from './transformers.min.js';

env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = new URL('./', import.meta.url).href;

let asr = null, mode = 'word';
const files = {};

function progress(p) {
  if (p.status === 'progress' && p.file) {
    files[p.file] = { loaded: p.loaded || 0, total: p.total || 0 };
    let l = 0, t = 0;
    for (const f of Object.values(files)) { l += f.loaded; t += f.total; }
    postMessage({ type: 'download', loaded: l, total: t });
  }
}

async function hasGPU() {
  try { return !!(self.navigator && navigator.gpu && await navigator.gpu.requestAdapter()); } catch (e) { return false; }
}

async function load() {
  const gpu = await hasGPU();
  const tries = [];
  if (gpu) tries.push(['onnx-community/whisper-base_timestamped', { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } }, 'word']);
  tries.push(['onnx-community/whisper-base_timestamped', { device: 'wasm', dtype: 'q8' }, 'word']);
  tries.push(['onnx-community/whisper-base', { device: 'wasm', dtype: 'q8' }, 'segment']);
  let lastErr;
  for (const [model, opts, m] of tries) {
    try {
      asr = await pipeline('automatic-speech-recognition', model, { ...opts, progress_callback: progress });
      mode = m;
      return;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

self.onmessage = async (e) => {
  const { audio } = e.data;
  try {
    if (!asr) { postMessage({ type: 'status', stage: 'loading' }); await load(); }
    postMessage({ type: 'status', stage: 'transcribing' });
    const opts = { language: 'spanish', task: 'transcribe', chunk_length_s: 30, stride_length_s: 5, return_timestamps: mode === 'word' ? 'word' : true };
    let out;
    try { out = await asr(audio, opts); }
    catch (err) {
      if (mode !== 'word') throw err;
      mode = 'segment';
      out = await asr(audio, { ...opts, return_timestamps: true });
    }
    postMessage({ type: 'done', mode, text: out.text || '', chunks: out.chunks || [] });
  } catch (err) {
    postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
