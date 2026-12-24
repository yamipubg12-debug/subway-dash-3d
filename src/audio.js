// Procedural Web Audio API sound & upbeat chiptune/street-funk synth engine (zero external files)
const BASS_NOTES = [
  82.41, 0, 82.41, 98.0, 110.0, 0, 98.0, 0,
  73.42, 0, 73.42, 82.41, 98.0, 0, 110.0, 123.47,
  82.41, 0, 82.41, 98.0, 110.0, 0, 123.47, 0,
  146.83, 0, 123.47, 0, 110.0, 98.0, 82.41, 0,
];
const LEAD_NOTES = [
  329.63, 0, 392.0, 0, 440.0, 0, 392.0, 329.63,
  293.66, 0, 329.63, 0, 392.0, 0, 0, 0,
  329.63, 0, 392.0, 440.0, 493.88, 0, 440.0, 392.0,
  587.33, 0, 493.88, 0, 440.0, 0, 392.0, 0,
];

function attachDisconnect(primaryOsc, nodes) {
  primaryOsc.onended = () => {
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    }
  };
}

export class SoundEngine {
  constructor(muted = false) {
    this.muted = Boolean(muted);
    this.ctx = null;
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.musicPlaying = false;
    this.stepIndex = 0;
    this.nextStepTime = 0;
    this.schedulerId = null;
    this.tempo = 132;
    this.coinStreak = 0;
    this.lastCoinTime = 0;
    this._suspendedByVisibility = false;
  }

