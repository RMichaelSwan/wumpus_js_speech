/**
 * ES Module Web Worker for running local Transformers.js Whisper offline.
 * Loaded with: new Worker('js/speech/whisper_worker.js', { type: 'module' })
 */
import { pipeline as hfPipeline, env } from '../../vendor/transformers/transformers.min.js';

// Skip probing local /models/ paths (avoid 404s); cache downloaded weights in browser CacheStorage
env.allowLocalModels = false;
env.allowRemoteModels = true;
env.useBrowserCache = true;

let transcriber = null;
let isLoading = false;

self.onmessage = async (e) => {
    const { type, data } = e.data;

    if (type === 'init') {
        if (transcriber) {
            self.postMessage({ type: 'ready' });
            return;
        }
        if (isLoading) return;

        isLoading = true;
        try {
            self.postMessage({ type: 'status', message: 'Loading Whisper-tiny.en model (first load downloads ~39MB)...' });

            transcriber = await hfPipeline('automatic-speech-recognition', 'Xenova/whisper-tiny.en', {
                quantized: true,
                progress_callback: (progress) => {
                    self.postMessage({ type: 'progress', data: progress });
                }
            });

            isLoading = false;
            self.postMessage({ type: 'ready' });
        } catch (err) {
            isLoading = false;
            self.postMessage({
                type: 'error',
                error: err && err.message ? err.message : String(err)
            });
        }
    }

    if (type === 'transcribe') {
        if (!transcriber) {
            self.postMessage({ type: 'error', error: 'Whisper model is not loaded yet.' });
            return;
        }

        try {
            const { audio } = data; // Float32Array resampled to 16kHz
            const output = await transcriber(audio, {
                chunk_length_s: 30,
                stride_length_s: 5
            });

            const text = output && output.text ? output.text.trim() : '';
            self.postMessage({ type: 'result', text });
        } catch (err) {
            self.postMessage({
                type: 'error',
                error: err && err.message ? err.message : String(err)
            });
        }
    }
};
