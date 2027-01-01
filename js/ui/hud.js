/**
 * Floating HUD & Mobile Controls for 3D Cave
 */
export class HUD {
    constructor(containerEl, options = {}) {
        this.container = containerEl;
        this.onActionChange = options.onActionChange || (() => {});
        this.onShootFired = options.onShootFired || (() => {});
        this.onMicToggle = options.onMicToggle || (() => {});
        this.onDifficultyChange = options.onDifficultyChange || (() => {});
        this.onThemeChange = options.onThemeChange || (() => {});
        this.onNodeScaleChange = options.onNodeScaleChange || (() => {});
        this.onAutoZoomToggle = options.onAutoZoomToggle || (() => {});
        this.onSttEngineChange = options.onSttEngineChange || (() => {});
        this.onMicDeviceChange = options.onMicDeviceChange || (() => {});
        this.onAutoListenToggle = options.onAutoListenToggle || (() => {});
        this.onMapChange = options.onMapChange || (() => {});
        this.onNewGame = options.onNewGame || (() => {});
        this.onToggleView = options.onToggleView || (() => {});
        this.onVolumeChange = options.onVolumeChange || (() => {});
        this.onReplay = options.onReplay || (() => {});
        this.onStopReplay = options.onStopReplay || (() => {});
        this.onReplayStep = options.onReplayStep || (() => {});
        this.onReplaySeek = options.onReplaySeek || (() => {});
        this.onReplayTogglePlay = options.onReplayTogglePlay || (() => {});
        this.onFirstPersonRotate = options.onFirstPersonRotate || (() => {});
        this.onFirstPersonSnap = options.onFirstPersonSnap || (() => {});
        this.onShootPathChanged = options.onShootPathChanged || (() => {});
        this.onStartFromModal = options.onStartFromModal || (() => {});
        this.onStartTutorial = options.onStartTutorial || (() => {});
        this.onExitTutorial = options.onExitTutorial || (() => {});

        this.currentMode = 'move'; // 'move' or 'shoot'
        this.autoZoom = true;
        this.autoListen = false;
        this.volumeLevel = 'med';
        this.shootTargets = [];

        this._render();
        this._bindEvents();
    }

