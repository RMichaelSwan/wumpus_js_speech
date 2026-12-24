/**
 * STT Controller managing Web Speech API and Local Whisper-tiny ES Module Web Worker
 */
export class STTController {
    constructor(options = {}) {
        this.onResult = options.onResult || (() => {});
        this.onStatus = options.onStatus || (() => {});
        this.onListeningChange = options.onListeningChange || (() => {});
        this.onError = options.onError || (() => {});

        this.engine = 'web_speech'; // 'web_speech' or 'whisper_offline'
        this.isListening = false;
        this.isSupported = false;
        this._gotResult = false;
        this._onProgress = null;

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
            this.onStatus('Listening (Web Speech)...');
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
            this.onError(friendly);
        };

        this.recognition.onend = () => {
            const wasListening = this.isListening;
            this.isListening = false;
            this.onListeningChange(false);
            if (wasListening && !this._gotResult) {
                this.onStatus('Listening ended (nothing heard).');
            }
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
                    this.onStatus('Local Whisper Ready (Click Speak to record, again to stop)');
                } else if (type === 'result') {
                    this.isListening = false;
                    this.onListeningChange(false);
                    const cleaned = (text || '').trim().replace(/[.?!]+$/g, '').trim();
                    this.onResult(cleaned);
                } else if (type === 'error') {
                    this.workerLoading = false;
                    this.onError(`Whisper error: ${error}`);
                    this.isListening = false;
                    this.onListeningChange(false);
                }
            };
        }

        this.workerLoading = true;
        this.worker.postMessage({ type: 'init' });
    }

    setEngine(engine, onProgress) {
        if (this.isListening) {
            this.stopListening();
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
        if (this.isListening) {
            this.stopListening();
        } else {
            await this.startListening();
        }
    }

    async startListening() {
        if (this.engine === 'web_speech') {
            if (this.recognition) {
                try {
                    this.recognition.start();
                } catch (err) {
                    this.onError(`Could not start Web Speech: ${err.message || err}`);
                }
            } else {
                this.onError('Web Speech API is not supported in this browser. Switch the speech dropdown to "Local Whisper (~39MB)" or type commands.');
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

    stopListening() {
        if (this.engine === 'web_speech' && this.recognition) {
            try {
                this.recognition.stop();
            } catch (err) {
                // ignore if already stopped
            }
            this.isListening = false;
            this.onListeningChange(false);
        } else if (this.engine === 'whisper_offline') {
            this._stopWhisperRecording();
        }
    }

    async _startWhisperRecording() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            this.onError('Microphone API unavailable (requires HTTPS or localhost).');
            return;
        }

        try {
            this.mediaStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    channelCount: 1,
                    echoCancellation: true,
                    noiseSuppression: true
                }
            });

            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            this.audioContext = new AudioCtx();
            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }
            this._recordingSampleRate = this.audioContext.sampleRate;

            const source = this.audioContext.createMediaStreamSource(this.mediaStream);
            this.audioChunks = [];

            this.audioProcessor = this.audioContext.createScriptProcessor(4096, 1, 1);
            this.audioProcessor.onaudioprocess = (e) => {
                if (this.isListening) {
                    const channelData = e.inputBuffer.getChannelData(0);
                    this.audioChunks.push(new Float32Array(channelData));
                }
            };

            source.connect(this.audioProcessor);
            this.audioProcessor.connect(this.audioContext.destination);

            this.isListening = true;
            this.onListeningChange(true);
            this.onStatus('Recording (Whisper)... click Stop/Speak when done.');
        } catch (err) {
            this.isListening = false;
            this.onListeningChange(false);
            this.onError(`Microphone access error: ${err.message || err}`);
        }
    }

    _stopWhisperRecording() {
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

        // Concatenate audio buffers
        let totalLength = 0;
        for (const chunk of this.audioChunks) {
            totalLength += chunk.length;
        }

        if (totalLength === 0) {
            this.onError('No audio captured — check your microphone.');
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
        if (durationSec < 0.2) {
            this.onError('Recording too short — click Speak, say a command, then click again.');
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
