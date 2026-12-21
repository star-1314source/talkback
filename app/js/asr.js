// 讲回去 TalkBack · 本地语音转写入口（主线程侧）
//   1. decodeTo16k：用浏览器自带解码器把音/视频解成 16kHz 单声道 Float32（异步、不占主线程）
//   2. 听写：交给 asr.worker.js 在后台线程跑 Whisper（transformers.js + ONNX Runtime WASM），
//      主线程不再被推理冻住——导入视频时界面照样能点、能滚、能换页。
// 不需要任何 API Key，音频不会离开本机；只有模型文件首次从 hf-mirror.com 下载并缓存。
export { ASR_MODELS, DEFAULT_ASR_MODEL, isModelLoaded } from './asr-engine.js';
import { ASR_MODELS, DEFAULT_ASR_MODEL } from './asr-engine.js';

let worker = null;
let seq = 0;
const pending = new Map();

function failAll(err) {
  const e = err instanceof Error ? err : new Error(String(err));
  for (const p of pending.values()) p.reject(e);
  pending.clear();
}

function getWorker() {
  if (worker) return worker;
  const w = new Worker(new URL('./asr.worker.js', import.meta.url), { type: 'module' });
  w.onmessage = (e) => {
    const m = e.data || {};
    const p = pending.get(m.id);
    if (!p) return;
    if (m.type === 'progress') {
      try { p.onProgress(m); } catch { /* ignore */ }
    } else if (m.type === 'done') {
      pending.delete(m.id);
      p.resolve(m);
    } else {
      pending.delete(m.id);
      p.reject(new Error(m.message || '转写失败'));
    }
  };
  w.onerror = (e) => {
    const err = new Error((e && e.message) || '转写线程启动失败');
    if (worker === w) { try { w.terminate(); } catch { /* ignore */ } worker = null; }
    failAll(err);
  };
  worker = w;
  return w;
}

/** 把任意音/视频文件解成 16 kHz 单声道 Float32 采样 */
export async function decodeTo16k(blob) {
  const arr = await blob.arrayBuffer();
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  let decoded;
  try {
    decoded = await ac.decodeAudioData(arr);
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
 * 转写一段音/视频 Blob。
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
  const id = ++seq;
  let lastPaint = 0;
  const res = await new Promise((resolve, reject) => {
    pending.set(id, {
      resolve,
      reject,
      onProgress(p) {
        if (p.phase === 'model') {
          const now = Date.now();
          if (now - lastPaint < 120 && p.percent < 100) return;
          lastPaint = now;
          onProgress({
            phase: 'model', percent: p.percent,
            text: `首次使用需下载语音模型（${meta.size}，只下这一次）：${p.label} ${p.percent}%`,
          });
        } else if (p.phase === 'asr') {
          const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
          onProgress({
            phase: 'asr', percent: pct, partial: p.text || '',
            text: `模型就绪，正在听写第 ${p.done}/${p.total} 段（共 ${Math.round(duration)} 秒）…`,
          });
        }
      },
    });
    try {
      // 把解码好的 16kHz 采样直接转交给 Worker（零拷贝），推理全程不占主线程
      const w = getWorker();
      w.postMessage({ cmd: 'transcribe', id, audio, model: modelKey }, [audio.buffer]);
    } catch (err) {
      pending.delete(id);
      reject(err);
    }
  });
  return { text: res.text || '', duration };
}
