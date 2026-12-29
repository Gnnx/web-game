// Procedural WebAudio SFX + adaptive drone. No asset files: everything is synthesized,
// so the game still works offline and loads instantly.

const NOTES = [0, 3, 5, 7, 10];

export class Audio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.voices = [];      // timestamps of recent one-shots, used as a budget
    this.noise = null;
    this.musicTimer = 0;
    this.musicStep = 0;
    this.intensity = 0;
    this.root = 55;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.85;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.ratio.value = 6;
    this.master.connect(this.comp);
    this.comp.connect(ctx.destination);

    this.sfx = ctx.createGain();
    this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);
    this.mus = ctx.createGain();
    this.mus.gain.value = 0.0;
    this.mus.connect(this.master);

    // 2s of white noise reused by every percussive sound.
    const len = Math.floor(ctx.sampleRate * 2);
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    this.ready = true;
  }

  resume() {
    this.init();
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  stopMusic() {
    this.intensity = 0;
    if (this.mus) { try { this.mus.gain.value = 0; } catch { /* ignore */ } }
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.85;
    try { localStorage.setItem('dz-muted', m ? '1' : '0'); } catch { /* private mode */ }
  }

  get now() { return this.ctx ? this.ctx.currentTime : 0; }

  // Hard voice cap so a horde of 100 zombies cannot blow up the mixer.
  budget(n = 1) {
    if (!this.ready || this.muted) return false;
    const t = this.now;
    while (this.voices.length && t - this.voices[0] > 0.1) this.voices.shift();
    if (this.voices.length + n > 14) return false;
    for (let i = 0; i < n; i++) this.voices.push(t);
    return true;
  }

  _noiseSrc(dur, rate = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.playbackRate.value = rate;
    s.loop = true;
    return s;
  }

  _env(g, peak, attack, dur, shape = 'exp') {
    const t = this.now;
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    if (shape === 'exp') g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    else g.gain.linearRampToValueAtTime(0.0001, t + dur);
  }

  noiseBurst({ dur = 0.1, peak = 0.3, type = 'lowpass', freq = 1200, q = 1, sweep = 0, rate = 1 }) {
    if (!this.budget()) return;
    const ctx = this.ctx, t = this.now;
    const src = this._noiseSrc(dur, rate);
    const flt = ctx.createBiquadFilter();
    flt.type = type;
    flt.frequency.setValueAtTime(freq, t);
    if (sweep) flt.frequency.exponentialRampToValueAtTime(Math.max(40, sweep), t + dur);
    flt.Q.value = q;
    const g = ctx.createGain();
    src.connect(flt); flt.connect(g); g.connect(this.sfx);
    this._env(g, peak, Math.min(0.008, dur * 0.2), dur);
    src.start(t); src.stop(t + dur + 0.02);
  }

  tone({ freq = 220, type = 'sine', dur = 0.15, peak = 0.2, glide = 0, delay = 0, detune = 0 }) {
    if (!this.budget()) return;
    const ctx = this.ctx, t = this.now + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(20, glide), t + dur);
    o.detune.value = detune;
    const g = ctx.createGain();
    o.connect(g); g.connect(this.sfx);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t); o.stop(t + dur + 0.02);
  }

  shoot(kind) {
    switch (kind) {
      case 'smg':
        this.noiseBurst({ dur: 0.07, peak: 0.16, freq: 2600, sweep: 500, type: 'bandpass', q: 1.2, rate: 1.5 });
        this.tone({ freq: 190, glide: 70, dur: 0.06, peak: 0.1, type: 'square' });
        break;
      case 'shotgun':
        this.noiseBurst({ dur: 0.22, peak: 0.34, freq: 1700, sweep: 180, type: 'lowpass' });
        this.tone({ freq: 120, glide: 45, dur: 0.2, peak: 0.22, type: 'sawtooth' });
        break;
      case 'dmr':
        this.noiseBurst({ dur: 0.16, peak: 0.3, freq: 3000, sweep: 260, type: 'bandpass', q: 0.8, rate: 1.8 });
        this.tone({ freq: 260, glide: 60, dur: 0.14, peak: 0.16, type: 'square' });
        break;
      case 'launcher':
        this.noiseBurst({ dur: 0.18, peak: 0.24, freq: 900, sweep: 120, type: 'lowpass' });
        this.tone({ freq: 90, glide: 40, dur: 0.24, peak: 0.2, type: 'triangle' });
        break;
      case 'zacid':
        this.noiseBurst({ dur: 0.14, peak: 0.14, freq: 1400, sweep: 2400, type: 'bandpass', q: 3 });
        this.tone({ freq: 520, glide: 900, dur: 0.12, peak: 0.07, type: 'sawtooth' });
        break;
      default: // pistol
        this.noiseBurst({ dur: 0.09, peak: 0.22, freq: 2200, sweep: 400, type: 'bandpass', q: 1.4, rate: 1.3 });
        this.tone({ freq: 220, glide: 80, dur: 0.08, peak: 0.13, type: 'square' });
    }
  }

  explosion() {
    this.noiseBurst({ dur: 0.75, peak: 0.5, freq: 900, sweep: 70, type: 'lowpass' });
    this.tone({ freq: 70, glide: 28, dur: 0.5, peak: 0.35, type: 'triangle' });
  }

  hit(power = 1) {
    this.noiseBurst({ dur: 0.05, peak: 0.08 * power, freq: 900 + 500 * power, sweep: 200, type: 'bandpass', q: 2, rate: 1.2 });
  }

  gib() {
    this.noiseBurst({ dur: 0.2, peak: 0.2, freq: 700, sweep: 110, type: 'lowpass' });
    this.tone({ freq: 150, glide: 55, dur: 0.18, peak: 0.1, type: 'sawtooth' });
  }

  hurt() {
    this.tone({ freq: 320, glide: 70, dur: 0.3, peak: 0.28, type: 'sawtooth' });
    this.noiseBurst({ dur: 0.16, peak: 0.18, freq: 600, sweep: 120, type: 'lowpass' });
  }

  vocal(kind) {
    if (kind === 'shriek') {
      this.tone({ freq: 780 + Math.random() * 220, glide: 1500, dur: 0.22, peak: 0.07, type: 'sawtooth' });
    } else if (kind === 'roar') {
      this.tone({ freq: 80 + Math.random() * 20, glide: 46, dur: 0.7, peak: 0.16, type: 'sawtooth' });
      this.noiseBurst({ dur: 0.6, peak: 0.1, freq: 300, sweep: 90, type: 'lowpass' });
    } else if (kind === 'hiss') {
      this.noiseBurst({ dur: 0.3, peak: 0.07, freq: 3200, sweep: 1200, type: 'bandpass', q: 2 });
    } else {
      this.tone({ freq: 95 + Math.random() * 40, glide: 60, dur: 0.45, peak: 0.08, type: 'sawtooth', detune: 18 });
    }
  }

  pickup(good = true) {
    const base = good ? 520 : 260;
    this.tone({ freq: base, dur: 0.09, peak: 0.12, type: 'triangle' });
    this.tone({ freq: base * 1.5, dur: 0.11, peak: 0.1, type: 'triangle', delay: 0.06 });
    if (good) this.tone({ freq: base * 2, dur: 0.14, peak: 0.08, type: 'sine', delay: 0.12 });
  }

  levelup() {
    [0, 4, 7, 12].forEach((n, i) =>
      this.tone({ freq: 330 * Math.pow(2, n / 12), dur: 0.5, peak: 0.11, type: 'triangle', delay: i * 0.07 }));
  }

  ui(up = true) {
    this.tone({ freq: up ? 880 : 440, dur: 0.07, peak: 0.1, type: 'square' });
  }

  waveStart(n) {
    this.tone({ freq: 110, glide: 55, dur: 1.1, peak: 0.2, type: 'sawtooth' });
    this.noiseBurst({ dur: 0.9, peak: 0.12, freq: 400, sweep: 90, type: 'lowpass' });
    if (n % 5 === 0) this.tone({ freq: 62, glide: 40, dur: 1.6, peak: 0.22, type: 'square' });
  }

  gameOver() {
    [330, 262, 196, 147].forEach((f, i) =>
      this.tone({ freq: f, dur: 0.7, peak: 0.16, type: 'sawtooth', delay: i * 0.22 }));
  }

  // ---- adaptive music: pulsing bass + noise hats, tempo with wave count ----
  tickMusic(dt) {
    if (!this.ready || this.muted) return;
    if (this.mus) this.mus.gain.value = 0.16 + 0.1 * Math.min(1, this.intensity);
    this.musicTimer -= dt;
    const beat = Math.max(0.19, 0.34 - this.intensity * 0.014);
    if (this.musicTimer > 0) return;
    this.musicTimer = beat;
    const s = this.musicStep++ % 16;
    const ctx = this.ctx, t = this.now;

    // kick on 0/8
    if (s % 8 === 0) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(120, t);
      o.frequency.exponentialRampToValueAtTime(38, t + 0.14);
      g.gain.setValueAtTime(0.5, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      o.connect(g); g.connect(this.mus);
      o.start(t); o.stop(t + 0.22);
    }
    // bass ostinato
    if (s % 2 === 0 || (this.intensity > 4 && s % 2 === 1)) {
      const deg = NOTES[[0, 0, 3, 0, 5, 0, 3, 7][s % 8]] % 12;
      const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
      o.type = 'sawtooth';
      o.frequency.value = this.root * Math.pow(2, deg / 12);
      f.type = 'lowpass';
      f.frequency.value = 240 + this.intensity * 70;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.24, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + beat * 1.5);
      o.connect(f); f.connect(g); g.connect(this.mus);
      o.start(t); o.stop(t + beat * 1.7);
    }
    // hat
    if (this.intensity > 1 && s % 4 === 2) {
      const src = this._noiseSrc(0.05, 2);
      const f = ctx.createBiquadFilter();
      f.type = 'highpass'; f.frequency.value = 6500;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.1, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      src.connect(f); f.connect(g); g.connect(this.mus);
      src.start(t); src.stop(t + 0.07);
    }
  }
}

export const audio = new Audio();
