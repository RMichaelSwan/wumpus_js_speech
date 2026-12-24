/**
 * STT Controller managing Web Speech API and Local Whisper-tiny ES Module Web Worker,
 * with microphone selection, silence-based auto-finish (VAD), and continuous auto-listen mode.
 */
export class STTController {
    constructor(options = {}) {
        this.onResult = options.onResult || (() => {});
        this.onStatus = options.onStatus || (() => {});
        this.onListeningChange = options.onListeningChange || (() => {});
        this.onError = options.onError || (() => {});
        this.onDevicesChanged = options.onDevicesChanged || (() => {});

        this.engine = 'web_speech'; // 'web_speech' or 'whisper_offline'
        this.isListening = false;
        this.isSupported = false;
        this._gotResult = false;
        this._onProgress = null;

        // Microphone selection
        this.selectedDeviceId = '';

        // Continuous auto-listen mode
        this.autoListen = false;
        this._autoListenActive = false; // true after user pressed Speak once while autoListen is ON
        this._restartTimer = null;

        // VAD / silence auto-finish settings (for Local Whisper)
        this.vadSilenceMs = 1800;      // stop after 1.8s of silence once speech was detected
        this.vadMaxInitialMs = 7000;   // stop after 7s if no speech starts at all
        this.vadThreshold = 0.015;     // RMS energy threshold for speech activity
        this._speechDetected = false;
        this._lastSpeechTime = 0;
        this._recordStartTime = 0;

        // Native Web Speech
        this.recognition = null;
        this._setupWebSpeech();

        // Local Whisper Worker
        this.worker = null;
        this.workerReady = false;
        this.workerLoading = false;
        this.audioContext = null;
        this.mediaStream = null;
        this.audioProcessor = null;
        this.audioChunks = [];
        this._recordingSampleRate = 16000;

        // Refresh device list if supported
        if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
            navigator.mediaDevices.addEventListener('devicechange', () => {
                this.listMicrophones();
            });
        }
    }

    async listMicrophones() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
            return [];
        }
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const mics = devices.filter(d => d.kind === 'audioinput');
            this.onDevicesChanged(mics);
            return mics;
        } catch (err) {
            return [];
        }
    }

    setMicrophone(deviceId) {
        this.selectedDeviceId = deviceId || '';
        if (this.engine === 'web_speech') {
            this.onStatus('Mic saved (used by Local Whisper; Web Speech uses your browser default mic).');
        } else {
            this.onStatus(this.selectedDeviceId ? 'Microphone updated.' : 'Using default microphone.');
        }
    }

    setAutoListen(enabled) {
        this.autoListen = Boolean(enabled);
        if (!this.autoListen) {
            this._autoListenActive = false;
            clearTimeout(this._restartTimer);
            this._restartTimer = null;
            this.onStatus('Auto-listen OFF.');
        } else {
            this.onStatus('Auto-listen ON — press Speak once to start continuous listening.');
        }
    }

    _scheduleAutoRestart(delayMs = 700) {
        if (!this.autoListen || !this._autoListenActive) return;
        clearTimeout(this._restartTimer);
        this._restartTimer = setTimeout(() => {
            if (this.autoListen && this._autoListenActive && !this.isListening) {
                this.startListening(true);
            }
        }, delayMs);
    }

    _setupWebSpeech() {
        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRec) {
            this.isSupported = false;
            return;
        }

        this.recognition = new SpeechRec();
        this.recognition.continuous = false;
        this.recognition.interimResults = false;
        this.recognition.lang = 'en-US';

        this.recognition.onstart = () => {
            this.isListening = true;
            this._gotResult = false;
            this.onListeningChange(true);
            this.onStatus(this._autoListenActive ? 'Listening continuously (Web Speech)...' : 'Listening (Web Speech)...');
        };

        this.recognition.onresult = (e) => {
            this._gotResult = true;
            const raw = e.results && e.results[0] && e.results[0][0]
                ? e.results[0][0].transcript
                : '';
            const cleaned = raw.trim().replace(/[.?!]+$/g, '').trim();
            this.onResult(cleaned);
        };

        this.recognition.onerror = (e) => {
            this.isListening = false;
            this.onListeningChange(false);

            const messages = {
                'no-speech': 'No speech detected — try speaking closer to the mic.',
                'audio-capture': 'No microphone found or mic is unavailable.',
                'not-allowed': 'Microphone permission denied. Allow mic access in browser settings.',
                'service-not-allowed': 'Speech recognition service blocked by browser.',
                'network': 'Web Speech API requires internet (network error). Try switching to Local Whisper.'
            };
            const friendly = messages[e.error] || `Speech error: ${e.error}`;

            // Stop auto-listen on fatal permission/device/network errors
            if (['not-allowed', 'service-not-allowed', 'audio-capture', 'network'].includes(e.error)) {
                this._autoListenActive = false;
            }
            this.onError(friendly);

            if (e.error === 'no-speech') {
                this._scheduleAutoRestart(500);
            }
        };

        this.recognition.onend = () => {
            const wasListening = this.isListening;
            this.isListening = false;
            this.onListeningChange(false);
            if (wasListening && !this._gotResult && !this._autoListenActive) {
                this.onStatus('Listening ended (nothing heard).');
            }
            this._scheduleAutoRestart(600);
        };

        this.isSupported = true;
    }

    initWhisperWorker(onProgress) {
        if (onProgress) this._onProgress = onProgress;
        if (this.workerReady) {
            this.onStatus('Local Whisper Ready (Offline)');
            return;
        }
        if (this.worker && this.workerLoading) {
            this.onStatus('Local Whisper model is still loading...');
            return;
        }

        if (!this.worker) {
            this.onStatus('Initializing offline Whisper worker...');
            try {
                this.worker = new Worker('js/speech/whisper_worker.js', { type: 'module' });
            } catch (err) {
                this.onError(`Could not start Whisper module worker: ${err.message}`);
                return;
            }

            this.worker.onerror = (err) => {
                this.workerLoading = false;
                this.isListening = false;
                this._autoListenActive = false;
                this.onListeningChange(false);
                const msg = err && err.message ? err.message : 'Worker failed to load.';
                this.onError(`Whisper Worker load error: ${msg}`);
            };

            this.worker.onmessage = (e) => {
                const { type, text, message, data, error } = e.data;

                if (type === 'status') {
                    this.onStatus(message);
                } else if (type === 'progress') {
                    if (this._onProgress && data && data.status === 'progress') {
                        this._onProgress(Math.round(data.progress || 0), data.file || '');
                    }
                } else if (type === 'ready') {
                    this.workerLoading = false;
                    this.workerReady = true;
                    this.engine = 'whisper_offline';
                    this.onStatus('Local Whisper Ready — click Speak to talk (auto-stops on pause).');
                } else if (type === 'result') {
                    this.isListening = false;
                    this.onListeningChange(false);
                    const cleaned = (text || '').trim().replace(/[.?!]+$/g, '').trim();
                    this.onResult(cleaned);
                    this._scheduleAutoRestart(700);
                } else if (type === 'error') {
                    this.workerLoading = false;
                    this.onError(`Whisper error: ${error}`);
                    this.isListening = false;
                    this.onListeningChange(false);
                    this._scheduleAutoRestart(1200);
                }
            };
        }

        this.workerLoading = true;
        this.worker.postMessage({ type: 'init' });
    }

    setEngine(engine, onProgress) {
        if (this.isListening || this._autoListenActive) {
            this.stopListening(true);
        }
        this.engine = engine;
        if (engine === 'whisper_offline') {
            if (!this.workerReady) {
                this.initWhisperWorker(onProgress);
            } else {
                this.onStatus('Local Whisper Ready (Offline)');
            }
        } else if (engine === 'web_speech') {
            this.onStatus(this.recognition
                ? 'Web Speech API Ready'
                : 'Web Speech API not supported in this browser — switch to Local Whisper.');
        }
    }

    async toggleListening() {
        if (this.isListening || this._autoListenActive) {
            this.stopListening(true);
        } else {
            if (this.autoListen) {
                this._autoListenActive = true;
            }
            await this.startListening(false);
        }
    }

    async startListening(isAutoRestart = false) {
        if (!isAutoRestart && this.autoListen) {
            this._autoListenActive = true;
        }
        if (this.engine === 'web_speech') {
            if (this.recognition) {
                try {
                    this.recognition.start();
                } catch (err) {
                    this.onError(`Could not start Web Speech: ${err.message || err}`);
                }
            } else {
                this._autoListenActive = false;
                this.onError('Web Speech API is not supported in this browser. Switch to "Local Whisper (~39MB)" or type commands.');
            }
        } else if (this.engine === 'whisper_offline') {
            if (!this.workerReady) {
                this.onStatus('Local Whisper model is loading... please wait until ready.');
                this.initWhisperWorker();
                return;
            }
            await this._startWhisperRecording();
        }
    }

    stopListening(cancelAuto = false) {
        if (cancelAuto) {
            this._autoListenActive = false;
            clearTimeout(this._restartTimer);
            this._restartTimer = null;
        }
        if (this.engine === 'web_speech' && this.recognition) {
            try {
                this.recognition.stop();
            } catch (err) {
                // ignore if already stopped
            }
            this.isListening = false;
            this.onListeningChange(false);
        } else if (this.engine === 'whisper_offline') {
            this._stopWhisperRecording(cancelAuto);
        }
    }

    async _startWhisperRecording() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            this._autoListenActive = false;
            this.onError('Microphone API unavailable (requires HTTPS or localhost).');
            return;
        }

        try {
            const audioConstraints = {
                channelCount: 1,
                echoCancellation: true,
                noiseSuppression: true
            };
            if (this.selectedDeviceId) {
                audioConstraints.deviceId = { exact: this.selectedDeviceId };
            }

            this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });

            // Refresh device list now that mic permission is granted so human-readable labels appear
            this.listMicrophones();

            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            this.audioContext = new AudioCtx();
            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }
            this._recordingSampleRate = this.audioContext.sampleRate;

            const source = this.audioContext.createMediaStreamSource(this.mediaStream);
            this.audioChunks = [];
            this._speechDetected = false;
            this._recordStartTime = performance.now();
            this._lastSpeechTime = this._recordStartTime;

            this.audioProcessor = this.audioContext.createScriptProcessor(4096, 1, 1);
            this.audioProcessor.onaudioprocess = (e) => {
                if (!this.isListening) return;
                const channelData = e.inputBuffer.getChannelData(0);
                this.audioChunks.push(new Float32Array(channelData));

                // Lightweight energy-based VAD to auto-finish after talking pauses
                let sumSq = 0;
                for (let i = 0; i < channelData.length; i++) {
                    sumSq += channelData[i] * channelData[i];
                }
                const rms = Math.sqrt(sumSq / channelData.length);
                const now = performance.now();

                if (rms >= this.vadThreshold) {
                    if (!this._speechDetected) {
                        this._speechDetected = true;
                        this.onStatus('Hearing speech... (stops automatically on pause)');
                    }
                    this._lastSpeechTime = now;
                } else if (this._speechDetected && (now - this._lastSpeechTime) >= this.vadSilenceMs) {
                    // Finished talking -> auto-stop and transcribe
                    this._stopWhisperRecording(false);
                } else if (!this._speechDetected && (now - this._recordStartTime) >= this.vadMaxInitialMs) {
                    // No speech heard at all
                    this._stopWhisperRecording(true);
                    this.onError('No speech detected — try speaking closer to the mic or picking another microphone.');
                    this._scheduleAutoRestart(700);
                }
            };

            source.connect(this.audioProcessor);
            this.audioProcessor.connect(this.audioContext.destination);

            this.isListening = true;
            this.onListeningChange(true);
            this.onStatus(this._autoListenActive
                ? 'Listening continuously (Whisper)...'
                : 'Listening (Whisper)... stops on pause or click Stop.');
        } catch (err) {
            this.isListening = false;
            this._autoListenActive = false;
            this.onListeningChange(false);
            this.onError(`Microphone access error: ${err.message || err}`);
        }
    }

    _stopWhisperRecording(discard = false) {
        if (!this.isListening) return;
        this.isListening = false;
        this.onListeningChange(false);

        if (this.audioProcessor) {
            this.audioProcessor.disconnect();
            this.audioProcessor = null;
        }
        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach(t => t.stop());
            this.mediaStream = null;
        }
        if (this.audioContext) {
            this.audioContext.close().catch(() => {});
            this.audioContext = null;
        }

        if (discard) {
            this.audioChunks = [];
            return;
        }

        // Concatenate audio buffers
        let totalLength = 0;
        for (const chunk of this.audioChunks) {
            totalLength += chunk.length;
        }

        if (totalLength === 0) {
            this.onError('No audio captured — check your microphone.');
            this._scheduleAutoRestart(900);
            return;
        }

        const mergedAudio = new Float32Array(totalLength);
        let offset = 0;
        for (const chunk of this.audioChunks) {
            mergedAudio.set(chunk, offset);
            offset += chunk.length;
        }
        this.audioChunks = [];

        const durationSec = mergedAudio.length / this._recordingSampleRate;
        if (durationSec < 0.25) {
            this.onError('Recording too short — speak a command after clicking Speak.');
            this._scheduleAutoRestart(900);
            return;
        }

        // Resample to 16000 Hz for Whisper if browser used a different rate (e.g. 44100/48000 Hz)
        const audio16k = this._resampleTo16k(mergedAudio, this._recordingSampleRate);

        this.onStatus('Transcribing with Local Whisper...');
        if (this.worker) {
            this.worker.postMessage({
                type: 'transcribe',
                data: { audio: audio16k }
            }, [audio16k.buffer]);
        }
    }

    _resampleTo16k(samples, srcRate) {
        const targetRate = 16000;
        if (srcRate === targetRate) {
            return samples;
        }
        const ratio = srcRate / targetRate;
        const newLength = Math.round(samples.length / ratio);
        const result = new Float32Array(newLength);
        for (let i = 0; i < newLength; i++) {
            const srcIdx = i * ratio;
            const i0 = Math.floor(srcIdx);
            const i1 = Math.min(i0 + 1, samples.length - 1);
            const frac = srcIdx - i0;
            result[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
        }
        return result;
    }
}