  unlock() {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.75;
      this.masterGain.connect(this.ctx.destination);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.24;
      this.musicGain.connect(this.masterGain);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.65;
      this.sfxGain.connect(this.masterGain);
    }
    if (this.ctx && this.ctx.state === 'suspended' && !this._suspendedByVisibility) {
      this.ctx.resume().catch(() => {});
    }
  }

  suspend() {
    this._suspendedByVisibility = true;
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  resume() {
    this._suspendedByVisibility = false;
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
      if (this.musicPlaying) {
        this.nextStepTime = this.ctx.currentTime + 0.06;
      }
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (!this.muted) {
      this.unlock();
    }
    if (this.masterGain && this.ctx && this.ctx.state !== 'closed') {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.75, now, 0.03);
      if (!this.muted && this.musicPlaying) {
        this.nextStepTime = now + 0.06;
      }
    }
  }

  setTempoFromSpeed(speed) {
    this.tempo = Math.min(164, 128 + Math.max(0, speed - 24) * 0.9);
  }

  startMusic() {
    this._suspendedByVisibility = false;
    this.unlock();
    if (!this.ctx || this.ctx.state === 'closed' || this.musicPlaying) return;
    this.musicPlaying = true;
    this.stepIndex = 0;
    this.nextStepTime = this.ctx.currentTime + 0.06;
    this.schedulerId = window.setInterval(() => this._scheduleMusic(), 40);
  }

  stopMusic() {
    this.musicPlaying = false;
    if (this.schedulerId !== null) {
      clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
  }

  dispose() {
    this.stopMusic();
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
  }

  _canPlaySfx() {
    if (this.muted || this._suspendedByVisibility) return false;
    this.unlock();
    return Boolean(this.ctx && this.ctx.state !== 'closed');
  }

  _scheduleMusic() {
    if (!this.musicPlaying || !this.ctx || this.ctx.state !== 'running' || this.muted) {
      if (this.ctx && this.ctx.state !== 'closed') {
        this.nextStepTime = this.ctx.currentTime + 0.08;
      }
      return;
    }

    const now = this.ctx.currentTime;
    // Prevent burst of stacked notes if timer was throttled in a background tab
    if (this.nextStepTime < now - 0.1) {
      this.nextStepTime = now + 0.05;
    }

    const secPer16th = 60 / this.tempo / 4;
    let scheduled = 0;
    while (this.nextStepTime < now + 0.14 && scheduled < 4) {
      this._playMusicStep(this.stepIndex, this.nextStepTime, secPer16th);
      this.stepIndex = (this.stepIndex + 1) % 32;
      this.nextStepTime += secPer16th;
      scheduled += 1;
    }
  }

  _playMusicStep(step, time, dur) {
    // Kick on 0, 4, 8, 12...
    if (step % 4 === 0) {
      this._kick(time);
    }
    // Snare on 4, 12, 20, 28
    if (step % 8 === 4) {
      this._snare(time);
    }
    // Crisp hi-hat on odd 16ths
    if (step % 2 === 1) {
      this._hihat(time);
    }

    const bass = BASS_NOTES[step];
    if (bass > 0) {
      this._tone(bass, 'sawtooth', time, dur * 1.4, 0.22, this.musicGain, 520);
    }
    const lead = LEAD_NOTES[step];
    if (lead > 0) {
      this._tone(lead, 'triangle', time, dur * 1.2, 0.14, this.musicGain, 2200);
    }
  }

  _kick(time) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, time);
    osc.frequency.exponentialRampToValueAtTime(38, time + 0.11);
    g.gain.setValueAtTime(0.45, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
    osc.connect(g);
    g.connect(this.musicGain);
    attachDisconnect(osc, [osc, g]);
    osc.start(time);
    osc.stop(time + 0.13);
  }

  _snare(time) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, time);
    osc.frequency.exponentialRampToValueAtTime(105, time + 0.07);
    g.gain.setValueAtTime(0.22, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
    osc.connect(g);
    g.connect(this.musicGain);
    attachDisconnect(osc, [osc, g]);
    osc.start(time);
    osc.stop(time + 0.09);
  }

  _hihat(time) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(6200, time);
    g.gain.setValueAtTime(0.035, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.025);
    osc.connect(g);
    g.connect(this.musicGain);
    attachDisconnect(osc, [osc, g]);
    osc.start(time);
    osc.stop(time + 0.03);
  }

  _tone(freq, type, start, duration, volume, dest, cutoff = 4000) {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, start);
    g.gain.setValueAtTime(volume, start);
    g.gain.exponentialRampToValueAtTime(0.001, start + duration);
    osc.connect(filter);
    filter.connect(g);
    g.connect(dest);
    attachDisconnect(osc, [osc, filter, g]);
    osc.start(start);
    osc.stop(start + duration + 0.01);
  }

  // --- Sound Effects ---
  playCoin() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    if (now - this.lastCoinTime < 0.42) {
      this.coinStreak = Math.min(10, this.coinStreak + 1);
    } else {
      this.coinStreak = 0;
    }
    this.lastCoinTime = now;
    const baseFreq = 880 * Math.pow(1.045, this.coinStreak);
    this._tone(baseFreq, 'sine', now, 0.09, 0.25, this.sfxGain);
    this._tone(baseFreq * 1.5, 'triangle', now + 0.035, 0.11, 0.18, this.sfxGain);
  }

  playJump(isSuper = false) {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = isSuper ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isSuper ? 260 : 190, now);
    osc.frequency.exponentialRampToValueAtTime(isSuper ? 780 : 510, now + 0.16);
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g);
    g.connect(this.sfxGain);
    attachDisconnect(osc, [osc, g]);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  playRoll() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(85, now + 0.12);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(g);
    g.connect(this.sfxGain);
    attachDisconnect(osc, [osc, g]);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  playLaneSwitch() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    this._tone(340, 'sine', now, 0.055, 0.12, this.sfxGain);
  }

  playWhistle() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    const g = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(2550, now);
    lfo.frequency.setValueAtTime(34, now);
    lfoGain.gain.setValueAtTime(170, now);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    osc.connect(g);
    g.connect(this.sfxGain);
    attachDisconnect(osc, [osc, lfo, lfoGain, g]);
    osc.start(now);
    lfo.start(now);
    osc.stop(now + 0.37);
    lfo.stop(now + 0.37);
  }

  playStumble() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    this._tone(110, 'sawtooth', now, 0.14, 0.35, this.sfxGain, 400);
    this.playWhistle();
  }

  playCrash() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.35);
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    osc.connect(g);
    g.connect(this.sfxGain);
    attachDisconnect(osc, [osc, g]);
    osc.start(now);
    osc.stop(now + 0.4);
    this.playWhistle();
  }

  playPowerup() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      this._tone(n, 'triangle', now + i * 0.055, 0.14, 0.25, this.sfxGain);
    });
  }

  playHoverboardActivate() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.22);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(g);
    g.connect(this.sfxGain);
    attachDisconnect(osc, [osc, g]);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  playHoverboardBreak() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(540, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.28);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc.connect(g);
    g.connect(this.sfxGain);
    attachDisconnect(osc, [osc, g]);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  playBuy() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    this._tone(659.25, 'sine', now, 0.09, 0.24, this.sfxGain);
    this._tone(987.77, 'sine', now + 0.07, 0.14, 0.24, this.sfxGain);
  }

  playClick() {
    if (!this._canPlaySfx()) return;
    this._tone(520, 'triangle', this.ctx.currentTime, 0.045, 0.14, this.sfxGain);
  }

  playCountdown(n) {
    if (!this._canPlaySfx()) return;
    const freq = n === 0 ? 987.77 : 493.88;
    this._tone(freq, 'triangle', this.ctx.currentTime, n === 0 ? 0.22 : 0.11, 0.26, this.sfxGain);
  }
}
