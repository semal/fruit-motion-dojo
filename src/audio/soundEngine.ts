/**
 * Web Audio API 过程化音效 + 自适应道场 BGM（零外部音频素材）
 * 音效与 BGM 独立静音/音量，不阻塞主线程（调度走 AudioParam）。
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private enabled = true;
  private volume = 0.85;
  private bgmEnabled = true;
  private bgmVolume = 0.55;
  private lastWhooshTime = 0;

  private bgmPlaying = false;
  private bgmNextNoteTime = 0;
  private bgmStep = 0;
  private bgmTempo = 96;
  private bgmPitch = 1;
  private bgmTargetTempo = 96;
  private bgmTargetPitch = 1;
  private bgmTimerId: number | null = null;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(v: boolean): void {
    this.enabled = v;
    this.syncMasterGain();
  }

  public toggle(): boolean {
    this.enabled = !this.enabled;
    this.syncMasterGain();
    return this.enabled;
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.syncMasterGain();
  }

  public getVolume(): number {
    return this.volume;
  }

  public setBgmEnabled(v: boolean): void {
    this.bgmEnabled = v;
    this.syncBgmGain();
  }

  public isBgmEnabled(): boolean {
    return this.bgmEnabled;
  }

  public setBgmVolume(v: number): void {
    this.bgmVolume = Math.max(0, Math.min(1, v));
    this.syncBgmGain();
  }

  public getBgmVolume(): number {
    return this.bgmVolume;
  }

  private syncMasterGain(): void {
    if (this.masterGain && this.ctx) {
      const target = this.enabled ? this.volume : 0;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
    }
  }

  private syncBgmGain(): void {
    if (this.bgmGain && this.ctx) {
      const target = this.bgmEnabled ? this.bgmVolume * 0.32 : 0;
      this.bgmGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
    }
  }

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.enabled ? this.volume : 0;
        this.masterGain.connect(this.ctx.destination);

        this.bgmGain = this.ctx.createGain();
        this.bgmGain.gain.value = this.bgmEnabled ? this.bgmVolume * 0.32 : 0;
        this.bgmGain.connect(this.ctx.destination);
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private getOutput(): { ctx: AudioContext; out: AudioNode } | null {
    if (!this.enabled || this.volume <= 0.001) return null;
    if (!this.ctx) {
      this.unlock();
    }
    if (!this.ctx || !this.masterGain) return null;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return { ctx: this.ctx, out: this.masterGain };
  }

  /**
   * 自适应 BGM：狂热喷泉 / 石榴连斩时加速升调。
   * intensity 0=常态，1=狂热，1.4≈石榴高潮。
   */
  public setBgmIntensity(intensity: number): void {
    const t = Math.max(0, Math.min(1.5, intensity));
    this.bgmTargetTempo = 96 + t * 52;
    this.bgmTargetPitch = 1 + t * 0.28;
  }

  public startBgm(): void {
    this.unlock();
    if (!this.ctx || !this.bgmGain) return;
    if (this.bgmPlaying) return;
    this.bgmPlaying = true;
    this.bgmStep = 0;
    this.bgmNextNoteTime = this.ctx.currentTime + 0.05;
    this.scheduleBgm();
  }

  public stopBgm(): void {
    this.bgmPlaying = false;
    if (this.bgmTimerId !== null) {
      window.clearTimeout(this.bgmTimerId);
      this.bgmTimerId = null;
    }
  }

  private scheduleBgm(): void {
    if (!this.bgmPlaying || !this.ctx || !this.bgmGain) return;

    // 平滑追赶目标节奏/音高
    this.bgmTempo += (this.bgmTargetTempo - this.bgmTempo) * 0.08;
    this.bgmPitch += (this.bgmTargetPitch - this.bgmPitch) * 0.08;

    const lookAhead = 0.18;
    const now = this.ctx.currentTime;
    while (this.bgmNextNoteTime < now + lookAhead) {
      this.playBgmStep(this.bgmNextNoteTime, this.bgmStep);
      const secondsPerBeat = 60 / this.bgmTempo;
      this.bgmNextNoteTime += secondsPerBeat / 2; // 八分音符
      this.bgmStep++;
    }

    this.bgmTimerId = window.setTimeout(() => this.scheduleBgm(), 40);
  }

  private playBgmStep(time: number, step: number): void {
    if (!this.ctx || !this.bgmGain) return;
    const ctx = this.ctx;
    const out = this.bgmGain;

    // 轻快五声音阶道场鼓点：底鼓 + 高音点缀
    const isDownbeat = step % 4 === 0;
    const isOff = step % 2 === 1;
    const pentatonic = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
    const pitch = this.bgmPitch;

    if (isDownbeat) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(78 * pitch, time);
      osc.frequency.exponentialRampToValueAtTime(42 * pitch, time + 0.12);
      gain.gain.setValueAtTime(0.22, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
      osc.connect(gain);
      gain.connect(out);
      osc.start(time);
      osc.stop(time + 0.2);
    }

    if (isOff || step % 8 === 2) {
      const note = pentatonic[step % pentatonic.length] * pitch;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(note, time);
      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(0.07, time + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
      osc.connect(gain);
      gain.connect(out);
      osc.start(time);
      osc.stop(time + 0.18);
    }

    // 偶发木鱼感高音
    if (step % 16 === 6) {
      const click = ctx.createOscillator();
      const cGain = ctx.createGain();
      click.type = 'sine';
      click.frequency.setValueAtTime(880 * pitch, time);
      cGain.gain.setValueAtTime(0.05, time);
      cGain.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
      click.connect(cGain);
      cGain.connect(out);
      click.start(time);
      click.stop(time + 0.09);
    }
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public playWhoosh(intensity = 1): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    if (now - this.lastWhooshTime < 0.13) return;
    this.lastWhooshTime = now;

    const dur = 0.14;
    const src = ctx.createBufferSource();
    src.buffer = this.createNoiseBuffer(ctx, dur);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.8;
    const startFreq = 500 + Math.min(intensity, 2) * 350;
    filter.frequency.setValueAtTime(startFreq, now);
    filter.frequency.exponentialRampToValueAtTime(1800 + Math.min(intensity, 2) * 500, now + dur * 0.45);
    filter.frequency.exponentialRampToValueAtTime(400, now + dur);

    const gain = ctx.createGain();
    const peak = Math.min(0.16, 0.07 * intensity);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(now);
    src.stop(now + dur);
  }

  public playSlice(comboHint = 0): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = 520 + Math.min(comboHint, 8) * 65 + Math.random() * 50;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.9, now + 0.06);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.7, now + 0.13);

    oscGain.gain.setValueAtTime(0.16, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(oscGain);
    oscGain.connect(out);
    osc.start(now);
    osc.stop(now + 0.15);

    const noise = ctx.createBufferSource();
    noise.buffer = this.createNoiseBuffer(ctx, 0.09);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(1400, now);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.12, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    noise.connect(hp);
    hp.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.09);
  }

  public playPomegranateHit(hitCount: number): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200, now);

    const freq = 340 * Math.pow(1.09, Math.min(hitCount, 16));
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.35, now + 0.07);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playPomegranateBurst(): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    // 强劲爆汁低音 + 荣耀和弦
    const notes = [261.63, 392.0, 523.25, 659.25, 1046.5];
    notes.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, now);
      gain.gain.setValueAtTime(idx === 0 ? 0.28 : 0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.58);
    });
  }

  public playCombo(comboCount: number): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];
    const startIdx = Math.min(Math.max(0, comboCount - 3), pentatonic.length - 3);
    const notes = [pentatonic[startIdx], pentatonic[startIdx + 1], pentatonic[startIdx + 2]];

    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.14, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  public playCrossSlash(): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const freqs = [440, 659.25, 880, 1318.5];
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2800, now);

      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.15, now + 0.18);

      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.38);
    });
  }

  public playFrost(): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const freqs = [1567.98, 1318.51, 1046.5, 2093.0];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.06;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.42);
    });
  }

  public playFrenzy(): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const freqs = [392.0, 523.25, 659.25, 783.99, 1046.5];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  public playParry(): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const freqs = [310, 465, 780];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.92, now + 0.35);
      gain.gain.setValueAtTime(i === 0 ? 0.22 : 0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.4);
    });
  }

  public playExplosion(): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const dur = 0.65;
    const noise = ctx.createBufferSource();
    noise.buffer = this.createNoiseBuffer(ctx, dur);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, now);
    lp.frequency.exponentialRampToValueAtTime(90, now + dur);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.45, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noise.connect(lp);
    lp.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + dur);

    const sub = ctx.createOscillator();
    const sGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(140, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.45);
    sGain.gain.setValueAtTime(0.4, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    sub.connect(sGain);
    sGain.connect(out);
    sub.start(now);
    sub.stop(now + 0.52);
  }

  public playMiss(): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.22);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  public playStart(): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const freqs = [261.63, 392.0, 523.25];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + i * 0.03);
      gain.gain.setValueAtTime(0.15, now + i * 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now + i * 0.03);
      osc.stop(now + 0.58);
    });
  }

  public playAchievement(): void {
    const audio = this.getOutput();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.07;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }
}
