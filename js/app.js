import { WumpusGame, ActionResult, GameStatus } from './engine/game.js';
import { MAP_DATA } from './engine/map_data.js';
import { WumpusViz } from './viz/scene.js';
import { TerminalUI } from './ui/terminal.js';
import { HUD } from './ui/hud.js';
import { STTController } from './speech/stt_controller.js';
import { CommandParser } from './speech/parser.js';
import { SoundFX } from './audio/sfx.js';
import { GuidedTutorial } from './ui/tutorial.js';

class App {
    constructor() {
        const savedMap = this._loadPref('map');
        this.currentMapName = (savedMap && MAP_DATA[savedMap]) ? savedMap : 'standard';
        this.game = new WumpusGame({ mapName: this.currentMapName });
        this.context = { waitingFor: 'action' }; // 'action', 'move_room', 'shoot_rooms'
        this.sfx = new SoundFX();

        // Replay state
        this.isReplaying = false;
        this.replayPaused = false;
        this.replayStep = 0;
        this._replayTimer = null;
        this._audioTimers = [];
        this.lastGameRecord = null;
        this._savedDifficultyBeforeReplay = null;

        // UI Components
        this.terminal = new TerminalUI(
            document.getElementById('terminal-log'),
            document.getElementById('input'),
            (cmd) => this.handleCommand(cmd)
        );

        const canvas = document.getElementById('c');
        this.viz = new WumpusViz(canvas, {
            mapData: MAP_DATA[this.currentMapName],
            onNodeSelected: (roomId, meta) => this.handleNodeSelected(roomId, meta)
        });
        this.viz.setOffscreenIndicatorCallback((inds) => {
            this.hud.updateFirstPersonOffscreen(inds, (angle) => this.viz.faceFirstPersonAngle(angle));
        });

        this.hud = new HUD(document.getElementById('hud-overlay'), {
            onActionChange: (mode) => {
                if (this.tutorial && !this.tutorial.allowModeChange(mode)) {
                    // Revert visual button state without re-firing callback
                    const btnMove = document.getElementById('btn-mode-move');
                    const btnShoot = document.getElementById('btn-mode-shoot');
                    const shootBar = document.getElementById('hud-shoot-bar');
                    const prev = mode === 'shoot' ? 'move' : 'shoot';
                    this.hud.currentMode = prev;
                    if (btnMove && btnShoot && shootBar) {
                        btnMove.classList.toggle('active', prev === 'move');
                        btnShoot.classList.toggle('active', prev === 'shoot');
                        shootBar.style.display = prev === 'shoot' ? 'flex' : 'none';
                    }
                    return;
                }
                this.viz.setFirstPersonShootPath(mode, this.hud ? this.hud.shootTargets : []);
                this._updateOrbitalHardShootChoices();
                if (mode === 'move') {
                    this.context.waitingFor = 'move_room';
                    this.terminal.print('Select a connected room to move to (by clicking 3D node, typing number, or voice).');
                } else {
                    this.context.waitingFor = 'shoot_rooms';
                    this.terminal.print('Select 1 to 5 rooms for arrow path, then click Fire! (or type numbers separated by commas).');
                }
                if (this.tutorial) this.tutorial.onActionCompleted('mode', mode);
            },
            onShootPathChanged: (targets) => {
                this.viz.setFirstPersonShootPath(this.hud.currentMode, targets);
                this._updateOrbitalHardShootChoices();
            },
            onFirstPersonRotate: (deltaRad) => {
                this.viz.rotateFirstPerson(deltaRad);
            },
            onFirstPersonSnap: (dir) => {
                this.viz.snapFirstPersonOption(dir);
            },
            onShootFired: (targets) => {
                if (this.tutorial && !this.tutorial.allowFire()) return;
                this.executeShoot(targets);
                if (this.tutorial) this.tutorial.onActionCompleted('fire');
            },
            onStartFromModal: (difficulty) => {
                this._wasTutorialGame = false;
                this._savePref('difficulty', difficulty);
                this.viz.setDifficultyMode(difficulty);
                this.hud.setDifficultyValue(difficulty);
                this.startNewGame();
            },
            onStartTutorial: () => {
                this._clearPendingAudio();
                if (this.tutorial) this.tutorial.start();
            },
            onExitTutorial: () => {
                if (this.tutorial) this.tutorial.stop();
                this.hud.showStartupModal();
            },
            onMicToggle: () => {
                this.stt.toggleListening();
            },
            onSttEngineChange: (engine) => {
                this.stt.setEngine(engine, (pct, file) => {
                    const shortFile = file ? ` (${file.split('/').pop()})` : '';
                    this.hud.setSpeechStatus(`Downloading Whisper${shortFile}: ${pct}%`, { duration: 0 });
                });
                const label = engine === 'web_speech' ? 'Web Speech API' : 'Local Whisper (~39MB offline model)';
                this.terminal.print(`Speech engine set to: <b>${label}</b>`);
            },
            onMicDeviceChange: (deviceId) => {
                this.stt.setMicrophone(deviceId);
            },
            onAutoListenToggle: (enabled) => {
                this.stt.setAutoListen(enabled);
                this.terminal.print(`Auto-listen mode: <b>${enabled ? 'ON' : 'OFF'}</b>`);
            },
            onDifficultyChange: (mode) => {
                this._savePref('difficulty', mode);
                this.viz.setDifficultyMode(mode);
                this.viz.updateState(this.game.getStatus());
                this._updateOrbitalHardShootChoices();
                const startDiff = document.getElementById('startup-difficulty');
                if (startDiff) startDiff.value = mode;
                if (mode === 'hardest') {
                    this.terminal.clear();
                    this.terminal.print('Difficulty set to: <b>HARDEST (Classic)</b> — log clears every turn.');
                    this.terminal.printStatus(this.game.getStatus());
                } else {
                    const label = mode === 'tutorial' ? 'CHEAT MODE' : mode.toUpperCase();
                    this.terminal.print(`Difficulty set to: <b>${label}</b>`);
                }
            },
            onThemeChange: (theme) => {
                this._savePref('theme', theme);
                this.viz.setTheme(theme);
                this.hud.setFirstPersonVisible(theme === 'cave');
                this.viz.setFirstPersonShootPath(this.hud.currentMode, this.hud.shootTargets);
                this._updateOrbitalHardShootChoices();
                this.viz.updateState(this.game.getStatus());
                if (theme === 'flatland') {
                    this.viz.focusOnRoom(this.game.hunter, false);
                }
                if (theme === 'cave' && this.viz.firstPerson) {
                    this.hud.updateFirstPersonOffscreen(
                        this.viz.firstPerson.getOffscreenIndicators(),
                        (angle) => this.viz.faceFirstPersonAngle(angle)
                    );
                }
                this.terminal.print(`Visual theme set to: <b>${theme}</b>`);
            },
            onNodeScaleChange: (scale) => {
                this.viz.setNodeScale(scale);
            },
            onAutoZoomToggle: (enabled) => {
                this.viz.setAutoZoom(enabled);
                this.terminal.print(`Camera Auto-Zoom on move: <b>${enabled ? 'ON' : 'OFF'}</b>`);
            },
            onMapChange: (mapName) => {
                this._savePref('map', mapName);
                this.changeMap(mapName);
            },
            onNewGame: () => {
                this.startNewGame();
            },
            onToggleView: () => {
                this.toggleMobileView();
            },
            onVolumeChange: (level) => {
                this._savePref('volume', level);
                this.sfx.setVolumeLevel(level);
            },
            onReplay: () => {
                this.startReplay();
            },
            onStopReplay: () => {
                this.stopReplay();
            },
            onReplayStep: (delta) => {
                this.stepReplay(delta);
            },
            onReplaySeek: (targetStep) => {
                this.seekReplayStep(targetStep, { pause: true });
            },
            onReplayTogglePlay: () => {
                this.toggleReplayPlayPause();
            }
        });

        // STT Setup
        this.stt = new STTController({
            onResult: (text) => {
                const cleaned = (text || '').trim();
                if (!cleaned) {
                    this.hud.setSpeechStatus('Heard nothing — please try speaking clearly.', { isError: true, duration: 5000 });
                    this.terminal.print('🎤 (Heard empty audio — please try again.)', 'warning-line');
                    return;
                }
                this.hud.setSpeechStatus(`Heard: "${cleaned}"`, { duration: 5000 });
                this.terminal.print(`🎤 "${cleaned}"`, 'user-command');
                this.handleCommand(cleaned, { fromSpeech: true });
            },
            onStatus: (msg) => {
                this.hud.setSpeechStatus(msg);
            },
            onListeningChange: (isListening) => {
                this.hud.setListening(isListening);
            },
            onError: (err) => {
                this.hud.setSpeechStatus(err, { isError: true, duration: 9000 });
                this.terminal.print(`🎤 ${err}`, 'warning-line');
            },
            onDevicesChanged: (devices) => {
                this.hud.setMicrophones(devices);
            }
        });

        // Guided interactive tutorial manager
        this.tutorial = new GuidedTutorial(this);

        // Populate available microphones
        this.stt.listMicrophones();

        this._setupMobileCloseButton();
        this._restorePreferences();
        this._startInitialGame();
    }

