import { register } from 'node:module';

register('./three_loader.mjs', import.meta.url);

// Minimal DOM/Canvas shim so Three.js CanvasTexture & window checks run headlessly in Node tests
if (typeof globalThis.window === 'undefined') {
    globalThis.window = {
        innerWidth: 1280,
        innerHeight: 800,
        devicePixelRatio: 1
    };
}
if (typeof globalThis.document === 'undefined') {
    globalThis.document = {
        createElement(tag) {
            if (tag === 'canvas') {
                return {
                    width: 128,
                    height: 128,
                    getContext() {
                        return {
                            fillStyle: '',
                            strokeStyle: '',
                            lineWidth: 1,
                            globalAlpha: 1,
                            font: '',
                            textAlign: '',
                            textBaseline: '',
                            clearRect() {},
                            fillRect() {},
                            strokeRect() {},
                            rect() {},
                            beginPath() {},
                            arc() {},
                            fill() {},
                            stroke() {},
                            fillText() {},
                            moveTo() {},
                            lineTo() {},
                            quadraticCurveTo() {},
                            bezierCurveTo() {},
                            closePath() {}
                        };
                    }
                };
            }
            return { style: {}, appendChild() {}, addEventListener() {} };
        }
    };
}
