// 讲回去 TalkBack · 录制器：摄像头/麦克风 + MediaRecorder + 实时语音转写（Web Speech API）

const VIDEO_MIMES = [
  'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=h264,opus',
  'video/mp4;codecs=h264,aac', 'video/mp4', 'video/webm',
];
const AUDIO_MIMES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];

function pickMime(audioOnly) {
  if (typeof MediaRecorder === 'undefined') return '';
  const list = audioOnly ? AUDIO_MIMES : VIDEO_MIMES;
  return list.find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) || '';
}

function friendlyMediaError(e) {
  const name = e && e.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return '没有拿到摄像头 / 麦克风的权限。请点地址栏左侧的图标，把摄像头和麦克风设为「允许」，然后重试。';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return '没有检测到摄像头或麦克风。插好设备后点「重新检测」。';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return '摄像头或麦克风正被其他程序占用（比如会议软件），关掉它再试。';
  }
  return `打不开摄像头 / 麦克风：${(e && e.message) || e}`;
}

export class StudioRecorder {
  constructor(videoEl, handlers = {}) {
    this.videoEl = videoEl;
    this.handlers = handlers;
    this.stream = null;
    this.rec = null;
    this.chunks = [];
    this.state = 'idle'; // idle | ready | recording | paused
    this.audioOnly = false;
    this.elapsedMs = 0;
    this.lastTick = 0;
    this.tickTimer = null;
    this.finalText = '';
    this.interimText = '';
    this.SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
    this.sr = null;
    this.speechWanted = false;
    this.speechRestarts = 0;
    this.speechWarned = false;
    this.destroyed = false;
  }

  emit(name, ...args) { if (this.handlers[name]) this.handlers[name](...args); }
  setState(s) { this.state = s; this.emit('onState', s); }

