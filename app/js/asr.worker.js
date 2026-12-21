// 讲回去 TalkBack · 语音转写 Worker
// Whisper 推理放在后台线程里：导入视频/录音后，主界面照样能滚动、能点，不会再“卡死”。
import { transcribeAudio } from './asr-engine.js';

// 串行队列：同一时刻只跑一段听写，模型只加载一次
let queue = Promise.resolve();

self.onmessage = (e) => {
  const msg = e.data || {};
  if (msg.cmd !== 'transcribe') return;
  const { id, audio, model } = msg;
  queue = queue.then(async () => {
    try {
      const { text } = await transcribeAudio(audio, {
        model,
        onModelProgress: (p) => self.postMessage({ id, type: 'progress', phase: 'model', ...p }),
        onChunk: (done, total, text) => self.postMessage({ id, type: 'progress', phase: 'asr', done, total, text }),
      });
      self.postMessage({ id, type: 'done', text });
    } catch (err) {
      self.postMessage({ id, type: 'error', message: (err && err.message) || String(err) });
    }
  });
};
