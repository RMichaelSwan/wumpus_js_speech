import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SoundFX } from '../js/audio/sfx.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function collectJsFiles(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...collectJsFiles(full));
        else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
    }
    return out;
}

test('All JS modules under js/ pass node --check syntax validation', () => {
    const files = collectJsFiles(path.join(ROOT, 'js'));
    assert.ok(files.length >= 12, 'Expected at least 12 JS modules');
    for (const file of files) {
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    }
});

test('Vendored offline Three.js and Transformers.js bundles exist', () => {
    const required = [
        'index.html',
        'css/style.css',
        'vendor/three/three.module.js',
        'vendor/three/addons/controls/OrbitControls.js',
        'vendor/transformers/transformers.min.js'
    ];
    for (const rel of required) {
        const full = path.join(ROOT, rel);
        assert.ok(fs.existsSync(full), `Missing required static asset: ${rel}`);
        assert.ok(fs.statSync(full).size > 100, `Asset unexpectedly empty: ${rel}`);
    }
});

test('All pregenerated 8-bit voice WAV clips exist and have valid RIFF/WAVE headers', () => {
    const sfx = new SoundFX();
    const clipEntries = Object.entries(sfx._voiceClipMap);
    assert.equal(clipEntries.length, 5);

    for (const [key, relUrl] of clipEntries) {
        const full = path.join(ROOT, relUrl);
        assert.ok(fs.existsSync(full), `Missing voice WAV for "${key}": ${relUrl}`);
        const buf = fs.readFileSync(full);
        assert.ok(buf.length > 1000, `Voice WAV too small for "${key}": ${buf.length} bytes`);
        assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', `Invalid RIFF header in ${relUrl}`);
        assert.equal(buf.subarray(8, 12).toString('ascii'), 'WAVE', `Invalid WAVE header in ${relUrl}`);
    }
});