    _render() {
        this.container.innerHTML = `
            <div class="hud-top-bar">
                <div class="hud-stats">
                    <span class="hud-badge arrows-badge" id="hud-arrows">🏹 5</span>
                    <span class="hud-badge moves-badge" id="hud-moves">Moves: 0</span>
                    <div class="hud-sensory-badges" id="hud-sensory">
                        <span class="sense-pill draft-pill" id="pill-draft" style="display:none;">💨 Draft</span>
                        <span class="sense-pill bats-pill" id="pill-bats" style="display:none;">🦇 Bats</span>
                        <span class="sense-pill smell-pill" id="pill-smell" style="display:none;">🦨 Wumpus</span>
                    </div>
                    <button class="btn btn-menu-toggle" id="btn-menu-toggle" title="Show/Hide Settings">⚙️ Menu</button>
                </div>
                <div class="hud-settings" id="hud-settings">
                    <select id="hud-theme" class="hud-select" title="Cave Visual Theme">
                        <option value="christmas">Theme: Christmas</option>
                        <option value="solid_green">Theme: Forest</option>
                        <option value="lava">Theme: Lava World</option>
                        <option value="obsidian">Theme: Obsidian Basalt</option>
                        <option value="desert" selected>Theme: Desert</option>
                        <option value="cave">Theme: Cave</option>
                        <option value="flatland">Theme: Flatland</option>
                        <option value="wireframe_crystal">Theme: Neon Crystal (Translucent)</option>
                        <option value="deep_space">Theme: Deep Space (Open)</option>
                    </select>
                    <select id="hud-difficulty" class="hud-select" title="Difficulty / Fog of War">
                        <option value="normal" selected>Normal</option>
                        <option value="hardest">Hardest (Classic)</option>
                        <option value="tutorial">Cheat Mode</option>
                    </select>
                    <select id="hud-map" class="hud-select" title="Cave Map">
                        <option value="standard" selected>Dodecahedron</option>
                        <option value="waterslide">Waterslide</option>
                        <option value="mobius">Möbius</option>
                        <option value="risk">Risk</option>
                    </select>
                    <button class="btn btn-zoom active" id="btn-auto-zoom" title="Toggle camera auto-zoom on move">Zoom: ON</button>
                    <label class="hud-slider-wrap" title="Adjust node &amp; number size">
                        <span>Size</span>
                        <input type="range" id="hud-node-size" min="0.9" max="2.1" step="0.05" value="1.5">
                    </label>
                </div>
            </div>

            <!-- Startup Modal Popup (New Game, Difficulty, Interactive Tutorial) -->
            <div class="startup-modal-backdrop" id="startup-modal" style="display:flex;">
                <div class="startup-modal">
                    <h2 class="startup-title">🏹 Hunt the Wumpus</h2>
                    <p class="startup-subtitle">Track the beast through a 3D cavern using clicks, text, or voice.</p>
                    <div class="startup-section">
                        <label class="startup-label" for="startup-difficulty">Choose Difficulty</label>
                        <select id="startup-difficulty" class="startup-select">
                            <option value="normal" selected>Normal — Explored rooms &amp; clues stay visible</option>
                            <option value="hardest">Hardest (Classic) — Strict fog of war &amp; no log history</option>
                            <option value="tutorial">Cheat Mode — Full map &amp; all hazards revealed</option>
                        </select>
                    </div>
                    <div class="startup-actions">
                        <button class="btn btn-startup-play" id="btn-startup-new">▶ New Game</button>
                        <button class="btn btn-startup-tutorial" id="btn-startup-tutorial">🎓 Play Tutorial</button>
                    </div>
                </div>
            </div>

            <!-- Guided Interactive Tutorial Banner -->
            <div class="hud-tutorial-banner" id="hud-tutorial-banner" style="display:none;">
                <div class="tutorial-banner-body">
                    <span class="tutorial-step-pill" id="tutorial-step-pill">Step 1 / 9</span>
                    <span class="tutorial-text" id="tutorial-text"></span>
                </div>
                <button class="btn btn-clear btn-tutorial-exit" id="btn-tutorial-exit">Exit Tutorial</button>
            </div>

            <!-- Non-blocking Vignette & End-of-Game / Replay Banner (still allows inspecting the 3D board) -->
            <div class="viz-vignette" id="viz-vignette" style="display:none;"></div>
            <div class="hud-end-banner" id="hud-end-banner" style="display:none;">
                <div class="end-banner-text">
                    <span class="end-banner-title" id="end-banner-title">GAME OVER</span>
                    <span class="end-banner-sub" id="end-banner-sub"></span>
                </div>
                <div class="replay-scrubber-bar" id="replay-scrubber-bar" style="display:none;">
                    <button class="btn btn-replay-nav" id="btn-replay-prev" title="Previous Move" aria-label="Previous Move">
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="2.5" y="3" width="2.2" height="10" rx="0.5"/><polygon points="13.5,3 5.8,8 13.5,13"/></svg>
                    </button>
                    <button class="btn btn-replay-nav" id="btn-replay-play" title="Pause / Play" aria-label="Pause or Play">
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="3" width="3" height="10" rx="0.6"/><rect x="9.5" y="3" width="3" height="10" rx="0.6"/></svg>
                    </button>
                    <button class="btn btn-replay-nav" id="btn-replay-next" title="Next Move" aria-label="Next Move">
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><polygon points="2.5,3 10.2,8 2.5,13"/><rect x="11.3" y="3" width="2.2" height="10" rx="0.5"/></svg>
                    </button>
                    <input type="range" class="replay-slider" id="replay-slider" min="0" max="1" step="1" value="0" title="Scrub to specific move">
                </div>
                <div class="end-banner-actions">
                    <button class="btn btn-replay" id="btn-replay">🔁 Replay</button>
                    <button class="btn btn-restart" id="btn-banner-new">New Game</button>
                    <button class="btn btn-clear" id="btn-banner-hide" title="Hide banner to inspect board">✕</button>
                </div>
            </div>

            <!-- First-Person Off-Screen Numbered Tunnel Indicators -->
            <div class="hud-fp-offscreen" id="hud-fp-offscreen" style="display:none;">
                <div class="fp-offscreen-col fp-offscreen-left" id="fp-offscreen-left"></div>
                <div class="fp-offscreen-col fp-offscreen-right" id="fp-offscreen-right"></div>
            </div>

            <!-- Bottom-docked stack: FP rotation controls + Shoot bar + Main bottom bar -->
            <div class="hud-bottom-stack">
                <!-- First-Person Cave Rotation Controls (Visible only in secret Cave theme) -->
                <div class="hud-fp-bar" id="hud-fp-bar" style="display:none;">
                    <button class="btn btn-fp-turn" id="btn-fp-left" title="Turn Left">↺ Left</button>
                    <button class="btn btn-fp-turn" id="btn-fp-around" title="Turn Around (180°)">🔄 Turn Around</button>
                    <button class="btn btn-fp-turn" id="btn-fp-right" title="Turn Right">↻ Right</button>
                </div>

                <!-- Shoot Path Bar (Visible when in Shoot mode) -->
                <div class="hud-shoot-bar" id="hud-shoot-bar" style="display:none;">
                    <span class="shoot-label">Aim Arrow (up to 5 rooms):</span>
                    <span class="shoot-path-list" id="shoot-path-list">None</span>
                    <div class="hud-hard-shoot-choices" id="hud-hard-shoot-choices" style="display:none;"></div>
                    <button class="btn btn-fire" id="btn-fire-arrow" disabled>Fire! 🏹</button>
                    <button class="btn btn-clear" id="btn-clear-path">Clear</button>
                </div>

                <div class="hud-bottom-bar">
                <div class="hud-actions">
                    <button class="btn btn-mode active" id="btn-mode-move">Move</button>
                    <button class="btn btn-mode" id="btn-mode-shoot">Shoot</button>
                </div>

                <div class="hud-speech hud-extra-control">
                    <button class="btn btn-mic" id="btn-mic" title="Voice Command">
                        <span class="mic-icon">🎙️</span>
                        <span class="mic-label" id="mic-label">Speak</span>
                    </button>
                    <button class="btn btn-auto-listen" id="btn-auto-listen" title="Continuously listen after pressing Speak once">Auto: OFF</button>
                    <select id="hud-stt-engine" class="hud-select" title="Speech Recognition Engine">
                        <option value="web_speech" selected>Web Speech (Default)</option>
                        <option value="whisper_offline">Local Whisper (~39MB)</option>
                    </select>
                    <select id="hud-mic-select" class="hud-select" title="Select Microphone (for Local Whisper)">
                        <option value="">Mic: Default</option>
                    </select>
                </div>

                <div class="hud-speech-feedback" id="hud-speech-feedback" style="display:none;">
                    <span class="hud-speech-status" id="speech-status"></span>
                </div>

                <div class="hud-system hud-extra-control">
                    <select id="hud-volume" class="hud-select hud-volume-select" title="Sound Effects Volume">
                        <option value="high">🔊 High</option>
                        <option value="med" selected>🔉 Med</option>
                        <option value="low">🔈 Low</option>
                        <option value="mute">🔇 Mute</option>
                    </select>
                    <button class="btn btn-view-toggle" id="btn-view-toggle">Terminal ⌨️</button>
                    <button class="btn btn-tutorial-hud" id="btn-hud-tutorial" title="Play Interactive Guided Tutorial">🎓 Tutorial</button>
                    <button class="btn btn-restart" id="btn-restart" title="New Game">New Game</button>
                </div>
            </div>
            </div>
        `;
    }