    _savePref(key, value) {
        try {
            localStorage.setItem(`wumpus_pref_${key}`, value);
        } catch (_) {
            // Ignore storage errors in restricted/private contexts
        }
    }

    _loadPref(key) {
        try {
            return localStorage.getItem(`wumpus_pref_${key}`);
        } catch (_) {
            return null;
        }
    }

    _restorePreferences() {
        const mapSel = document.getElementById('hud-map');
        if (mapSel && mapSel.querySelector(`option[value="${this.currentMapName}"]`)) {
            mapSel.value = this.currentMapName;
        }

        const savedTheme = this._loadPref('theme');
        const themeSel = document.getElementById('hud-theme');
        if (savedTheme && themeSel && themeSel.querySelector(`option[value="${savedTheme}"]`)) {
            themeSel.value = savedTheme;
            this.viz.setTheme(savedTheme);
            this.hud.setFirstPersonVisible(savedTheme === 'cave');
        }

        const savedDiff = this._loadPref('difficulty');
        const diffSel = document.getElementById('hud-difficulty');
        if (savedDiff && diffSel && diffSel.querySelector(`option[value="${savedDiff}"]`)) {
            this.viz.setDifficultyMode(savedDiff);
            this.hud.setDifficultyValue(savedDiff);
            const startDiff = document.getElementById('startup-difficulty');
            if (startDiff) startDiff.value = savedDiff;
        }

        const savedVol = this._loadPref('volume');
        const volSel = document.getElementById('hud-volume');
        if (savedVol && volSel && volSel.querySelector(`option[value="${savedVol}"]`)) {
            this.sfx.setVolumeLevel(savedVol);
            this.hud.setVolumeValue(savedVol);
        }
    }

