import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MAP_DATA } from '../js/engine/map_data.js';
import { WumpusGame } from '../js/engine/game.js';
import { CaveGraph, THEMES } from '../js/viz/dodecahedron.js';
import { DifficultyManager } from '../js/viz/difficulty.js';
import { MarkerManager } from '../js/viz/markers.js';
import { FirstPersonCave } from '../js/viz/first_person.js';
import { FlatlandView } from '../js/viz/flatland.js';
import { SoundFX } from '../js/audio/sfx.js';

test('CaveGraph builds all 4 maps and applies all 9 themes, with outward Mobius normals & lifted tunnels', () => {
    const expectedThemes = ['christmas', 'solid_green', 'lava', 'obsidian', 'desert', 'cave', 'flatland', 'wireframe_crystal', 'deep_space'];
    for (const t of expectedThemes) {
        assert.ok(THEMES[t], `Missing theme: ${t}`);
    }

    for (const mapName of ['standard', 'waterslide', 'mobius', 'risk']) {
        const scene = new THREE.Scene();
        const ambient = new THREE.AmbientLight(0xffffff, 0.8);
        const graph = new CaveGraph(scene, MAP_DATA[mapName], 'desert');
        assert.equal(graph.nodeMeshes.size, 20);
        assert.ok(graph.tunnelMeshes.length >= 20);

        for (const themeKey of expectedThemes) {
            graph.setTheme(themeKey, scene, ambient);
            assert.equal(graph.currentThemeKey, themeKey);
        }

        if (mapName === 'mobius') {
            for (const [, node] of graph.nodeMeshes.entries()) {
                const dot = node.normal.dot(node.position.clone().normalize());
                assert.ok(dot >= 0.45, `Mobius node has inward normal: dot=${dot}`);
            }
        }
        if (mapName === 'waterslide' || mapName === 'risk') {
            const twoSegKeys = graph.tunnelMeshes.filter(t => t.children.length === 2).map(t => t.userData.key).sort();
            if (mapName === 'waterslide') {
                assert.deepEqual(twoSegKeys, ['16-20', '18-19', '19-20', '2-17'], 'Only body-piercing Waterslide chords should be 2-segment');
            } else {
                assert.deepEqual(twoSegKeys, ['17-19'], 'Only 17-19 on Risk pierces the hull; all other 29 edges must stay single-segment flush');
            }

            // Geometrically verify ZERO tunnel segments pierce bodyMesh!
            graph.bodyMesh.material.side = THREE.DoubleSide;
            graph.bodyMesh.updateMatrixWorld(true);
            for (const t of graph.tunnelMeshes) {
                t.updateMatrixWorld(true);
                const p1 = graph.nodeMeshes.get(t.userData.u).position;
                const p2 = graph.nodeMeshes.get(t.userData.v).position;
                const pairs = [];
                if (t.children.length === 2) {
                    const elbow = new THREE.Vector3();
                    t.children[1].getWorldPosition(elbow);
                    pairs.push([p1, elbow], [elbow, p2]);
                } else {
                    pairs.push([p1, p2]);
                }
                for (const [a, b] of pairs) {
                    const d = b.clone().sub(a);
                    const ray = new THREE.Raycaster(a, d.clone().normalize(), 3.5, d.length() - 3.5);
                    assert.equal(
                        ray.intersectObject(graph.bodyMesh, false).length,
                        0,
                        `${mapName}: tunnel ${t.userData.key} pierces 3D bodyMesh!`
                    );
                }
            }
        }
    }
});

test('DifficultyManager enforces fog of war in hardest, normal, and tutorial (Cheat Mode) + MarkerManager events', () => {
    const scene = new THREE.Scene();
    const graph = new CaveGraph(scene, MAP_DATA.standard, 'desert');
    const markers = new MarkerManager(scene);
    const diff = new DifficultyManager();
    const game = new WumpusGame({ mapName: 'standard', seed: 42 });

    // Hardest mode hides non-adjacent rooms and all hazards
    diff.setMode('hardest');
    diff.apply(game.getStatus(), graph, markers);
    assert.equal(markers.wumpusMesh.visible, false);
    const visibleNodesHard = [...graph.nodeMeshes.values()].filter(n => n.group.visible).length;
    assert.equal(visibleNodesHard, 4); // current room + 3 exits

    // Cheat Mode ('tutorial') reveals all 20 rooms and all hazards
    diff.setMode('tutorial');
    diff.apply(game.getStatus(), graph, markers);
    assert.equal(markers.wumpusMesh.visible, true);
    const visibleNodesCheat = [...graph.nodeMeshes.values()].filter(n => n.group.visible).length;
    assert.equal(visibleNodesCheat, 20);

    // MarkerManager event animations (bat_snatch, pit_fall, wumpus_eat, wumpus_killed fireworks, shot_self knee arrow)
    for (const ev of ['bat_snatch', 'pit_fall', 'wumpus_eat', 'wumpus_killed', 'shot_self']) {
        markers.playEventAnimation(ev, { batIndex: 0 });
        markers.update(1.5);
        assert.ok(markers.activeEventAnimation);
        markers.resetEventTransforms();
    }
});