    _bindEvents() {
        const btnMove = this.container.querySelector('#btn-mode-move');
        const btnShoot = this.container.querySelector('#btn-mode-shoot');
        const btnMic = this.container.querySelector('#btn-mic');
        const btnFire = this.container.querySelector('#btn-fire-arrow');
        const btnClear = this.container.querySelector('#btn-clear-path');
        const diffSelect = this.container.querySelector('#hud-difficulty');
        const themeSelect = this.container.querySelector('#hud-theme');
        const mapSelect = this.container.querySelector('#hud-map');
        const btnZoom = this.container.querySelector('#btn-auto-zoom');
        const btnRestart = this.container.querySelector('#btn-restart');
        const btnToggleView = this.container.querySelector('#btn-view-toggle');

        if (btnZoom) {
            btnZoom.addEventListener('click', () => {
                this.autoZoom = !this.autoZoom;
                if (this.autoZoom) {
                    btnZoom.classList.add('active');
                    btnZoom.textContent = 'Zoom: ON';
                } else {
                    btnZoom.classList.remove('active');
                    btnZoom.textContent = 'Zoom: OFF';
                }
                this.onAutoZoomToggle(this.autoZoom);
            });
        }

        if (themeSelect) {
            themeSelect.addEventListener('change', (e) => {
                this.onThemeChange(e.target.value);
            });
        }

        const sizeSlider = this.container.querySelector('#hud-node-size');
        if (sizeSlider) {
            sizeSlider.addEventListener('input', (e) => {
                this.onNodeScaleChange(parseFloat(e.target.value));
            });
        }

        const btnMenu = this.container.querySelector('#btn-menu-toggle');
        if (btnMenu) {
            btnMenu.addEventListener('click', () => {
                const open = this.container.classList.toggle('controls-expanded');
                btnMenu.textContent = open ? '✕ Hide' : '⚙️ Menu';
            });
        }

        btnMove.addEventListener('click', () => {
            this.setMode('move');
        });

        btnShoot.addEventListener('click', () => {
            this.setMode('shoot');
        });

        btnMic.addEventListener('click', () => {
            this.onMicToggle();
        });

        btnFire.addEventListener('click', () => {
            if (this.shootTargets.length > 0) {
                this.onShootFired([...this.shootTargets]);
                this.clearShootTargets();
            }
        });

        btnClear.addEventListener('click', () => {
            this.clearShootTargets();
        });

        const sttSelect = this.container.querySelector('#hud-stt-engine');
        if (sttSelect) {
            sttSelect.addEventListener('change', (e) => {
                this.onSttEngineChange(e.target.value);
            });
        }

        const micSelect = this.container.querySelector('#hud-mic-select');
        if (micSelect) {
            micSelect.addEventListener('change', (e) => {
                this.onMicDeviceChange(e.target.value);
            });
        }

        const btnAutoListen = this.container.querySelector('#btn-auto-listen');
        if (btnAutoListen) {
            btnAutoListen.addEventListener('click', () => {
                this.autoListen = !this.autoListen;
                btnAutoListen.classList.toggle('active', this.autoListen);
                btnAutoListen.textContent = this.autoListen ? 'Auto: ON' : 'Auto: OFF';
                this.onAutoListenToggle(this.autoListen);
            });
        }

        diffSelect.addEventListener('change', (e) => {
            this.onDifficultyChange(e.target.value);
        });

        mapSelect.addEventListener('change', (e) => {
            this.onMapChange(e.target.value);
        });

        btnRestart.addEventListener('click', () => {
            this.onNewGame();
        });

        btnToggleView.addEventListener('click', () => {
            this.onToggleView();
        });

        const volSelect = this.container.querySelector('#hud-volume');
        if (volSelect) {
            volSelect.addEventListener('change', (e) => {
                this.volumeLevel = e.target.value;
                this.onVolumeChange(this.volumeLevel);
            });
        }

        const btnReplay = this.container.querySelector('#btn-replay');
        if (btnReplay) {
            btnReplay.addEventListener('click', () => {
                if (this._isReplaying) {
                    this.onStopReplay();
                } else {
                    this.onReplay();
                }
            });
        }

        const btnReplayPrev = this.container.querySelector('#btn-replay-prev');
        const btnReplayPlay = this.container.querySelector('#btn-replay-play');
        const btnReplayNext = this.container.querySelector('#btn-replay-next');
        const replaySlider = this.container.querySelector('#replay-slider');

        if (btnReplayPrev) {
            btnReplayPrev.addEventListener('click', () => this.onReplayStep(-1));
        }
        if (btnReplayPlay) {
            btnReplayPlay.addEventListener('click', () => this.onReplayTogglePlay());
        }
        if (btnReplayNext) {
            btnReplayNext.addEventListener('click', () => this.onReplayStep(1));
        }
        if (replaySlider) {
            replaySlider.addEventListener('input', (e) => {
                this.onReplaySeek(parseInt(e.target.value, 10));
            });
        }

        const btnBannerNew = this.container.querySelector('#btn-banner-new');
        if (btnBannerNew) {
            btnBannerNew.addEventListener('click', () => {
                this.onNewGame();
            });
        }

        const btnBannerHide = this.container.querySelector('#btn-banner-hide');
        if (btnBannerHide) {
            btnBannerHide.addEventListener('click', () => {
                const banner = this.container.querySelector('#hud-end-banner');
                if (banner) banner.style.display = 'none';
            });
        }

        const btnFpLeft = this.container.querySelector('#btn-fp-left');
        const btnFpAround = this.container.querySelector('#btn-fp-around');
        const btnFpRight = this.container.querySelector('#btn-fp-right');
        if (btnFpLeft) btnFpLeft.addEventListener('click', () => this.onFirstPersonSnap(-1));
        if (btnFpAround) btnFpAround.addEventListener('click', () => this.onFirstPersonRotate(Math.PI));
        if (btnFpRight) btnFpRight.addEventListener('click', () => this.onFirstPersonSnap(1));

        const btnHudTut = this.container.querySelector('#btn-hud-tutorial');
        if (btnHudTut) {
            btnHudTut.addEventListener('click', () => {
                this.hideStartupModal();
                this.onStartTutorial();
            });
        }

        const btnStartupNew = this.container.querySelector('#btn-startup-new');
        const btnStartupTut = this.container.querySelector('#btn-startup-tutorial');
        const startupDiff = this.container.querySelector('#startup-difficulty');
        if (btnStartupNew) {
            btnStartupNew.addEventListener('click', () => {
                const diff = startupDiff ? startupDiff.value : 'normal';
                this.hideStartupModal();
                this.onStartFromModal(diff);
            });
        }
        if (btnStartupTut) {
            btnStartupTut.addEventListener('click', () => {
                this.hideStartupModal();
                this.onStartTutorial();
            });
        }

        const btnTutExit = this.container.querySelector('#btn-tutorial-exit');
        if (btnTutExit) {
            btnTutExit.addEventListener('click', () => {
                this.onExitTutorial();
            });
        }
    }

