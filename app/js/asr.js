// 讲回去 TalkBack · 本地语音转写：Whisper 在浏览器里跑（transformers.js + ONNX Runtime WASM）
// 不需要任何 API Key，音频不会离开本机；只有模型文件首次从 hf-mirror.com 下载并缓存。
import { Converter } from '../vendor/opencc/t2cn.js';

export const ASR_MODELS = {
  tiny: { id: 'Xenova/whisper-tiny', label: '极速 tiny', size: '约 45 MB', desc: '最快最省流量，准确率一般' },
  base: { id: 'Xenova/whisper-base', label: '标准 base', size: '约 82 MB', desc: '速度和准确率均衡，中文偶尔出繁体' },
  small: { id: 'Xenova/whisper-small', label: '精细 small', size: '约 255 MB', desc: '中文更准、带标点（推荐）' },
};
export const DEFAULT_ASR_MODEL = 'small';

const REMOTE_HOST = 'https://hf-mirror.com/';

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

/** 把任意音/视频文件解成 16 kHz 单声道 Float32 采样 */
export async function decodeTo16k(blob) {
  const arr = await blob.arrayBuffer();
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  let decoded;
  try {
    decoded = await ac.decodeAudioData(arr.slice(0));
  } catch (e) {
    try { ac.close(); } catch { /* ignore */ }
    throw new Error('浏览器解不开这个文件的音轨（可能是特殊编码或没有声音）——试试转成 mp4 / mp3 再导入');
  }
  try { ac.close(); } catch { /* ignore */ }
  const duration = decoded.duration || 0;
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const off = new Offline(1, Math.max(1, Math.ceil(duration * 16000)), 16000);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start(0);
  const rendered = await off.startRendering();
  return { audio: rendered.getChannelData(0), duration };
}

/**
 * 转写一段音视频 Blob。
 * @param {Blob} blob
 * @param {{ model?: string, onProgress?: (p: object) => void }} opts
 * @returns {Promise<{ text: string, duration: number }>}
 */
export async function transcribeBlob(blob, { model = DEFAULT_ASR_MODEL, onProgress = () => {} } = {}) {
  const modelKey = ASR_MODELS[model] ? model : DEFAULT_ASR_MODEL;
  const meta = ASR_MODELS[modelKey];
  onProgress({ phase: 'decode', text: '正在读取音轨…' });
  const { audio, duration } = await decodeTo16k(blob);
  if (!audio || !audio.length) throw new Error('这段文件里没有声音');
  // 几乎是一片安静（没录到人声）就不必加载模型了，避免 Whisper 对着静音瞎编
  let sum = 0, n = 0;
  for (let i = 0; i < audio.length; i += 40) { sum += Math.abs(audio[i]); n++; }
  if (n && sum / n < 0.0004) {
    onProgress({ phase: 'asr', percent: 100, text: '这段音频几乎是静音，没有检测到说话声' });
    return { text: '', duration };
  }

  onProgress({ phase: 'model', percent: 0, text: `正在准备本地语音模型（${meta.label}，${meta.size}）…` });
  let lastPaint = 0;
  const pipe = await getPipeline(modelKey, (p) => {
    const now = Date.now();
    if (now - lastPaint < 120 && p.percent < 100) return;
    lastPaint = now;
    onProgress({
      phase: 'model', percent: p.percent,
      text: `首次使用需下载语音模型（${meta.size}，只下这一次）：${p.label} ${p.percent}%`,
    });
  });

  onProgress({ phase: 'asr', percent: 0, text: `模型就绪，正在听写 ${Math.round(duration)} 秒的讲解…` });
  const out = await pipe(audio, {
    language: 'chinese',
    task: 'transcribe',
    chunk_length_s: 30,
    stride_length_s: 5,
  });
  const text = toSimplified(String(out?.text || '').trim());
  return { text, duration };
}

export function isModelLoaded(model = DEFAULT_ASR_MODEL) {
  const meta = ASR_MODELS[model] || ASR_MODELS[DEFAULT_ASR_MODEL];
  return pipes.has(meta.id);
}
