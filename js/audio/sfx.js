export const VOLUME_LEVELS = {
    high: 1.0,
    med: 0.5,
    low: 0.2,
    mute: 0.0
};

/**
 * Retro 8-bit Web Audio API sound effects synthesizer (100% offline, zero asset files)
 */
export class SoundFX {
    constructor() {
        this.volumeLevel = 'med'; // 'high', 'med', 'low', 'mute'
        this.enabled = true;
        this.ctx = null;
        this.masterGain = null;
        this._noiseBuffer = null;
    }

    _ensureContext() {
        if (!this.enabled || this.volumeLevel === 'mute') return null;
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return null;
            this.ctx = new AudioCtx();
            this.masterGain = this.ctx.createGain();
            this.masterGain.gain.value = VOLUME_LEVELS[this.volumeLevel];
            this.masterGain.connect(this.ctx.destination);
        }
        if (this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }
        if (!this._noiseBuffer) {
            const sampleRate = this.ctx.sampleRate;
            const length = sampleRate * 1.5;
            this._noiseBuffer = this.ctx.createBuffer(1, length, sampleRate);
            const data = this._noiseBuffer.getChannelData(0);
            // Slightly stepped noise for retro 8-bit crunch
            let val = 0;
            for (let i = 0; i < length; i++) {
                if (i % 3 === 0) val = Math.random() * 2 - 1;
                data[i] = val;
            }
        }
        return this.ctx;
    }

    setVolumeLevel(level) {
        if (VOLUME_LEVELS[level] === undefined) return;
        this.volumeLevel = level;
        this.enabled = level !== 'mute';
        if (this.masterGain && this.ctx) {
            this.masterGain.gain.setValueAtTime(VOLUME_LEVELS[level], this.ctx.currentTime);
        }
    }

    setEnabled(enabled) {
        this.setVolumeLevel(enabled ? (this.volumeLevel === 'mute' ? 'med' : this.volumeLevel) : 'mute');
    }

    _out() {
        return this.masterGain || this.ctx.destination;
    }

    /**
     * Moving: crunchy 8-bit gravel footsteps
     */
    playMove() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        const steps = [0, 0.11, 0.22, 0.34];
        steps.forEach((offset, idx) => {
            const t = now + offset;
            const src = ctx.createBufferSource();
            src.buffer = this._noiseBuffer;

            const filter = ctx.createBiquadFilter();
            filter.type = 'bandpass';
            filter.frequency.setValueAtTime(idx % 2 === 0 ? 1100 : 1450, t);
            filter.Q.setValueAtTime(1.4, t);

            const gain = ctx.createGain();
            gain.gain.setValueAtTime(0.001, t);
            gain.gain.linearRampToValueAtTime(0.18, t + 0.012);
            gain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);

            src.connect(filter);
            filter.connect(gain);
            gain.connect(this._out());

            src.start(t, Math.random() * 0.5, 0.08);
        });
    }

    /**
     * Shooting: bow twang + arrow swish
     */
    playShoot() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        // Subtle bowstring pluck
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(260, now);
        osc.frequency.exponentialRampToValueAtTime(95, now + 0.11);

        const pluckGain = ctx.createGain();
        pluckGain.gain.setValueAtTime(0.18, now);
        pluckGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

        osc.connect(pluckGain);
        pluckGain.connect(this._out());
        osc.start(now);
        osc.stop(now + 0.13);

        // Air swish
        const noise = ctx.createBufferSource();
        noise.buffer = this._noiseBuffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(2800, now + 0.02);
        filter.frequency.exponentialRampToValueAtTime(420, now + 0.42);
        filter.Q.setValueAtTime(2.0, now + 0.02);

        const swishGain = ctx.createGain();
        swishGain.gain.setValueAtTime(0.001, now + 0.02);
        swishGain.gain.linearRampToValueAtTime(0.24, now + 0.1);
        swishGain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);

        noise.connect(filter);
        filter.connect(swishGain);
        swishGain.connect(this._out());
        noise.start(now + 0.02, 0, 0.45);
    }

    /**
     * Super bats: frantic fluttering chirps + wing flaps
     */
    playBats() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        for (let i = 0; i < 6; i++) {
            const t = now + i * 0.095;

            // High-pitched bat squeak
            const osc = ctx.createOscillator();
            osc.type = 'square';
            const base = i % 2 === 0 ? 1500 : 1900;
            osc.frequency.setValueAtTime(base, t);
            osc.frequency.exponentialRampToValueAtTime(base * 0.55, t + 0.06);

            const gain = ctx.createGain();
            gain.gain.setValueAtTime(0.001, t);
            gain.gain.linearRampToValueAtTime(0.08, t + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.001, t + 0.065);

            osc.connect(gain);
            gain.connect(this._out());
            osc.start(t);
            osc.stop(t + 0.07);

            // Wing flap whoosh
            const flap = ctx.createBufferSource();
            flap.buffer = this._noiseBuffer;
            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(650, t);
            const fGain = ctx.createGain();
            fGain.gain.setValueAtTime(0.001, t);
            fGain.gain.linearRampToValueAtTime(0.12, t + 0.02);
            fGain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);

            flap.connect(filter);
            filter.connect(fGain);
            fGain.connect(this._out());
            flap.start(t, Math.random() * 0.4, 0.09);
        }
    }

    /**
     * Bottomless pit: classic Looney Tunes descending whistle + thud
     */
    playPit() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1450, now);
        osc.frequency.exponentialRampToValueAtTime(120, now + 1.05);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.linearRampToValueAtTime(0.16, now + 0.8);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 1.08);

        osc.connect(gain);
        gain.connect(this._out());
        osc.start(now);
        osc.stop(now + 1.1);

        // Distant bottom thud
        const thudT = now + 1.12;
        const thud = ctx.createOscillator();
        thud.type = 'square';
        thud.frequency.setValueAtTime(110, thudT);
        thud.frequency.exponentialRampToValueAtTime(35, thudT + 0.16);

        const tGain = ctx.createGain();
        tGain.gain.setValueAtTime(0.22, thudT);
        tGain.gain.exponentialRampToValueAtTime(0.001, thudT + 0.18);

        thud.connect(tGain);
        tGain.connect(this._out());
        thud.start(thudT);
        thud.stop(thudT + 0.2);
    }

    /**
     * Helper: low growly 8-bit Wumpus roar ("RAWR")
     */
    _playRoarTone(startTime, startFreq, endFreq, duration, vibratoRate = 28) {
        const ctx = this._ensureContext();
        if (!ctx) return;

        // Growly sawtooth body
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(startFreq, startTime);
        osc.frequency.exponentialRampToValueAtTime(endFreq, startTime + duration);

        // Vibrato LFO for monstrous rasp
        const lfo = ctx.createOscillator();
        lfo.type = 'square';
        lfo.frequency.setValueAtTime(vibratoRate, startTime);
        const lfoGain = ctx.createGain();
        lfoGain.gain.setValueAtTime(18, startTime);
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(750, startTime);
        filter.frequency.exponentialRampToValueAtTime(220, startTime + duration);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, startTime);
        gain.gain.linearRampToValueAtTime(0.24, startTime + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this._out());

        // Noise layer for teeth/breath grit
        const noise = ctx.createBufferSource();
        noise.buffer = this._noiseBuffer;
        const nFilter = ctx.createBiquadFilter();
        nFilter.type = 'bandpass';
        nFilter.frequency.setValueAtTime(420, startTime);
        nFilter.Q.setValueAtTime(1.5, startTime);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, startTime);
        nGain.gain.linearRampToValueAtTime(0.16, startTime + 0.04);
        nGain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

        noise.connect(nFilter);
        nFilter.connect(nGain);
        nGain.connect(this._out());

        osc.start(startTime);
        lfo.start(startTime);
        noise.start(startTime, 0, duration + 0.02);

        osc.stop(startTime + duration + 0.02);
        lfo.stop(startTime + duration + 0.02);
    }

    /**
     * Wumpus eating you: low RAWR followed by panicked 8-bit AIEEE!
     */
    playWumpusEat() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        // 1. "RAWR!"
        this._playRoarTone(now, 185, 72, 0.48, 30);

        // 2. "AIEEE!"
        const screamT = now + 0.42;
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.setValueAtTime(620, screamT);
        osc.frequency.linearRampToValueAtTime(1120, screamT + 0.14);
        osc.frequency.exponentialRampToValueAtTime(340, screamT + 0.58);

        const sGain = ctx.createGain();
        sGain.gain.setValueAtTime(0.001, screamT);
        sGain.gain.linearRampToValueAtTime(0.13, screamT + 0.03);
        sGain.gain.exponentialRampToValueAtTime(0.001, screamT + 0.6);

        osc.connect(sGain);
        sGain.connect(this._out());
        osc.start(screamT);
        osc.stop(screamT + 0.62);
    }

    /**
     * Wumpus killed: monstrous dying roar (same rawr tone, longer & pitching down to silence)
     */
    playWumpusKilled() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        // Initial sharp growl hit -> long fading downward death groan
        this._playRoarTone(now, 195, 42, 1.05, 22);
        this._playRoarTone(now + 0.28, 128, 32, 0.95, 14);
    }
}
