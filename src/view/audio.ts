/** Every sound is synthesised, so there are no asset files. Starts on the first user gesture. */
export class Sound {
  muted = false;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private recent: number[] = [];

  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = (this.ctx = new AudioContext());
    const squash = ctx.createDynamicsCompressor();
    squash.threshold.value = -16;
    squash.ratio.value = 6;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(squash).connect(ctx.destination);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // The sea: slow-breathing filtered noise.
    for (const [freq, level, rate] of [
      [380, 0.05, 0.11],
      [900, 0.018, 0.17],
    ]) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = level;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = rate;
      const depth = ctx.createGain();
      depth.gain.value = level * 0.5;
      lfo.connect(depth).connect(g.gain);
      src.connect(f).connect(g).connect(this.master);
      src.start();
      lfo.start();
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }

  private burst(type: BiquadFilterType, from: number, to: number, length: number, level: number, delay = 0) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + length);
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + length);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 2, length + 0.05);
  }

  private allowed(): boolean {
    if (!this.ctx || this.muted) return false;
    const now = this.ctx.currentTime;
    this.recent = this.recent.filter((t) => now - t < 0.25);
    if (this.recent.length > 14) return false;
    this.recent.push(now);
    return true;
  }

  /** `distance` is from the camera's focus; sound arrives late and dull from far off. */
  gun(distance: number) {
    if (!this.allowed()) return;
    const near = 1 / (1 + distance / 170);
    const delay = distance / 700 + Math.random() * 0.02;
    this.burst('lowpass', 900 + 2600 * near, 60, 1.1 + Math.random() * 0.5, 0.55 * near, delay);
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(95 + Math.random() * 20, t);
    o.frequency.exponentialRampToValueAtTime(32, t + 0.4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.6 * near, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.55);
  }

  private cracks = 0;

  /** Small arms: thin dry cracks that don't carry. They have their own limit, so as never to crowd out the guns. */
  musketry(distance: number, rounds: number, automatic: boolean) {
    if (!this.ctx || this.muted || distance > 450) return;
    const now = this.ctx.currentTime;
    if (now < this.cracks) return;
    this.cracks = now + 0.12;
    const near = 1 / (1 + (distance / 45) ** 1.5);
    for (let i = 0; i < Math.min(rounds, automatic ? 5 : 3); i++) {
      const delay = distance / 700 + (automatic ? i * 0.085 : Math.random() * 0.45);
      this.burst('bandpass', 2600 + Math.random() * 1400, 700, 0.07 + Math.random() * 0.05, 0.3 * near, delay);
      if (distance < 120) this.burst('lowpass', 700, 120, 0.12, 0.16 * near, delay);
    }
  }

  hit(distance: number) {
    if (!this.allowed()) return;
    const near = 1 / (1 + distance / 150);
    // A crack of splitting oak over a dull, heavy thud.
    this.burst('bandpass', 2200 + Math.random() * 1200, 260, 0.2, 0.85 * near);
    this.burst('lowpass', 420, 45, 0.35, 1.1 * near);
  }

  /** Shot on iron plate: a struck-bell ring with a sharp edge. */
  clang(distance: number) {
    if (!this.allowed()) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const near = 1 / (1 + distance / 150);
    this.burst('highpass', 3200, 1800, 0.08, 0.35 * near);
    const pitch = 340 + Math.random() * 120;
    for (const [k, level] of [[1, 0.2], [2.76, 0.12], [5.4, 0.06]]) {
      const o = ctx.createOscillator();
      o.frequency.value = pitch * k;
      const g = ctx.createGain();
      g.gain.setValueAtTime(level * near, t);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 1.1 / Math.sqrt(k));
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 1.2);
    }
  }

  explosion(distance: number) {
    if (!this.ctx || this.muted) return;
    const near = 1 / (1 + distance / 400);
    this.burst('lowpass', 2600, 40, 4, 1.3 * near);
    this.burst('lowpass', 500, 30, 5, 1.1 * near, 0.25);
  }

  splash(distance: number) {
    if (!this.allowed()) return;
    this.burst('highpass', 900, 2600, 0.5, 0.07 / (1 + distance / 150));
  }

  timber(distance: number) {
    if (!this.ctx || this.muted) return;
    const near = 1 / (1 + distance / 300);
    for (let i = 0; i < 9; i++) this.burst('bandpass', 700 + Math.random() * 1600, 150, 0.16, 0.5 * near, i * 0.13 + Math.random() * 0.15);
    this.burst('lowpass', 1400, 90, 1.6, 0.5 * near, 2.4);
  }
}