    setMode(mode) {
        this.currentMode = mode;
        const btnMove = this.container.querySelector('#btn-mode-move');
        const btnShoot = this.container.querySelector('#btn-mode-shoot');
        const shootBar = this.container.querySelector('#hud-shoot-bar');

        if (mode === 'move') {
            btnMove.classList.add('active');
            btnShoot.classList.remove('active');
            shootBar.style.display = 'none';
            this.clearShootTargets();
        } else {
            btnShoot.classList.add('active');
            btnMove.classList.remove('active');
            shootBar.style.display = 'flex';
        }
        this.onActionChange(mode);
    }

    showStartupModal() {
        const modal = this.container.querySelector('#startup-modal');
        if (modal) modal.style.display = 'flex';
    }

    hideStartupModal() {
        const modal = this.container.querySelector('#startup-modal');
        if (modal) modal.style.display = 'none';
    }

    showTutorialBanner(stepNum, totalSteps, htmlText) {
        const banner = this.container.querySelector('#hud-tutorial-banner');
        const pill = this.container.querySelector('#tutorial-step-pill');
        const text = this.container.querySelector('#tutorial-text');
        if (!banner) return;
        banner.style.display = 'flex';
        if (pill) pill.textContent = `Tutorial ${stepNum} / ${totalSteps}`;
        if (text) text.innerHTML = htmlText;
    }

