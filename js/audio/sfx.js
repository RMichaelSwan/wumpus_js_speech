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
        this._voiceBuffers = new Map();
        this._voiceLoading = false;
        this._voiceClipMap = {
            draft: 'assets/audio/draft.wav',
            bats: 'assets/audio/bats.wav',
            wumpus: 'assets/audio/wumpus.wav',
            woohoo: 'assets/audio/woohoo.wav',
            shouldHaveKnown: 'assets/audio/should_have_known.wav'
        };
    }

    async _preloadVoiceClips() {
        if (this._voiceLoading || !this.ctx) return;
        this._voiceLoading = true;
        for (const [key, url] of Object.entries(this._voiceClipMap)) {
            if (this._voiceBuffers.has(key)) continue;
            try {
                const resp = await fetch(url);
                if (!resp.ok) continue;
                const arr = await resp.arrayBuffer();
                const decoded = await this.ctx.decodeAudioData(arr);
                this._voiceBuffers.set(key, decoded);
            } catch (err) {
                console.warn(`Could not preload voice clip ${url}:`, err);
            }
        }
        this._voiceLoading = false;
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
            this._preloadVoiceClips();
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
     * Bottomless pit: slow Doppler fading "ahhhhhhhh" scream + descending whistle + distant thud
     */
    playPit() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;
        const fallDur = 4.2;

        // 1. Doppler fading "AHHHHHHHHH..." vocal scream (sawtooth + vibrato through dual vowel formants)
        const voiceOsc = ctx.createOscillator();
        voiceOsc.type = 'sawtooth';
        voiceOsc.frequency.setValueAtTime(510, now);
        voiceOsc.frequency.exponentialRampToValueAtTime(135, now + fallDur);

        const vibOsc = ctx.createOscillator();
        const vibGain = ctx.createGain();
        vibOsc.frequency.setValueAtTime(6.8, now);
        vibGain.gain.setValueAtTime(14, now);
        vibGain.gain.exponentialRampToValueAtTime(3, now + fallDur);
        vibOsc.connect(vibGain);
        vibGain.connect(voiceOsc.frequency);

        // Open "AAAHHH" vowel formants sweeping lower with Doppler distance
        const f1 = ctx.createBiquadFilter();
        f1.type = 'bandpass';
        f1.frequency.setValueAtTime(780, now);
        f1.frequency.exponentialRampToValueAtTime(360, now + fallDur);
        f1.Q.setValueAtTime(4.2, now);

        const f2 = ctx.createBiquadFilter();
        f2.type = 'bandpass';
        f2.frequency.setValueAtTime(1280, now);
        f2.frequency.exponentialRampToValueAtTime(620, now + fallDur);
        f2.Q.setValueAtTime(5.0, now);

        // Distance lowpass muffling as hunter falls deeper into the chasm
        const distLp = ctx.createBiquadFilter();
        distLp.type = 'lowpass';
        distLp.frequency.setValueAtTime(2400, now);
        distLp.frequency.exponentialRampToValueAtTime(420, now + fallDur);

        const voiceGain = ctx.createGain();
        voiceGain.gain.setValueAtTime(0.001, now);
        voiceGain.gain.linearRampToValueAtTime(0.28, now + 0.12);
        voiceGain.gain.exponentialRampToValueAtTime(0.09, now + 1.8);
        voiceGain.gain.exponentialRampToValueAtTime(0.001, now + fallDur);

        voiceOsc.connect(f1);
        voiceOsc.connect(f2);
        f1.connect(distLp);
        f2.connect(distLp);
        distLp.connect(voiceGain);
        voiceGain.connect(this._out());

        voiceOsc.start(now);
        vibOsc.start(now);
        voiceOsc.stop(now + fallDur + 0.05);
        vibOsc.stop(now + fallDur + 0.05);

        // 2. Classic subtle Looney Tunes descending whistle layered softly behind the scream
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1300, now);
        osc.frequency.exponentialRampToValueAtTime(140, now + 3.8);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.09, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 3.85);

        osc.connect(gain);
        gain.connect(this._out());
        osc.start(now);
        osc.stop(now + 3.9);

        // 3. Tiny distant bottom thud at the very end
        const thudT = now + fallDur + 0.05;
        const thud = ctx.createOscillator();
        thud.type = 'square';
        thud.frequency.setValueAtTime(95, thudT);
        thud.frequency.exponentialRampToValueAtTime(32, thudT + 0.18);

        const tGain = ctx.createGain();
        tGain.gain.setValueAtTime(0.14, thudT);
        tGain.gain.exponentialRampToValueAtTime(0.001, thudT + 0.2);

        thud.connect(tGain);
        tGain.connect(this._out());
        thud.start(thudT);
        thud.stop(thudT + 0.22);
    }

    _makeDistortionCurve(amount = 45) {
        const samples = 256;
        const curve = new Float32Array(samples);
        for (let i = 0; i < samples; i++) {
            const x = (i * 2) / samples - 1;
            curve[i] = ((Math.PI + amount) * x) / (Math.PI + amount * Math.abs(x));
        }
        return curve;
    }

    /**
     * Helper: vicious, distorted 8-bit Wumpus roar ("RAWR")
     */
    _playRoarTone(startTime, startFreq, endFreq, duration, vibratoRate = 32) {
        const ctx = this._ensureContext();
        if (!ctx) return;

        // Distortion bus for ferocious guttural snarl
        const shaper = ctx.createWaveShaper();
        shaper.curve = this._makeDistortionCurve(55);
        shaper.oversample = '2x';

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1150, startTime);
        filter.frequency.exponentialRampToValueAtTime(240, startTime + duration);
        filter.Q.setValueAtTime(3.2, startTime);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, startTime);
        gain.gain.linearRampToValueAtTime(0.28, startTime + 0.045);
        gain.gain.setValueAtTime(0.26, startTime + duration * 0.45);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

        shaper.connect(filter);
        filter.connect(gain);
        gain.connect(this._out());

        // Vibrato LFO for monstrous rasp
        const lfo = ctx.createOscillator();
        lfo.type = 'square';
        lfo.frequency.setValueAtTime(vibratoRate, startTime);
        const lfoGain = ctx.createGain();
        lfoGain.gain.setValueAtTime(24, startTime);
        lfo.connect(lfoGain);

        // Layer 3 detuned sawtooth oscillators for massive beast chord
        const ratios = [1.0, 0.96, 1.49];
        const oscs = ratios.map((ratio, idx) => {
            const osc = ctx.createOscillator();
            osc.type = idx === 2 ? 'square' : 'sawtooth';
            osc.frequency.setValueAtTime(startFreq * ratio, startTime);
            osc.frequency.exponentialRampToValueAtTime(Math.max(24, endFreq * ratio), startTime + duration);
            lfoGain.connect(osc.frequency);
            osc.connect(shaper);
            osc.start(startTime);
            osc.stop(startTime + duration + 0.03);
            return osc;
        });

        // Harsh breath/teeth snarl noise layer
        const noise = ctx.createBufferSource();
        noise.buffer = this._noiseBuffer;
        const nFilter = ctx.createBiquadFilter();
        nFilter.type = 'bandpass';
        nFilter.frequency.setValueAtTime(680, startTime);
        nFilter.frequency.exponentialRampToValueAtTime(240, startTime + duration);
        nFilter.Q.setValueAtTime(1.2, startTime);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, startTime);
        nGain.gain.linearRampToValueAtTime(0.22, startTime + 0.04);
        nGain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

        noise.connect(nFilter);
        nFilter.connect(nGain);
        nGain.connect(this._out());

        lfo.start(startTime);
        noise.start(startTime, 0, duration + 0.03);
        lfo.stop(startTime + duration + 0.03);
        return oscs;
    }

    /**
     * Wumpus eating you: long vicious RAWR followed by panicked 8-bit AIEEE!
     */
    playWumpusEat() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        // 1. Long ferocious double-layered "RAWR!"
        this._playRoarTone(now, 210, 62, 0.92, 34);
        this._playRoarTone(now + 0.14, 155, 48, 0.85, 24);

        // 2. Terrified, panicked "AIEEEEEE!" scream
        const screamT = now + 0.8;
        const screamDur = 1.15;

        const screamFilter = ctx.createBiquadFilter();
        screamFilter.type = 'bandpass';
        screamFilter.frequency.setValueAtTime(1650, screamT);
        screamFilter.frequency.exponentialRampToValueAtTime(900, screamT + screamDur);
        screamFilter.Q.setValueAtTime(1.1, screamT);

        const sGain = ctx.createGain();
        sGain.gain.setValueAtTime(0.001, screamT);
        sGain.gain.linearRampToValueAtTime(0.28, screamT + 0.035);
        sGain.gain.setValueAtTime(0.26, screamT + 0.55);
        sGain.gain.exponentialRampToValueAtTime(0.001, screamT + screamDur);

        screamFilter.connect(sGain);
        sGain.connect(this._out());

        // Fast panicked vocal vibrato
        const sLfo = ctx.createOscillator();
        sLfo.type = 'sine';
        sLfo.frequency.setValueAtTime(17, screamT);
        const sLfoGain = ctx.createGain();
        sLfoGain.gain.setValueAtTime(55, screamT);
        sLfo.connect(sLfoGain);

        // Layered piercing square + gritty sawtooth
        [
            { type: 'square', mult: 1.0 },
            { type: 'sawtooth', mult: 1.015 }
        ].forEach(({ type, mult }) => {
            const osc = ctx.createOscillator();
            osc.type = type;
            osc.frequency.setValueAtTime(680 * mult, screamT);
            osc.frequency.exponentialRampToValueAtTime(1580 * mult, screamT + 0.14);
            osc.frequency.setValueAtTime(1480 * mult, screamT + 0.52);
            osc.frequency.exponentialRampToValueAtTime(260 * mult, screamT + screamDur);
            sLfoGain.connect(osc.frequency);
            osc.connect(screamFilter);
            osc.start(screamT);
            osc.stop(screamT + screamDur + 0.03);
        });

        // Subtle airy shriek noise layer
        const shriek = ctx.createBufferSource();
        shriek.buffer = this._noiseBuffer;
        const shGain = ctx.createGain();
        shGain.gain.setValueAtTime(0.001, screamT);
        shGain.gain.linearRampToValueAtTime(0.11, screamT + 0.04);
        shGain.gain.exponentialRampToValueAtTime(0.001, screamT + screamDur);
        shriek.connect(shGain);
        shGain.connect(screamFilter);
        shriek.start(screamT, 0, screamDur + 0.03);

        sLfo.start(screamT);
        sLfo.stop(screamT + screamDur + 0.03);
    }

    /**
     * Wumpus killed: savage extended dying roar pitching down into silence
     */
    playWumpusKilled() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        this._playRoarTone(now, 220, 48, 1.15, 28);
        this._playRoarTone(now + 0.32, 138, 28, 1.25, 16);
    }

    /**
     * Zelda-inspired 8-bit victory fanfare (ascending heroic arpeggio + resolved chord)
     */
    playVictoryFanfare() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        // Bright heroic 8-bit melody (G4 - B4 - D5 - G5 | F#5 - A5 - D6 -> triumphant G5 hold)
        const notes = [
            { f: 392.00, t: 0.00, d: 0.13, type: 'square', g: 0.14 },
            { f: 493.88, t: 0.13, d: 0.13, type: 'square', g: 0.14 },
            { f: 587.33, t: 0.26, d: 0.13, type: 'square', g: 0.15 },
            { f: 783.99, t: 0.39, d: 0.26, type: 'square', g: 0.16 },
            { f: 739.99, t: 0.67, d: 0.12, type: 'square', g: 0.15 },
            { f: 880.00, t: 0.79, d: 0.12, type: 'square', g: 0.16 },
            { f: 1174.66, t: 0.91, d: 0.72, type: 'square', g: 0.17 },
            // Warm triangle harmony under final triumph note
            { f: 587.33, t: 0.91, d: 0.72, type: 'triangle', g: 0.18 },
            { f: 392.00, t: 0.91, d: 0.72, type: 'triangle', g: 0.16 }
        ];

        for (const n of notes) {
            const osc = ctx.createOscillator();
            osc.type = n.type;
            osc.frequency.setValueAtTime(n.f, now + n.t);

            const gain = ctx.createGain();
            gain.gain.setValueAtTime(0.001, now + n.t);
            gain.gain.linearRampToValueAtTime(n.g, now + n.t + 0.015);
            gain.gain.setValueAtTime(n.g * 0.85, now + n.t + n.d * 0.65);
            gain.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);

            osc.connect(gain);
            gain.connect(this._out());
            osc.start(now + n.t);
            osc.stop(now + n.t + n.d + 0.02);
        }
    }

    /**
     * Play a pregenerated static offline voice warning clip ('draft' | 'bats' | 'wumpus').
     * Routed through the Web Audio master GainNode so it respects High/Med/Low/Mute volume.
     */
    async playWarningClip(key) {
        if (!this.enabled || this.volumeLevel === 'mute') return;
        const url = this._voiceClipMap[key];
        if (!url) return;

        const ctx = this._ensureContext();
        if (ctx) {
            if (!this._voiceBuffers.has(key)) {
                try {
                    const resp = await fetch(url);
                    if (resp.ok) {
                        const arr = await resp.arrayBuffer();
                        const decoded = await ctx.decodeAudioData(arr);
                        this._voiceBuffers.set(key, decoded);
                    }
                } catch (err) {
                    console.warn(`Voice clip decode failed for ${key}:`, err);
                }
            }

            const buffer = this._voiceBuffers.get(key);
            if (buffer) {
                const src = ctx.createBufferSource();
                src.buffer = buffer;
                const boost = ctx.createGain();
                boost.gain.value = 1.25;
                src.connect(boost);
                boost.connect(this._out());
                src.start(ctx.currentTime);
                return;
            }
        }

        // Simple HTMLAudioElement fallback
        try {
            const audio = new Audio(url);
            audio.volume = Math.min(1, VOLUME_LEVELS[this.volumeLevel]);
            audio.play().catch(() => {});
        } catch (err) {
            console.warn(`Fallback audio playback failed for ${key}:`, err);
        }
    }

    speakWarning(text) {
        const t = String(text || '').toLowerCase();
        if (t.includes('draft')) return this.playWarningClip('draft');
        if (t.includes('bat')) return this.playWarningClip('bats');
        if (t.includes('wumpus')) return this.playWarningClip('wumpus');
    }

    /**
     * Shot yourself: punchy arrow thud followed by a descending 8-bit character groan
     */
    playShotSelf() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        // 1. Arrow THUD!
        const thudOsc = ctx.createOscillator();
        thudOsc.type = 'square';
        thudOsc.frequency.setValueAtTime(190, now);
        thudOsc.frequency.exponentialRampToValueAtTime(42, now + 0.14);

        const thudGain = ctx.createGain();
        thudGain.gain.setValueAtTime(0.32, now);
        thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

        thudOsc.connect(thudGain);
        thudGain.connect(this._out());
        thudOsc.start(now);
        thudOsc.stop(now + 0.18);

        // Short wood/meat impact noise burst
        const impact = ctx.createBufferSource();
        impact.buffer = this._noiseBuffer;
        const iFilter = ctx.createBiquadFilter();
        iFilter.type = 'lowpass';
        iFilter.frequency.setValueAtTime(950, now);
        const iGain = ctx.createGain();
        iGain.gain.setValueAtTime(0.26, now);
        iGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        impact.connect(iFilter);
        iFilter.connect(iGain);
        iGain.connect(this._out());
        impact.start(now, 0, 0.12);

        // 2. Loud, dramatic character groan ("UUUGGHH...")
        const gT = now + 0.22;
        const groanDur = 0.92;
        const gFilter = ctx.createBiquadFilter();
        gFilter.type = 'lowpass';
        gFilter.frequency.setValueAtTime(840, gT);
        gFilter.frequency.exponentialRampToValueAtTime(240, gT + groanDur);
        gFilter.Q.setValueAtTime(2.6, gT);

        const gGain = ctx.createGain();
        gGain.gain.setValueAtTime(0.001, gT);
        gGain.gain.linearRampToValueAtTime(0.42, gT + 0.08);
        gGain.gain.setValueAtTime(0.36, gT + groanDur * 0.55);
        gGain.gain.exponentialRampToValueAtTime(0.001, gT + groanDur);

        gFilter.connect(gGain);
        gGain.connect(this._out());

        const gLfo = ctx.createOscillator();
        gLfo.type = 'sine';
        gLfo.frequency.setValueAtTime(6.0, gT);
        const gLfoGain = ctx.createGain();
        gLfoGain.gain.setValueAtTime(14, gT);
        gLfo.connect(gLfoGain);

        [
            { type: 'sawtooth', f0: 255, f1: 92 },
            { type: 'triangle', f0: 128, f1: 52 }
        ].forEach(({ type, f0, f1 }) => {
            const osc = ctx.createOscillator();
            osc.type = type;
            osc.frequency.setValueAtTime(f0, gT);
            osc.frequency.exponentialRampToValueAtTime(f1, gT + groanDur);
            gLfoGain.connect(osc.frequency);
            osc.connect(gFilter);
            osc.start(gT);
            osc.stop(gT + groanDur + 0.03);
        });

        // Subtle strained breath grit on top of the groan
        const gBreath = ctx.createBufferSource();
        gBreath.buffer = this._noiseBuffer;
        const gbFilter = ctx.createBiquadFilter();
        gbFilter.type = 'bandpass';
        gbFilter.frequency.setValueAtTime(620, gT);
        gbFilter.Q.setValueAtTime(1.8, gT);
        const gbGain = ctx.createGain();
        gbGain.gain.setValueAtTime(0.001, gT);
        gbGain.gain.linearRampToValueAtTime(0.16, gT + 0.09);
        gbGain.gain.exponentialRampToValueAtTime(0.001, gT + groanDur);
        gBreath.connect(gbFilter);
        gbFilter.connect(gbGain);
        gbGain.connect(this._out());
        gBreath.start(gT, 0, groanDur + 0.03);

        gLfo.start(gT);
        gLfo.stop(gT + groanDur + 0.03);
    }

    /**
     * Proximity warning: louder, longer swirling wind gust for a pit draft
     */
    playSenseDraft() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        const noise = ctx.createBufferSource();
        noise.buffer = this._noiseBuffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(240, now);
        filter.frequency.linearRampToValueAtTime(640, now + 0.45);
        filter.frequency.linearRampToValueAtTime(340, now + 0.95);
        filter.frequency.exponentialRampToValueAtTime(180, now + 1.48);
        filter.Q.setValueAtTime(2.8, now);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.32, now + 0.28);
        gain.gain.setValueAtTime(0.26, now + 0.85);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 1.5);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(this._out());
        noise.start(now, 0, 1.5);
    }

    /**
     * Proximity warning: quiet distant bats chirping
     */
    playSenseBats() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        const chirps = [
            { t: 0.00, f0: 2150, f1: 1450 },
            { t: 0.14, f0: 2450, f1: 1620 },
            { t: 0.32, f0: 2050, f1: 1380 }
        ];
        for (const c of chirps) {
            const osc = ctx.createOscillator();
            osc.type = 'square';
            osc.frequency.setValueAtTime(c.f0, now + c.t);
            osc.frequency.exponentialRampToValueAtTime(c.f1, now + c.t + 0.065);

            const gain = ctx.createGain();
            gain.gain.setValueAtTime(0.001, now + c.t);
            gain.gain.linearRampToValueAtTime(0.045, now + c.t + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.001, now + c.t + 0.075);

            osc.connect(gain);
            gain.connect(this._out());
            osc.start(now + c.t);
            osc.stop(now + c.t + 0.08);
        }
    }

    /**
     * Proximity warning: ominous sniff / faint low Wumpus rumble
     */
    playSenseWumpus() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        // Faint low breathing rumble
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(92, now);
        osc.frequency.exponentialRampToValueAtTime(62, now + 0.55);

        const lpf = ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.setValueAtTime(240, now);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.11, now + 0.08);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);

        osc.connect(lpf);
        lpf.connect(gain);
        gain.connect(this._out());
        osc.start(now);
        osc.stop(now + 0.6);

        // Quick double-sniff
        [0.02, 0.22].forEach((offset) => {
            const n = ctx.createBufferSource();
            n.buffer = this._noiseBuffer;
            const bpf = ctx.createBiquadFilter();
            bpf.type = 'bandpass';
            bpf.frequency.setValueAtTime(1200, now + offset);
            bpf.Q.setValueAtTime(2.0, now + offset);
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.001, now + offset);
            g.gain.linearRampToValueAtTime(0.08, now + offset + 0.025);
            g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.1);
            n.connect(bpf);
            bpf.connect(g);
            g.connect(this._out());
            n.start(now + offset, Math.random() * 0.4, 0.11);
        });
    }

    /**
     * Invalid move / view-only bump / crooked arrow error: punchy retro 8-bit "BONK!" thump
     */
    playBonk() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.setValueAtTime(165, now);
        osc.frequency.exponentialRampToValueAtTime(58, now + 0.13);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.22, now + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

        osc.connect(gain);
        gain.connect(this._out());
        osc.start(now);
        osc.stop(now + 0.16);
    }

    /**
     * Celebratory 8-bit fireworks pop + sparkling crackle when defeated Wumpus explodes
     */
    playFireworksBurst() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        [0, 0.14, 0.28].forEach((offset, idx) => {
            const t = now + offset;
            // Shell pop
            const pop = ctx.createOscillator();
            pop.type = 'triangle';
            pop.frequency.setValueAtTime(320 - idx * 35, t);
            pop.frequency.exponentialRampToValueAtTime(65, t + 0.11);
            const pGain = ctx.createGain();
            pGain.gain.setValueAtTime(0.2, t);
            pGain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
            pop.connect(pGain);
            pGain.connect(this._out());
            pop.start(t);
            pop.stop(t + 0.13);

            // High 8-bit sparkle crackle
            const spark = ctx.createBufferSource();
            spark.buffer = this._noiseBuffer;
            const hp = ctx.createBiquadFilter();
            hp.type = 'bandpass';
            hp.frequency.setValueAtTime(3200 + idx * 450, t + 0.02);
            hp.Q.setValueAtTime(1.8, t + 0.02);
            const sGain = ctx.createGain();
            sGain.gain.setValueAtTime(0.001, t + 0.02);
            sGain.gain.linearRampToValueAtTime(0.16, t + 0.05);
            sGain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
            spark.connect(hp);
            hp.connect(sGain);
            sGain.connect(this._out());
            spark.start(t + 0.02, Math.random() * 0.4, 0.35);
        });
    }

    /**
     * Classic 4-note descending 8-bit "wah-wah-wah-waaaah" for out-of-arrows or exhaustion loss
     */
    playSadGameOver() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        const notes = [
            { f0: 293.66, f1: 285.0, t: 0.00, d: 0.24 },
            { f0: 277.18, f1: 268.0, t: 0.26, d: 0.24 },
            { f0: 261.63, f1: 252.0, t: 0.52, d: 0.24 },
            { f0: 246.94, f1: 205.0, t: 0.78, d: 0.72 }
        ];
        for (const n of notes) {
            const osc = ctx.createOscillator();
            osc.type = 'square';
            osc.frequency.setValueAtTime(n.f0, now + n.t);
            osc.frequency.exponentialRampToValueAtTime(n.f1, now + n.t + n.d);

            const lpf = ctx.createBiquadFilter();
            lpf.type = 'lowpass';
            lpf.frequency.setValueAtTime(1100, now + n.t);

            const gain = ctx.createGain();
            gain.gain.setValueAtTime(0.001, now + n.t);
            gain.gain.linearRampToValueAtTime(0.14, now + n.t + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);

            osc.connect(lpf);
            lpf.connect(gain);
            gain.connect(this._out());
            osc.start(now + n.t);
            osc.stop(now + n.t + n.d + 0.02);
        }
    }
}
