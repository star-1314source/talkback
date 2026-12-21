// 讲回去 TalkBack · 转写引擎：Whisper（transformers.js + ONNX Runtime WASM）
// 这个文件不直接碰 DOM 和 window：主线程的 asr.js 会把它放进 Web Worker 里跑，
// 这样模型加载和听写推理都在后台线程，导入视频时页面不会再被冻住。
import { Converter } from '../vendor/opencc/t2cn.js';

export const ASR_MODELS = {
  tiny: { id: 'Xenova/whisper-tiny', label: '极速 tiny', size: '约 45 MB', desc: '最快最省流量，准确率一般' },
  base: { id: 'Xenova/whisper-base', label: '标准 base', size: '约 82 MB', desc: '速度和准确率均衡，中文偶尔出繁体' },
  small: { id: 'Xenova/whisper-small', label: '精细 small', size: '约 255 MB', desc: '中文更准、带标点（推荐）' },
};
export const DEFAULT_ASR_MODEL = 'small';

const REMOTE_HOST = 'https://hf-mirror.com/';
const SAMPLE_RATE = 16000;
const CHUNK_SEC = 30; // Whisper 的窗口本来就是 30 秒；按窗听写，顺便报进度

let tfPromise = null;
const pipes = new Map();

function loadTF() {
  if (!tfPromise) {
    tfPromise = (async () => {
      const tf = await import('../vendor/transformers/transformers.min.js');
      const env = tf.env;
      env.allowLocalModels = false;
      env.allowRemoteModels = true;
      env.remoteHost = REMOTE_HOST;
      // 运行时 wasm 用本地 vendor 里的那份，不走外网 CDN
      env.backends.onnx.wasm.wasmPaths = new URL('../vendor/transformers/', import.meta.url).href;
      env.backends.onnx.wasm.numThreads = 1;
      return tf;
    })();
  }
  return tfPromise;
}

let t2sFn = null;
function toSimplified(text) {
  if (!text) return '';
  if (!t2sFn) {
    try {
      const conv = Converter({ from: 't', to: 'cn' });
      t2sFn = (s) => conv(s);
    } catch { t2sFn = (s) => s; }
  }
  try { return t2sFn(text); } catch { return text; }
}

function fileLabel(file) {
  if (!file) return '资源';
  if (/encoder/i.test(file)) return '编码器';
  if (/decoder/i.test(file)) return '解码器';
  if (/tokenizer|vocab|merges/i.test(file)) return '词表';
  return file.split('/').pop();
}

async function getPipeline(modelKey, onProgress) {
  const meta = ASR_MODELS[modelKey] || ASR_MODELS[DEFAULT_ASR_MODEL];
  if (pipes.has(meta.id)) return pipes.get(meta.id);
  const tf = await loadTF();
  const pipe = await tf.pipeline('automatic-speech-recognition', meta.id, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: (p) => {
      if (!onProgress) return;
      if (p && p.status === 'progress' && p.file) {
        const pct = p.total ? Math.round((p.loaded / p.total) * 100) : 0;
        onProgress({ file: p.file, label: fileLabel(p.file), loaded: p.loaded || 0, total: p.total || 0, percent: pct });
      }
    },
  });
  pipes.set(meta.id, pipe);
  return pipe;
}

export function isModelLoaded(model = DEFAULT_ASR_MODEL) {
  const meta = ASR_MODELS[model] || ASR_MODELS[DEFAULT_ASR_MODEL];
  return pipes.has(meta.id);
}

/**
 * 听写一段 16kHz 单声道音频。
 * @param {Float32Array} audio
 * @param {{ model?: string, onModelProgress?: (p: object) => void, onChunk?: (done: number, total: number, text: string) => void }} opts
 * @returns {Promise<{ text: string, chunks: number }>}
 */
export async function transcribeAudio(audio, { model = DEFAULT_ASR_MODEL, onModelProgress, onChunk } = {}) {
  const modelKey = ASR_MODELS[model] ? model : DEFAULT_ASR_MODEL;
  const pipe = await getPipeline(modelKey, onModelProgress);
  const CHUNK = CHUNK_SEC * SAMPLE_RATE;
  const total = Math.max(1, Math.ceil(audio.length / CHUNK));
  const parts = [];
  let partial = '';
  for (let i = 0; i < total; i++) {
    const seg = audio.subarray(i * CHUNK, Math.min(audio.length, (i + 1) * CHUNK));
    const out = await pipe(seg, { language: 'chinese', task: 'transcribe' });
    const part = String(out?.text || '').trim();
    if (part) parts.push(part);
    // 每听完一段就把「到目前为止的文字」交出去：界面边听边出字，草稿也能同步保存；
    // 就算中途浏览器崩了，已经听出来的部分也不会白费。
    partial = toSimplified(parts.join(' ').replace(/\s+/g, ' ').trim());
    try { onChunk?.(i + 1, total, partial); } catch { /* ignore */ }
  }
  return { text: partial, chunks: total };
}