    _scheduleAudio(fn, delayMs) {
        const id = setTimeout(() => {
            const idx = this._audioTimers.indexOf(id);
            if (idx !== -1) this._audioTimers.splice(idx, 1);
            fn();
        }, delayMs);
        this._audioTimers.push(id);
        return id;
    }

    _clearPendingAudio() {
        for (const id of this._audioTimers) {
            clearTimeout(id);
        }
        this._audioTimers = [];
    }

    _setupMobileCloseButton() {
        const closeBtn = document.getElementById('terminal-close-btn');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                document.querySelector('.text-panel').classList.remove('open');
            });
        }
    }

    toggleMobileView() {
        const panel = document.querySelector('.text-panel');
        panel.classList.toggle('open');
        if (panel.classList.contains('open')) {
            this.terminal.focusInput();
        }
    }

    _startInitialGame() {
        this.terminal.clear();
        this.terminal.printHelp();
        this.terminal.print('----------------------------------------------------', 'intro-divider');
        this._introHelpVisible = true;
        this.syncState();
    }

    _dismissIntroHelpIfNeeded() {
        if (!this._introHelpVisible) return;
        this._introHelpVisible = false;
        if (this.terminal && this.terminal.container) {
            this.terminal.container.querySelectorAll('.help-line, .intro-divider').forEach(el => el.remove());
        }
    }

    startNewGame(seed = undefined) {
        this._clearPendingAudio();
        if (this.tutorial && this.tutorial.active) {
            this.tutorial.stop();
        }
        this.stopReplay(false);
        if (this._wasTutorialGame) {
            this._wasTutorialGame = false;
            this.viz.setDifficultyMode('normal');
            this.hud.setDifficultyValue('normal');
        }
        if (this._savedDifficultyBeforeReplay) {
            this.viz.setDifficultyMode(this._savedDifficultyBeforeReplay);
            const diffSel = document.getElementById('hud-difficulty');
            if (diffSel) diffSel.value = this._savedDifficultyBeforeReplay;
            this._savedDifficultyBeforeReplay = null;
        }
        this.hud.hideEndBanner();
        this.game = new WumpusGame({ mapName: this.currentMapName, seed });
        this.hud.clearShootTargets();
        this.hud.setMode('move');
        this.context.waitingFor = 'action';

        this.terminal.clear();
        this.terminal.printHelp();
        this.terminal.print('----------------------------------------------------', 'intro-divider');
        this._introHelpVisible = true;
        this.terminal.print(`Starting a new game on <b>${MAP_DATA[this.currentMapName].title}</b> (Seed: ${this.game.seed})...`);
        this.syncState();
        this._playSenseEffects(this.game.getStatus(), 300);
    }

    _saveLastGameRecord(outcomeTitle, outcomeSub, outcomeType) {
        if (this.isReplaying) return;
        this.lastGameRecord = {
            seed: this.game.seed,
            mapName: this.currentMapName,
            history: JSON.parse(JSON.stringify(this.game.history)),
            outcomeTitle,
            outcomeSub,
            outcomeType
        };
        this.hud.showEndBanner(outcomeType, outcomeTitle, outcomeSub);
    }

    _describeReplayEntry(entry) {
        if (!entry) return '';
        if (entry.action === 'move') return `Move → Room ${entry.target}`;
        if (entry.action === 'shoot') return `Shoot → [${entry.target.join(', ')}]`;
        return '';
    }

    startReplay() {
        if (!this.lastGameRecord || this.isReplaying) return;
        this._clearPendingAudio();
        this.viz.cancelAnimations();
        const rec = this.lastGameRecord;
        this.isReplaying = true;
        this.replayPaused = false;
        this.replayStep = 0;
        this._savedDifficultyBeforeReplay = this.viz.difficulty.getMode();

        // Reset game to exact starting seed & map with tutorial (full-reveal) mode
        this.currentMapName = rec.mapName;
        this.game = new WumpusGame({ mapName: rec.mapName, seed: rec.seed });
        this.viz.setDifficultyMode('tutorial');
        this.hud.clearShootTargets();
        this.hud.setMode('move');
        this.terminal.clear();
        this.terminal.print(`<b>🔁 REPLAYING GAME (Seed: ${rec.seed}) — All hazards & Wumpus revealed!</b>`);
        this.syncState();
        this.hud.showReplayBanner(0, rec.history.length, { isPlaying: true });

        this._scheduleNextReplayTick(this.viz.isFirstPerson ? 1500 : 1200);
    }

    _scheduleNextReplayTick(delayMs) {
        clearTimeout(this._replayTimer);
        this._replayTimer = null;
        if (!this.isReplaying || this.replayPaused) return;
        const rec = this.lastGameRecord;
        if (!rec) return;

        this._replayTimer = setTimeout(() => {
            if (!this.isReplaying || this.replayPaused) return;
            if (this.replayStep >= rec.history.length) {
                this.replayPaused = true;
                this.terminal.print('<b>🔁 Replay complete — use Prev / Next or the slider to inspect any move.</b>');
                this.hud.showReplayBanner(this.replayStep, rec.history.length, {
                    isPlaying: false,
                    stepSummary: 'Finished'
                });
                return;
            }
            const nextDelay = this._playSingleReplayEntry(this.replayStep);
            this.replayStep++;
            const entry = rec.history[this.replayStep - 1];
            const atEnd = this.replayStep >= rec.history.length;
            if (atEnd) {
                // Schedule completion notice after the final move's animation finishes
                this._scheduleNextReplayTick(nextDelay);
            } else {
                this._scheduleNextReplayTick(nextDelay);
            }
            this.hud.showReplayBanner(this.replayStep, rec.history.length, {
                isPlaying: !this.replayPaused,
                stepSummary: this._describeReplayEntry(entry)
            });
        }, delayMs);
    }

    /**
     * Play entry at `entryIdx` on the current `this.game` instance with full animation & SFX,
     * returning the recommended millisecond delay for the animation to finish.
     */
    _playSingleReplayEntry(entryIdx) {
        const rec = this.lastGameRecord;
        const entry = rec.history[entryIdx];
        let moveRes = null;
        let shootRes = null;
        if (entry.action === 'move') {
            this.terminal.print(`🔁 [Turn ${entryIdx + 1}] Move → Room ${entry.target}`, 'user-command');
            moveRes = this.executeMove(entry.target, { fromReplay: true });
        } else if (entry.action === 'shoot') {
            shootRes = this.executeShoot(entry.target, { fromReplay: true });
        }
        const baseDelayMs = this.viz.isFirstPerson ? 2650 : 1850;
        let extraDelayMs = (moveRes && moveRes.batsInvolved) ? 950 : 0;
        if (shootRes && shootRes.flightPath && shootRes.flightPath.length > 2) {
            extraDelayMs += (shootRes.flightPath.length - 2) * (this.viz.isFirstPerson ? 1050 : 520);
        }
        return baseDelayMs + extraDelayMs;
    }

    /**
     * Jump deterministically to any turn `targetStep` (0 = initial board, 1..N = replay move `targetStep` live!).
     */
    seekReplayStep(targetStep, options = {}) {
        if (!this.isReplaying || !this.lastGameRecord) return;
        const rec = this.lastGameRecord;
        const total = rec.history.length;
        const clamped = Math.max(0, Math.min(total, Number(targetStep) || 0));

        if (options.pause !== false) {
            this.replayPaused = true;
        }
        clearTimeout(this._replayTimer);
        this._replayTimer = null;
        this._clearPendingAudio();
        this.viz.cancelAnimations();

        // Rebuild exact deterministic board from seed
        this.currentMapName = rec.mapName;
        this.game = new WumpusGame({ mapName: rec.mapName, seed: rec.seed });
        this.viz.setDifficultyMode('tutorial');
        this.hud.clearShootTargets();
        this.hud.setMode('move');
        this.terminal.clear();
        this.terminal.print(`<b>🔁 REPLAYING GAME (Seed: ${rec.seed}) — All hazards & Wumpus revealed!</b>`);

        if (clamped === 0) {
            this.replayStep = 0;
            this.syncState();
            this.hud.showReplayBanner(0, total, { isPlaying: !this.replayPaused });
            if (!this.replayPaused) {
                this._scheduleNextReplayTick(900);
            }
            return;
        }

        // Fast-forward turns 0 .. clamped - 2 silently on the engine so state before `clamped - 1` is exact
        for (let i = 0; i < clamped - 1; i++) {
            const past = rec.history[i];
            if (past.action === 'move') {
                const r = this.game.move(past.target);
                const batNote = r.batsInvolved ? ` (🦇 → Room ${r.finalRoom})` : '';
                this.terminal.print(`🔁 [Turn ${i + 1}] Move → Room ${past.target}${batNote}`, 'user-command');
            } else if (past.action === 'shoot') {
                const r = this.game.shoot(past.target);
                const aimedStr = past.target.join(', ');
                const actualRooms = (r.flightPath && r.flightPath.length > 1) ? r.flightPath.slice(1) : [];
                const actualStr = actualRooms.join(', ');
                if (actualRooms.length > 0 && actualStr !== aimedStr) {
                    const highlighted = actualRooms
                        .map((rm, k) => (rm !== past.target[k]
                            ? `<span style="color:#ff5252;font-weight:700;">${rm}</span>`
                            : String(rm)))
                        .join(', ');
                    this.terminal.print(`🔁 [Turn ${i + 1}] Shoot → aimed [${aimedStr}] (arrow flew → [${highlighted}])`, 'user-command');
                } else {
                    this.terminal.print(`🔁 [Turn ${i + 1}] Shoot → [${aimedStr}]`, 'user-command');
                }
            }
        }

        // Snap 3D / First-Person scene cleanly to the board state immediately preceding turn `clamped`
        this.viz.updateState(this.game.getStatus());
        this.viz.focusOnRoom(this.game.hunter, false);
        this.hud.updateStats(this.game.getStatus());

        // Now play turn `clamped - 1` live with full animation and sound!
        const delayMs = this._playSingleReplayEntry(clamped - 1);
        this.replayStep = clamped;
        const entry = rec.history[clamped - 1];
        this.hud.showReplayBanner(this.replayStep, total, {
            isPlaying: !this.replayPaused,
            stepSummary: this._describeReplayEntry(entry)
        });

        if (!this.replayPaused) {
            this._scheduleNextReplayTick(delayMs);
        }
    }

    stepReplay(delta) {
        if (!this.isReplaying || !this.lastGameRecord) return;
        const target = this.replayStep + delta;
        if (target < 0 || target > this.lastGameRecord.history.length) return;
        this.seekReplayStep(target, { pause: true });
    }

    toggleReplayPlayPause() {
        if (!this.isReplaying || !this.lastGameRecord) return;
        const total = this.lastGameRecord.history.length;
        if (this.replayPaused) {
            this.replayPaused = false;
            // If already at the end of the replay, restart cleanly from turn 0!
            if (this.replayStep >= total) {
                this.seekReplayStep(0, { pause: false });
                return;
            }
            this.hud.showReplayBanner(this.replayStep, total, {
                isPlaying: true,
                stepSummary: this.replayStep > 0 ? this._describeReplayEntry(this.lastGameRecord.history[this.replayStep - 1]) : ''
            });
            this._scheduleNextReplayTick(350);
        } else {
            this.replayPaused = true;
            clearTimeout(this._replayTimer);
            this._replayTimer = null;
            this.hud.showReplayBanner(this.replayStep, total, {
                isPlaying: false,
                stepSummary: this.replayStep > 0 ? this._describeReplayEntry(this.lastGameRecord.history[this.replayStep - 1]) : 'Paused'
            });
        }
    }

    stopReplay(showSummary = true) {
        clearTimeout(this._replayTimer);
        this._replayTimer = null;
        this._clearPendingAudio();
        if (!this.isReplaying) return;
        this.isReplaying = false;
        this.replayPaused = false;
        this.viz.cancelAnimations();
        if (showSummary && this.lastGameRecord) {
            this.hud.showEndBanner(
                this.lastGameRecord.outcomeType,
                this.lastGameRecord.outcomeTitle,
                this.lastGameRecord.outcomeSub
            );
        }
    }

    changeMap(mapName) {
        if (!MAP_DATA[mapName]) return;
        this.currentMapName = mapName;
        // Preserve user's active visual/game preferences when switching maps
        const prevTheme = this.viz.caveGraph ? this.viz.caveGraph.currentThemeKey : 'desert';
        const prevDifficulty = this.viz.difficulty ? this.viz.difficulty.getMode() : 'normal';
        const prevAutoZoom = this.viz.autoZoom;
        const prevNodeScale = this.viz.caveGraph ? this.viz.caveGraph.nodeScale : 1.5;

        // Dispose previous WumpusViz cleanly (stops old RAF loop & listeners so no ghost highlights/hints!)
        if (this.viz && this.viz.dispose) {
            this.viz.dispose();
        }

        const canvas = document.getElementById('c');
        this.viz = new WumpusViz(canvas, {
            mapData: MAP_DATA[this.currentMapName],
            onNodeSelected: (roomId, meta) => this.handleNodeSelected(roomId, meta)
        });
        this.viz.setOffscreenIndicatorCallback((inds) => {
            this.hud.updateFirstPersonOffscreen(inds, (angle) => this.viz.faceFirstPersonAngle(angle));
        });
        this.viz.setTheme(prevTheme);
        this.viz.setDifficultyMode(prevDifficulty);
        this.viz.setAutoZoom(prevAutoZoom);
        this.viz.setNodeScale(prevNodeScale);
        this.hud.setFirstPersonVisible(prevTheme === 'cave');
        this.startNewGame();
    }

    /**
     * In Orbital Hardest mode, non-adjacent rooms are hidden by fog of war.
     * Show 3 numbered multiple-choice guess buttons in the shoot bar for steps 2-5
     * (mixing real passages with decoys so mistakes are possible, just like First-Person & text mode).
     */
    _updateOrbitalHardShootChoices() {
        if (!this.hud || !this.viz || !this.game) return;
        const isHard = this.viz.difficulty && this.viz.difficulty.getMode() === 'hardest';
        const targets = this.hud.shootTargets || [];
        if (!isHard || this.viz.isFirstPerson || this.hud.currentMode !== 'shoot' || targets.length < 1 || targets.length >= 5) {
            this.hud.setHardShootChoices([]);
            return;
        }

        const rooms = MAP_DATA[this.currentMapName].rooms;
        const lastRoom = targets[targets.length - 1];
        const prevRoom = targets.length >= 2 ? targets[targets.length - 2] : this.game.hunter;
        const roomData = rooms[lastRoom];
        if (!roomData) {
            this.hud.setHardShootChoices([]);
            return;
        }

        const realPassages = [...new Set([...roomData.outs, ...roomData.ins])].filter(r => r !== prevRoom);
        const chosen = [];
        if (realPassages.length > 0) chosen.push(realPassages[0]);
        if (realPassages.length > 1) chosen.push(realPassages[1]);

        let seedVal = (lastRoom * 7 + targets.length * 13) % 20 + 1;
        while (chosen.length < 3) {
            if (seedVal !== lastRoom && seedVal !== prevRoom && !chosen.includes(seedVal)) {
                chosen.push(seedVal);
            }
            seedVal = (seedVal % 20) + 1;
        }
        chosen.sort((a, b) => ((a * 17 + lastRoom) % 23) - ((b * 17 + lastRoom) % 23));

        this.hud.setHardShootChoices(chosen, (roomId) => this.handleNodeSelected(roomId));
    }

    syncState() {
        const status = this.game.getStatus();
        this.terminal.printStatus(status);
        this.viz.updateState(status);
        this.viz.focusOnRoom(status.hunter, false);
        this.hud.updateStats(status);
    }

    handleNodeSelected(roomId, meta = {}) {
        if (this.isReplaying) return;
        if (meta && meta.viewOnly) {
            this.sfx.playBonk();
            this.terminal.print(`Room ${roomId} is view-only from here (you can shoot through it, but cannot move there).`);
            return;
        }
        if (this.game.status !== GameStatus.PLAYING) {
            this.terminal.print('Game is over. Click "New Game" to play again.');
            return;
        }
        if (this.tutorial && !this.tutorial.allowNodeClick(roomId)) {
            return;
        }

        if (this.hud.currentMode === 'move') {
            this.executeMove(roomId);
            if (this.tutorial) this.tutorial.onActionCompleted('node', roomId);
        } else {
            // Shoot mode: add to arrow flight path (max 5 rooms)
            if (this.hud.shootTargets.length >= 5) {
                this.terminal.print('Maximum 5 rooms selected — click Fire! or Clear.');
                return;
            }
            this.hud.addShootTarget(roomId);
            this.terminal.print(`Aim target added: Room ${roomId}`);
            if (this.tutorial) this.tutorial.onActionCompleted('aim', roomId);
        }
    }

    handleCommand(rawText, options = {}) {
        if (this.tutorial && this.tutorial.active) {
            this.hud.setSpeechStatus('Click the highlighted item to advance the tutorial!', { isError: true, duration: 2500 });
            return;
        }
        const fromSpeech = Boolean(options.fromSpeech);
        const cmd = CommandParser.parse(rawText, this.context);
        if (this.isReplaying && (!cmd || cmd.type !== 'RESTART')) {
            return;
        }
        if (!cmd) {
            if (fromSpeech) {
                this.hud.setSpeechStatus(`Didn't understand: "${rawText}"`, { isError: true, duration: 6000 });
                this.terminal.print(`❓ Didn't understand speech: "${rawText}". Try "move 14", "shoot 5, 6", or "help".`, 'warning-line');
            }
            return;
        }

        if (cmd.type === 'SELECT_MOVE') {
            this.hud.setMode('move');
            this.context.waitingFor = 'move_room';
            this.terminal.print('Where to? (Enter room number or tap on 3D node)');
        } else if (cmd.type === 'SELECT_SHOOT') {
            this.hud.setMode('shoot');
            this.context.waitingFor = 'shoot_rooms';
            this.terminal.print('Enter room numbers for arrow flight (up to 5 separated by commas), or tap 3D nodes:');
        } else if (cmd.type === 'MOVE') {
            this.executeMove(cmd.room);
        } else if (cmd.type === 'SHOOT') {
            this.executeShoot(cmd.rooms);
        } else if (cmd.type === 'HELP') {
            this.terminal.printHelp();
        } else if (cmd.type === 'RESTART') {
            this.startNewGame();
        } else {
            if (fromSpeech) {
                this.hud.setSpeechStatus(`Didn't understand: "${rawText}" — try "move <room>" or "shoot <rooms>"`, { isError: true, duration: 6500 });
                this.terminal.print(`❓ Didn't understand speech: "${rawText}". Try saying "move 14", "shoot 5, 6", or "help".`, 'warning-line');
            } else {
                this.terminal.print(`Command not recognized: "${rawText}". Type 'help' for instructions.`);
            }
        }
    }

    _playSenseEffects(status, startDelayMs = 420) {
        if (!status) return;
        const skipVoice = this.isReplaying;
        let delay = startDelayMs;
        if (status.nearPit) {
            this._scheduleAudio(() => this.sfx.playSenseDraft(), delay);
            if (!skipVoice) this._scheduleAudio(() => this.sfx.playWarningClip('draft'), delay + 900);
            delay += skipVoice ? 750 : 2100;
        }
        if (status.nearBats) {
            this._scheduleAudio(() => this.sfx.playSenseBats(), delay);
            if (!skipVoice) this._scheduleAudio(() => this.sfx.playWarningClip('bats'), delay + 420);
            delay += skipVoice ? 650 : 1500;
        }
        if (status.nearWumpus) {
            this._scheduleAudio(() => this.sfx.playSenseWumpus(), delay);
            if (!skipVoice) this._scheduleAudio(() => this.sfx.playWarningClip('wumpus'), delay + 520);
        }
    }

    executeMove(targetRoom, options = {}) {
        if (!options.fromReplay && this.isReplaying) return;
        if (this.game.status !== GameStatus.PLAYING) {
            this.terminal.print('Game is over. Click "New Game" to play again.');
            return;
        }

        const res = this.game.move(targetRoom);

        if (res.result === ActionResult.NOT_AN_EXIT) {
            this.sfx.playBonk();
            this.terminal.print("BONK! That's not a possible move.");
            return;
        }

        if (!options.fromReplay) {
            this._dismissIntroHelpIfNeeded();
        }
        this._clearPendingAudio();

        // Play footsteps immediately as player begins moving
        this.sfx.playMove();

        const playMoveOutcomeSfx = () => {
            if (res.result === ActionResult.MET_WUMPUS) {
                this.sfx.playWumpusEat();
            } else if (res.result === ActionResult.FELL_IN_PIT) {
                this.sfx.playPit();
            } else if (res.result === ActionResult.EXHAUSTED) {
                this.sfx.playSadGameOver();
            } else if (res.result === ActionResult.MOVE_SUCCESSFUL) {
                this._playSenseEffects(this.game.getStatus(), 180);
            }
        };

        // Animate move along path and zoom to destination, then trigger outcome event animation + synced audio!
        if (res.batsInvolved && !this.viz.isFirstPerson && res.path && res.path.length >= 3) {
            const batRoom = res.path[1];
            const dropRoom = res.finalRoom;
            const batIndex = Math.max(0, this.game.bats.indexOf(batRoom));
            // Walk player into the bat room first, then have THAT exact bat carry them to dropRoom and fly home!
            this.viz.animatePlayerMove([res.path[0], batRoom], () => {
                this.sfx.playBats();
                this.viz.focusOnRoom(dropRoom, true);
                this.viz.playEventAnimation('bat_snatch', {
                    batIndex,
                    batRoom,
                    dropRoom,
                    onComplete: () => {
                        this.viz.updateState(this.game.getStatus());
                        if (res.result === ActionResult.FELL_IN_PIT) {
                            this.viz.playEventAnimation('pit_fall');
                        } else if (res.result === ActionResult.MET_WUMPUS) {
                            this.viz.playEventAnimation('wumpus_eat');
                        }
                        playMoveOutcomeSfx();
                    }
                });
            });
        } else {
            this.viz.animatePlayerMove(res.path, () => {
                this.viz.updateState(this.game.getStatus());
                this.viz.focusOnRoom(res.finalRoom, true);
                if (res.batsInvolved) {
                    this.sfx.playBats();
                }
                if (res.result === ActionResult.FELL_IN_PIT) {
                    this.viz.playEventAnimation('pit_fall');
                    playMoveOutcomeSfx();
                } else if (res.result === ActionResult.MET_WUMPUS) {
                    this.viz.playEventAnimation('wumpus_eat');
                    playMoveOutcomeSfx();
                } else if (res.batsInvolved) {
                    this.viz.playEventAnimation('bat_snatch');
                    if (res.result === ActionResult.MOVE_SUCCESSFUL) {
                        this._playSenseEffects(this.game.getStatus(), 1100);
                    }
                } else {
                    playMoveOutcomeSfx();
                }
            });
        }

        if (res.batsInvolved) {
            this.terminal.print('ZAP -- Super Bat snatch! Elsewhereville for you!', 'warning-line');
        }

        if (res.result === ActionResult.MET_WUMPUS) {
            this.terminal.printResult('TSK TSK TSK - Wumpus got you! HA HA HA - You lose!');
            if (!options.fromReplay) {
                this._saveLastGameRecord('GAME OVER 💀', 'The Wumpus got you!', 'lose');
            }
        } else if (res.result === ActionResult.FELL_IN_PIT) {
            this.terminal.printResult('YYYIIIIEEEE . . . Fell in a pit. HA HA HA - You lose!');
            if (!options.fromReplay) {
                this._saveLastGameRecord('GAME OVER 💀', 'You fell into a bottomless pit.', 'lose');
            }
        } else if (res.result === ActionResult.EXHAUSTED) {
            this.terminal.printResult('OOF! You collapse from exhaustion. HA HA HA - You lose!');
            if (!options.fromReplay) {
                this._saveLastGameRecord('GAME OVER 💀', 'Collapsed from exhaustion (100 moves).', 'lose');
            }
        } else if (res.result === ActionResult.MOVE_SUCCESSFUL) {
            const st = this.game.getStatus();
            if (!options.fromReplay && this.viz.difficulty.getMode() === 'hardest') {
                // Hard mode: clear old text every turn so players can't review history in the log
                this.terminal.clear();
            }
            this.terminal.printStatus(st);
        }

        this.hud.updateStats(this.game.getStatus());
        this.context.waitingFor = 'action';
        return res;
    }

    executeShoot(roomList, options = {}) {
        if (!options.fromReplay && this.isReplaying) return;
        if (this.game.status !== GameStatus.PLAYING) {
            this.terminal.print('Game is over. Click "New Game" to play again.');
            return;
        }

        const res = this.game.shoot(roomList);

        if (res.result === ActionResult.TOO_CROOKED) {
            this.sfx.playBonk();
            this.terminal.print("Arrows aren't that crooked - try another room.");
            return;
        }

        if (!options.fromReplay) {
            this._dismissIntroHelpIfNeeded();
        }
        this._clearPendingAudio();

        // Print shoot path cleanly before outcome text (with red-highlighted deflected rooms in Replay / Cheat Mode / Game Over)
        const aimedRooms = roomList.map(Number).filter(r => !isNaN(r) && r > 0);
        const aimedStr = aimedRooms.join(', ');
        const actualRooms = (res.flightPath && res.flightPath.length > 1) ? res.flightPath.slice(1) : [];
        const actualStr = actualRooms.join(', ');
        const showActualPath = options.fromReplay
            || this.viz.difficulty.getMode() === 'tutorial'
            || this.game.status !== GameStatus.PLAYING;
        const prefix = options.fromReplay ? '🔁 Shoot' : '🏹 Shoot';
        if (showActualPath && actualRooms.length > 0 && actualStr !== aimedStr) {
            const highlightedActual = actualRooms
                .map((r, i) => (r !== aimedRooms[i]
                    ? `<span style="color:#ff5252;font-weight:700;">${r}</span>`
                    : String(r)))
                .join(', ');
            this.terminal.print(`${prefix} → aimed [${aimedStr}] (arrow flew → [${highlightedActual}])`, 'user-command');
        } else {
            this.terminal.print(`${prefix} → [${aimedStr}]`, 'user-command');
        }

        // Play bow twang + arrow swish right as the shot launches
        this.sfx.playShoot();

        // Trigger outcome animation + synced sound effects right when the arrow arrives!
        const onArrowArrived = () => {
            this.viz.updateState(this.game.getStatus());
            if (res.result === ActionResult.WUMPUS_KILLED) {
                this.viz.playEventAnimation('wumpus_killed');
                // Sync death roar with arrow impact, fireworks crackle + fanfare with fireworks burst!
                this._scheduleAudio(() => this.sfx.playWumpusKilled(), this.viz.isFirstPerson ? 420 : 120);
                this._scheduleAudio(() => this.sfx.playFireworksBurst(), this.viz.isFirstPerson ? 1480 : 1300);
                this._scheduleAudio(() => this.sfx.playVictoryFanfare(), this.viz.isFirstPerson ? 1620 : 1420);
                if (!options.fromReplay) {
                    this._scheduleAudio(() => this.sfx.playWarningClip('woohoo'), this.viz.isFirstPerson ? 2950 : 2750);
                }
            } else if (res.result === ActionResult.SHOT_SELF) {
                this.viz.playEventAnimation('shot_self');
                this._scheduleAudio(() => this.sfx.playShotSelf(), 480);
                if (!options.fromReplay) {
                    this._scheduleAudio(() => this.sfx.playWarningClip('shouldHaveKnown'), 1650);
                }
            } else if (res.result === ActionResult.KILLED_BY_GROGGY_WUMPUS) {
                this.viz.playEventAnimation('wumpus_eat');
                this.sfx.playWumpusEat();
            } else if (res.result === ActionResult.OUT_OF_ARROWS) {
                this.sfx.playSadGameOver();
            } else if (res.result === ActionResult.WUMPUS_MISSED) {
                this._playSenseEffects(this.game.getStatus(), 220);
            }
        };

        if (res.flightPath && res.flightPath.length > 1) {
            this.viz.animateArrowShoot(res.flightPath, onArrowArrived);
        } else {
            onArrowArrived();
        }

        if (res.result === ActionResult.WUMPUS_KILLED) {
            this.terminal.printResult(`AHA! You got the wumpus!\nHEE HEE HEE - The wumpus'll getcha next time!!\nYou got a score of ${res.score}`, true);
            if (!options.fromReplay) {
                this._saveLastGameRecord('YOU WIN! 🎉', `Wumpus slain! Score: ${res.score}`, 'win');
            }
        } else if (res.result === ActionResult.SHOT_SELF) {
            this.terminal.printResult('LOOK OUT! Thunk! You shot yourself! HA HA HA - You lose!');
            if (!options.fromReplay) {
                this._saveLastGameRecord('GAME OVER 💀', 'You shot yourself with your own arrow!', 'lose');
            }
        } else if (res.result === ActionResult.KILLED_BY_GROGGY_WUMPUS) {
            this.terminal.printResult('CLANG! Missed and a groggy wumpus just ate you! HA HA HA - You lose!');
            if (!options.fromReplay) {
                this._saveLastGameRecord('GAME OVER 💀', 'A groggy Wumpus woke up and ate you!', 'lose');
            }
        } else if (res.result === ActionResult.OUT_OF_ARROWS) {
            this.terminal.printResult('WHIZZ! Oh no! Out of arrows. At night the ice weasels come for you... HA HA HA - You lose!');
            if (!options.fromReplay) {
                this._saveLastGameRecord('GAME OVER 💀', 'Out of arrows!', 'lose');
            }
        } else if (res.result === ActionResult.WUMPUS_MISSED) {
            const st = this.game.getStatus();
            if (!options.fromReplay && this.viz.difficulty.getMode() === 'hardest') {
                this.terminal.clear();
            }
            this.terminal.print("SWISH! The wumpus didn't like that. He may have moved to a quieter room.");
            this.terminal.printStatus(st);
        }

        this.hud.updateStats(this.game.getStatus());
        this.hud.setMode('move');
        this.context.waitingFor = 'action';
        return res;
    }
}

// Bootstrap app when DOM is ready
function initApp() {
    if (!window.app) {
        window.app = new App();
    }
}

if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}