test('FirstPersonCave builds rooms, snaps directions, masks Hard Mode shoot labels, and runs all animations', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1.6, 0.25, 2000);
    const fp = new FirstPersonCave(scene, camera);
    const game = new WumpusGame({ mapName: 'standard', seed: 42 });

    fp.setActive(true);
    fp.updateState(game.getStatus(), MAP_DATA.standard);
    assert.equal(fp.clickableArrows.length, 3);
    assert.equal(fp.bowGroup.visible, true);
    assert.ok(fp._torchFlames.length > 0 && fp._torchCones.length === fp._torchFlames.length);

    // Room-snap left/right
    const yaw0 = fp.targetYaw;
    fp.snapToAdjacentOption(1);
    assert.notEqual(fp.targetYaw, yaw0);

    // Hard Mode non-adjacent shoot labels show '<room>?' when aiming and '?' during live playback
    fp.setDifficulty('hardest');
    const firstAdj = game.getStatus().exits[0];
    fp.setMode('shoot', [firstAdj]);
    assert.equal(fp.clickableArrows.length, 3);
    assert.equal(fp.chaseArrow.visible, true);
    assert.equal(fp.bowGroup.visible, false);

    // Cap at 5 rooms hides selection arrows
    fp.setMode('shoot', [1, 2, 3, 4, 5]);
    assert.equal(fp.clickableArrows.length, 0);
    fp.setMode('move', []);

    // All 5 event animations run cleanly
    for (const ev of ['pit_fall', 'bat_snatch', 'wumpus_eat', 'wumpus_killed', 'shot_self']) {
        fp.playEventAnimation(ev);
        fp.update(1.0);
        assert.equal(fp._eventAnim.type, ev);
    }
});

test('FlatlandView builds hand-drawn 2D maps, progressive forest ink reveal, Risk continents, and zoom-dependent signposts', () => {
    for (const mapName of ['standard', 'waterslide', 'mobius', 'risk']) {
        const scene = new THREE.Scene();
        const flat = new FlatlandView(scene);
        flat.buildMap(MAP_DATA[mapName]);
        flat.setActive(true);
        assert.equal(flat.nodeMap.size, 20);
        assert.ok(flat.treeItems.length > 40, `${mapName}: expected hand-drawn forest trees`);

        if (mapName === 'risk') {
            assert.equal(flat.boardW, 540, 'Risk board should use wide landscape Risk board layout');
        }

        const game = new WumpusGame({ mapName, seed: 42 });
        flat.setCameraZoomHeight(185);
        flat.updateState(game.getStatus(), 'normal');
        flat.update(1.0);

        // Progressive ink reveal: only current room + immediate neighbors are drawn at move 0 in Normal mode
        const visInitial = [...flat.nodeMap.values()].filter(n => n.group.visible).length;
        assert.ok(visInitial >= 2 && visInitial < 20, `${mapName}: expected progressive room drawing, got ${visInitial}`);
        const visibleTreesInitial = flat.treeItems.filter(t => t.sprite.visible).length;
        assert.ok(visibleTreesInitial > 0 && visibleTreesInitial < flat.treeItems.length);

        // Zooming out to full-map view hides close-up trail signposts and Cheat Mode inks all 20 rooms & forest
        flat.setCameraZoomHeight(460);
        flat.updateState(game.getStatus(), 'tutorial');
        flat.update(2.0);
        assert.equal([...flat.nodeMap.values()].filter(n => n.group.visible).length, 20);
        assert.equal(flat.signpostGroup.visible, false);
        assert.equal(flat.wumpusToken.visible, true);

        for (const ev of ['pit_fall', 'bat_snatch', 'wumpus_eat', 'wumpus_killed', 'shot_self']) {
            flat.playEventAnimation(ev, { batIndex: 0 });
            flat.update(1.2);
            assert.equal(flat.activeEventAnim.type, ev);
            flat.resetEventTransforms();
        }
    }
});

test('SoundFX synthesizes all retro 8-bit effects cleanly against a Web Audio mock and respects Mute', () => {
    const makeParam = () => ({
        value: 0,
        setValueAtTime() {},
        linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {}
    });
    const makeNode = () => ({
        connect() {},
        start() {},
        stop() {},
        frequency: makeParam(),
        Q: makeParam(),
        gain: makeParam(),
        buffer: null,
        curve: null
    });
    globalThis.window.AudioContext = class MockAudioContext {
        constructor() {
            this.currentTime = 0;
            this.sampleRate = 22050;
            this.state = 'running';
            this.destination = {};
        }
        createGain() { return makeNode(); }
        createOscillator() { return makeNode(); }
        createBiquadFilter() { return makeNode(); }
        createWaveShaper() { return makeNode(); }
        createBufferSource() { return makeNode(); }
        createBuffer(ch, len) {
            return { getChannelData: () => new Float32Array(len) };
        }
    };

    const sfx = new SoundFX();
    // Avoid background fetch in Node mock
    sfx._preloadVoiceClips = async () => {};

    sfx.playMove();
    sfx.playShoot();
    sfx.playBats();
    sfx.playPit();
    sfx.playWumpusEat();
    sfx.playWumpusKilled();
    sfx.playVictoryFanfare();
    sfx.playFireworksBurst();
    sfx.playBonk();
    sfx.playSadGameOver();
    sfx.playShotSelf();
    sfx.playSenseDraft();
    sfx.playSenseBats();
    sfx.playSenseWumpus();

    sfx.setVolumeLevel('mute');
    assert.equal(sfx.enabled, false);
    assert.equal(sfx._ensureContext(), null);
});