    hideTutorialBanner() {
        const banner = this.container.querySelector('#hud-tutorial-banner');
        if (banner) banner.style.display = 'none';
        this.highlightButton(null);
    }

    highlightButton(selector) {
        this.container.querySelectorAll('.tutorial-highlight').forEach(el => {
            el.classList.remove('tutorial-highlight');
        });
        if (selector) {
            const el = this.container.querySelector(selector);
            if (el) el.classList.add('tutorial-highlight');
        }
    }

    setDifficultyValue(mode) {
        const diffSel = this.container.querySelector('#hud-difficulty');
        if (diffSel) diffSel.value = mode;
    }

    setVolumeValue(level) {
        this.volumeLevel = level;
        const volSel = this.container.querySelector('#hud-volume');
        if (volSel) volSel.value = level;
    }

    setHardShootChoices(roomIds, onPickRoom) {
        const wrap = this.container.querySelector('#hud-hard-shoot-choices');
        if (!wrap) return;
        if (!roomIds || roomIds.length === 0) {
            wrap.style.display = 'none';
            wrap.innerHTML = '';
            return;
        }
        wrap.style.display = 'inline-flex';
        wrap.innerHTML = '<span class="hard-choice-label">Next guess:</span>';
        for (const id of roomIds) {
            const btn = document.createElement('button');
            btn.className = 'btn btn-hard-choice';
            btn.textContent = String(id);
            btn.title = `Aim next step at Room ${id}`;
            btn.addEventListener('click', () => {
                if (onPickRoom) onPickRoom(id);
            });
            wrap.appendChild(btn);
        }
    }