  /** 打开摄像头和麦克风（没有摄像头时自动降级为纯音频） */
  async init() {
    this.destroyed = false;
    this._releaseStream();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前页面无法使用摄像头：请通过 http://127.0.0.1 或 https 打开，不要直接双击 HTML 文件。');
    }
    let stream = null;
    let audioOnly = false;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (e) {
      const canFallback = ['NotFoundError', 'NotReadableError', 'OverconstrainedError'].includes(e && e.name);
      if (!canFallback) throw new Error(friendlyMediaError(e));
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        audioOnly = true;
      } catch (e2) {
        throw new Error(friendlyMediaError(e2));
      }
    }
    if (this.destroyed) { stream.getTracks().forEach((t) => t.stop()); return { audioOnly: true }; }
    this.stream = stream;
    this.audioOnly = audioOnly;
    this.videoEl.srcObject = stream;
    this.videoEl.muted = true;
    this.videoEl.playsInline = true;
    this.videoEl.classList.remove('mirror-off');
    try { await this.videoEl.play(); } catch { /* 自动播放被拦截时忽略 */ }
    this.setState('ready');
    return { audioOnly };
  }

  _releaseStream() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* ignore */ } });
      this.stream = null;
    }
  }

  _clearTick() {
    if (this.tickTimer) { clearInterval(this.tickTimer); this.tickTimer = null; }
  }

  _tick() {
    if (this.state === 'recording') {
      const now = performance.now();
      this.elapsedMs += now - this.lastTick;
      this.lastTick = now;
    }
    this.emit('onTick', Math.floor(this.elapsedMs / 1000));
  }

  async start() {
    if (!this.stream) await this.init();
    if (typeof MediaRecorder === 'undefined') throw new Error('当前浏览器不支持录像（MediaRecorder），请换用新版 Edge 或 Chrome。');
    const mime = pickMime(this.audioOnly);
    const opts = { audioBitsPerSecond: 128000 };
    if (mime) opts.mimeType = mime;
    if (!this.audioOnly) opts.videoBitsPerSecond = 2400000;
    this.chunks = [];
    this._backedUp = 0;
    this.rec = new MediaRecorder(this.stream, opts);
    this.rec.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.rec.onerror = (e) => { this.emit('onError', `录制出错：${(e.error && e.error.name) || '未知错误'}`); };
    this.elapsedMs = 0;
    this.finalText = '';
    this.interimText = '';
    this.speechRestarts = 0;
    this.speechWarned = false;
    this.rec.start(1000);
    this.lastTick = performance.now();
    this._clearTick();
    this.tickTimer = setInterval(() => this._tick(), 200);
    this.setState('recording');
    this.emit('onTick', 0);
    this._startSpeech();
  }

  pause() {
    if (this.state !== 'recording') return;
    this._tick();
    try { this.rec.pause(); } catch { /* ignore */ }
    this._stopSpeech();
    this.setState('paused');
  }

  resume() {
    if (this.state !== 'paused') return;
    try { this.rec.resume(); } catch { /* ignore */ }
    this.lastTick = performance.now();
    this.setState('recording');
    this._startSpeech();
  }

  /** 结束录制，返回视频 Blob 与讲稿 */
  stop() {
    return new Promise((resolve) => {
      const finish = () => {
        this._clearTick();
        this._stopSpeech();
        const blob = new Blob(this.chunks, { type: (this.rec && this.rec.mimeType) || 'video/webm' });
        const durationSec = Math.max(1, Math.round(this.elapsedMs / 1000));
        const transcript = (this.finalText || this.interimText || '').trim();
        this.chunks = [];
        this._releaseStream();
        this.videoEl.srcObject = null;
        this.rec = null;
        this.setState('idle');
        resolve({ blob, durationSec, mime: blob.type, audioOnly: this.audioOnly, transcript });
      };
      if (!this.rec || this.rec.state === 'inactive') { finish(); return; }
      this.rec.onstop = finish;
      try { this.rec.stop(); } catch { finish(); }
    });
  }

  /** 重录：释放当前录制，但保留摄像头流（若已释放则重新打开） */
  async restart() {
    this._clearTick();
    this._stopSpeech();
    if (this.rec && this.rec.state !== 'inactive') {
      try { this.rec.onstop = null; this.rec.stop(); } catch { /* ignore */ }
    }
    this.rec = null;
    this.chunks = [];
    this._backedUp = 0;
    this.elapsedMs = 0;
    this.finalText = '';
    this.interimText = '';
    this.emit('onTick', 0);
    this.emit('onSpeech', { final: '', interim: '' });
    this.setState('ready');
  }

  /**
   * 取出自上次调用以来新产生的录制分片（不离开录制缓冲，不会影响最终成片）。
   * 供页面把它写进 IndexedDB 草稿：边录边存，录制中途刷新 / 崩溃也不至于整段丢掉。
   */
  takeFreshChunks() {
    const start = this._backedUp || 0;
    const fresh = this.chunks.slice(start);
    this._backedUp = this.chunks.length;
    return fresh;
  }

  // ------------------------------ 语音转写 ------------------------------
  getTranscript() { return (this.finalText || '').trim(); }

  _startSpeech() {
    if (!this.SR) {
      if (!this.speechWarned) {
        this.speechWarned = true;
        this.emit('onSpeechStatus', { state: 'warn', text: '当前浏览器不支持实时转写，讲完后可以在右侧手动输入 / 粘贴讲稿。' });
      }
      return;
    }
    if (this.speechRestarts > 40) {
      this.emit('onSpeechStatus', { state: 'warn', text: '转写中断次数太多，已停止实时转写；讲完后可手动补全讲稿。' });
      return;
    }
    this.speechWanted = true;
    let rec;
    try { rec = new this.SR(); } catch { return; }
    this.sr = rec;
    rec.lang = 'zh-CN';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let endedAt = 0;
    rec.onstart = () => {
      this.emit('onSpeechStatus', { state: 'on', text: '正在实时转写，边说边出字' });
    };
    rec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const txt = res[0] ? res[0].transcript : '';
        if (res.isFinal) this._appendFinal(txt);
        else interim += txt;
      }
      this.interimText = interim;
      this.emit('onSpeech', { final: this.finalText, interim: this.interimText });
    };
    rec.onerror = (ev) => {
      const err = ev && ev.error;
      if (err === 'no-speech' || err === 'aborted') return;
      this.speechWanted = false;
      const text = (err === 'not-allowed' || err === 'service-not-allowed')
        ? '麦克风权限被拒绝，实时转写不可用；讲完后可手动补全讲稿。'
        : err === 'network'
          ? '实时转写需要联网，当前不可用；讲完后可手动补全讲稿。'
          : '实时转写暂时不可用；讲完后可手动补全讲稿。';
      this.emit('onSpeechStatus', { state: 'warn', text });
    };
    rec.onend = () => {
      endedAt = Date.now();
      if (this.speechWanted && (this.state === 'recording' || this.state === 'paused') && !this.destroyed) {
        // 浏览器会在静音一段时间后自动结束，这里自动续上
        const delay = Date.now() - (this._srStartedAt || 0) < 800 ? 600 : 120;
        this.speechRestarts++;
        this._srStartedAt = Date.now();
        setTimeout(() => {
          if (this.speechWanted && this.state === 'recording') {
            try { rec.start(); } catch { /* 已在运行则忽略 */ }
          }
        }, delay);
      }
    };
    this._srStartedAt = Date.now();
    try { rec.start(); } catch { /* 已在运行则忽略 */ }
  }

  _appendFinal(txt) {
    const t = String(txt || '').trim();
    if (!t) return;
    // 中文片段之间补逗号，便于阅读；已有标点则不重复加
    const last = this.finalText.slice(-1);
    if (this.finalText && !/[，。！？；：、,.!?;:…\n]$/.test(last)) this.finalText += '，';
    this.finalText += t;
  }

  _stopSpeech() {
    this.speechWanted = false;
    this.interimText = '';
    if (this.sr) {
      try { this.sr.onend = null; this.sr.onerror = null; this.sr.onresult = null; this.sr.stop(); } catch { /* ignore */ }
      this.sr = null;
    }
  }

  setMirror(on) {
    this.videoEl.classList.toggle('mirror-off', !on);
  }

  destroy() {
    this.destroyed = true;
    this._clearTick();
    this._stopSpeech();
    if (this.rec && this.rec.state !== 'inactive') {
      try { this.rec.onstop = null; this.rec.stop(); } catch { /* ignore */ }
    }
    this.rec = null;
    this.chunks = [];
    this._releaseStream();
    if (this.videoEl) this.videoEl.srcObject = null;
    this.state = 'idle';
  }
}