    setFirstPersonVisible(visible) {
        const bar = this.container.querySelector('#hud-fp-bar');
        if (bar) bar.style.display = visible ? 'flex' : 'none';
        const off = this.container.querySelector('#hud-fp-offscreen');
        if (off) {
            off.style.display = visible ? 'flex' : 'none';
            if (!visible) {
                const l = off.querySelector('#fp-offscreen-left');
                const r = off.querySelector('#fp-offscreen-right');
                if (l) l.innerHTML = '';
                if (r) r.innerHTML = '';
            }
        }
    }

    updateFirstPersonOffscreen(indicators, onSelectAngle) {
        const leftCol = this.container.querySelector('#fp-offscreen-left');
        const rightCol = this.container.querySelector('#fp-offscreen-right');
        if (!leftCol || !rightCol) return;
        leftCol.innerHTML = '';
        rightCol.innerHTML = '';

        for (const item of indicators) {
            const btn = document.createElement('button');
            btn.className = `fp-offscreen-badge${item.isViewOnly ? ' view-only' : ''}`;
            btn.title = item.isViewOnly
                ? `Room ${item.roomId} (View Only — click to look)`
                : `Turn toward Room ${item.roomId}`;
            btn.textContent = item.side === 'left' ? `◀ ${item.roomId}` : `${item.roomId} ▶`;
            btn.addEventListener('click', () => {
                if (onSelectAngle) onSelectAngle(item.angle);
            });
            if (item.side === 'left') leftCol.appendChild(btn);
            else rightCol.appendChild(btn);
        }
    }

    addShootTarget(roomId) {
        if (this.shootTargets.length < 5) {
            this.shootTargets.push(roomId);
            this._updateShootPathDisplay();
            this.onShootPathChanged([...this.shootTargets]);
        }
    }

    clearShootTargets() {
        this.shootTargets = [];
        this._updateShootPathDisplay();
        this.onShootPathChanged([]);
    }

    _updateShootPathDisplay() {
        const pathEl = this.container.querySelector('#shoot-path-list');
        const fireBtn = this.container.querySelector('#btn-fire-arrow');

        if (this.shootTargets.length === 0) {
            pathEl.textContent = 'Tap adjacent rooms to aim';
            fireBtn.disabled = true;
        } else {
            pathEl.innerHTML = this.shootTargets.map(r => `<span class="path-chip">${r}</span>`).join(' ➔ ');
            fireBtn.disabled = false;
        }
    }

    updateStats(status) {
        const arrowsEl = this.container.querySelector('#hud-arrows');
        const movesEl = this.container.querySelector('#hud-moves');
        if (arrowsEl) arrowsEl.textContent = `🏹 ${status.arrows}`;
        if (movesEl) movesEl.textContent = `Moves: ${status.moves}`;

        this.container.querySelector('#pill-draft').style.display = status.nearPit ? 'inline-flex' : 'none';
        this.container.querySelector('#pill-bats').style.display = status.nearBats ? 'inline-flex' : 'none';
        this.container.querySelector('#pill-smell').style.display = status.nearWumpus ? 'inline-flex' : 'none';
    }

    setMicrophones(devices) {
        const micSelect = this.container.querySelector('#hud-mic-select');
        if (!micSelect) return;
        const currentVal = micSelect.value;
        micSelect.innerHTML = '<option value="">Mic: Default</option>';
        devices.forEach((d, idx) => {
            const opt = document.createElement('option');
            opt.value = d.deviceId;
            opt.textContent = d.label || `Microphone ${idx + 1}`;
            micSelect.appendChild(opt);
        });
        if (Array.from(micSelect.options).some(o => o.value === currentVal)) {
            micSelect.value = currentVal;
        }
    }

    setListening(isListening) {
        const btnMic = this.container.querySelector('#btn-mic');
        const label = this.container.querySelector('#mic-label');
        if (isListening) {
            btnMic.classList.add('listening');
            label.textContent = 'Stop';
        } else {
            btnMic.classList.remove('listening');
            label.textContent = 'Speak';
        }
    }

    showEndBanner(type, title, subtitle = '') {
        this._isReplaying = false;
        const vignette = this.container.querySelector('#viz-vignette');
        const banner = this.container.querySelector('#hud-end-banner');
        const titleEl = this.container.querySelector('#end-banner-title');
        const subEl = this.container.querySelector('#end-banner-sub');
        const replayBtn = this.container.querySelector('#btn-replay');
        const scrubber = this.container.querySelector('#replay-scrubber-bar');
        if (!banner || !vignette) return;

        if (scrubber) scrubber.style.display = 'none';
        vignette.className = `viz-vignette ${type === 'win' ? 'win' : 'lose'}`;
        vignette.style.display = 'block';
        banner.className = `hud-end-banner ${type === 'win' ? 'win' : 'lose'}`;
        banner.style.display = 'flex';
        titleEl.textContent = title;
        subEl.textContent = subtitle;
        if (replayBtn) {
            replayBtn.style.display = 'inline-flex';
            replayBtn.textContent = '🔁 Replay';
        }
    }

    showReplayBanner(step, total, opts = {}) {
        this._isReplaying = true;
        const isPlaying = opts.isPlaying !== undefined ? Boolean(opts.isPlaying) : true;
        const stepSummary = opts.stepSummary || '';
        const vignette = this.container.querySelector('#viz-vignette');
        const banner = this.container.querySelector('#hud-end-banner');
        const titleEl = this.container.querySelector('#end-banner-title');
        const subEl = this.container.querySelector('#end-banner-sub');
        const replayBtn = this.container.querySelector('#btn-replay');
        const scrubber = this.container.querySelector('#replay-scrubber-bar');
        const btnPrev = this.container.querySelector('#btn-replay-prev');
        const btnPlay = this.container.querySelector('#btn-replay-play');
        const btnNext = this.container.querySelector('#btn-replay-next');
        const slider = this.container.querySelector('#replay-slider');
        if (!banner || !vignette) return;

        vignette.className = 'viz-vignette replay';
        vignette.style.display = 'block';
        banner.className = 'hud-end-banner replay';
        banner.style.display = 'flex';
        titleEl.textContent = '🔁 REPLAY (All Revealed)';
        const baseSub = total > 0
            ? (step === 0 ? `Start (0 / ${total})` : `Turn ${step} / ${total}`)
            : 'Starting state';
        subEl.textContent = stepSummary ? `${baseSub} — ${stepSummary}` : baseSub;

        if (scrubber) scrubber.style.display = 'flex';
        if (btnPrev) btnPrev.disabled = step <= 0;
        if (btnNext) btnNext.disabled = step >= total;
        if (btnPlay) {
            btnPlay.innerHTML = isPlaying
                ? '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="3" width="3" height="10" rx="0.6"/><rect x="9.5" y="3" width="3" height="10" rx="0.6"/></svg>'
                : '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><polygon points="4,2.8 13.2,8 4,13.2"/></svg>';
            btnPlay.title = isPlaying ? 'Pause Replay' : (step >= total ? 'Restart Replay' : 'Resume Replay');
        }
        if (slider) {
            slider.max = String(Math.max(0, total));
            slider.value = String(step);
            slider.disabled = total <= 0;
        }
        if (replayBtn) {
            replayBtn.style.display = 'inline-flex';
            replayBtn.textContent = '⏹ Exit';
        }
    }

    hideEndBanner() {
        this._isReplaying = false;
        const vignette = this.container.querySelector('#viz-vignette');
        const banner = this.container.querySelector('#hud-end-banner');
        if (vignette) vignette.style.display = 'none';
        if (banner) banner.style.display = 'none';
    }

    setSpeechStatus(text, options = {}) {
        const feedbackBox = this.container.querySelector('#hud-speech-feedback');
        const el = this.container.querySelector('#speech-status');
        if (!el || !feedbackBox) return;
        const duration = options.duration !== undefined ? options.duration : (options.isError ? 9000 : 5000);
        const isError = Boolean(options.isError);
        el.textContent = text;
        el.classList.toggle('speech-error', isError);
        feedbackBox.classList.toggle('is-error', isError);
        clearTimeout(this._statusTimer);
        if (text) {
            feedbackBox.style.display = 'flex';
            el.style.opacity = '1';
            if (duration > 0) {
                this._statusTimer = setTimeout(() => {
                    el.style.opacity = '0';
                    feedbackBox.style.display = 'none';
                }, duration);
            }
        } else {
            el.style.opacity = '0';
            feedbackBox.style.display = 'none';
        }
    }
}
