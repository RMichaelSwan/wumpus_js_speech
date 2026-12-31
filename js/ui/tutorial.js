/**
 * Deterministic Guided Interactive Tutorial for Hunt the Wumpus.
 * Always runs the exact same board in Cheat Mode (full visibility) on the standard dodecahedron,
 * highlighting the required UI button or 3D room node and blocking all other actions until pressed.
 */
export class GuidedTutorial {
    constructor(app) {
        this.app = app;
        this.active = false;
        this.stepIndex = 0;

        // 9-step visual walkthrough covering: Move, Bats, Pit, Wumpus, Miss + Wumpus move, Self-shot warning, Victory!
        this.steps = [
            {
                expect: { kind: 'node', roomId: 1 },
                text: 'Welcome to <b>Hunt the Wumpus</b>! We are in <b>Cheat Mode</b> so you can see every hazard. Highlighted tunnels show where you can move. Click <b>Room 1</b> to move there.'
            },
            {
                expect: { kind: 'node', roomId: 2 },
                text: 'Notice the purple <b>Super Bats</b> in <b>Room 2</b> (and the 🦇 Bats warning!). Click <b>Room 2</b> to see what happens when bats grab you!'
            },
            {
                expect: { kind: 'mode', mode: 'shoot' },
                buttonSelector: '#btn-mode-shoot',
                text: 'ZAP! The bats dropped you in <b>Room 14</b>! Look next door: a swirling <b>Black Hole Pit</b> is in <b>Room 15</b> (💨 Draft — never step into a pit!), and the <b>Wumpus</b> is in <b>Room 13</b> (🦨 Smell!). Click <b>Shoot</b> to ready an arrow.'
            },
            {
                expect: { kind: 'aim', roomId: 4 },
                text: 'Let’s test a <b>missed shot</b> to see how the Wumpus reacts! <i>Warning: never aim an arrow back into your own room (14) or you will shoot yourself!</i> Click <b>Room 4</b> to aim away from the Wumpus.'
            },
            {
                expect: { kind: 'fire' },
                buttonSelector: '#btn-fire-arrow',
                text: 'Now click <b>Fire! 🏹</b> to launch your arrow into Room 4 and watch the Wumpus wake up and move!'
            },
            {
                expect: { kind: 'mode', mode: 'shoot' },
                buttonSelector: '#btn-mode-shoot',
                text: 'You missed — and the noise woke the Wumpus, making him move from <b>Room 13 → Room 20</b>! Let’s fire a crooked 2-room arrow (<b>13 ➔ 20</b>) to slay him. Click <b>Shoot</b>!'
            },
            {
                expect: { kind: 'aim', roomId: 13 },
                text: 'First step of your crooked arrow path: click <b>Room 13</b>.'
            },
            {
                expect: { kind: 'aim', roomId: 20 },
                text: 'Second step — right into the Wumpus! Click <b>Room 20</b>.'
            },
            {
                expect: { kind: 'fire' },
                buttonSelector: '#btn-fire-arrow',
                text: 'Path locked (<b>13 ➔ 20</b>)! Click <b>Fire! 🏹</b> to slay the Wumpus and win the game!'
            }
        ];
    }

    start() {
        this.active = false;
        this.stepIndex = 0;

        // Ensure standard dodecahedron map & non-FP theme (christmas) in Cheat Mode so everything is clearly visible
        if (this.app.currentMapName !== 'standard') {
            this.app.currentMapName = 'standard';
            this.app.changeMap('standard');
        }
        if (this.app.viz.isFirstPerson) {
            this.app.viz.setTheme('christmas');
            this.app.hud.setFirstPersonVisible(false);
            const themeSel = document.getElementById('hud-theme');
            if (themeSel) themeSel.value = 'christmas';
        }

        this.app.stopReplay(false);
        this.app.hud.hideEndBanner();
        this.app._wasTutorialGame = true;
        this.app.viz.setDifficultyMode('tutorial');
        this.app.hud.setDifficultyValue('tutorial');

        // Configure exact deterministic board state
        const g = this.app.game;
        g.init(42, 'standard');
        g.hunter = 5;
        g.bats = [2, 19];
        g.pits = [15, 11];
        g.wumpus = 13;
        g.arrows = 5;
        g.moves = 0;
        g.score = 0;
        g.visited = new Set([5]);
        g.sensedClues = {};
        g._recordClues(5);

        // Deterministic PRNG overrides for tutorial bat drop (Room 2 -> Room 14) and Wumpus move (Room 13 -> Room 20)
        if (!g._origChoice) {
            g._origChoice = g._choice.bind(g);
        }
        g._choice = (arr) => {
            if (this.active) {
                // Bat drop picks from all 20 rooms -> always land in Room 14
                if (arr.length === 20 && arr.includes(14)) return 14;
                // Wumpus wakes at Room 13 (outs [14, 20, 12] + [13]) -> always move to Room 20
                if (g.wumpus === 13 && arr.includes(20)) return 20;
            }
            return g._origChoice(arr);
        };

        this.app.hud.clearShootTargets();
        this.app.hud.setMode('move');
        this.app.terminal.clear();
        this.app.terminal.print('<b>🎓 GUIDED TUTORIAL STARTED (Cheat Mode)</b>');
        this.active = true;
        this.app.syncState();
        this._applyCurrentStep();
    }

    stop() {
        if (!this.active) return;
        this.active = false;
        this.app.hud.hideTutorialBanner();
        this.app.viz.setTutorialHighlightRoom(null);
    }

    getCurrentStep() {
        if (!this.active || this.stepIndex >= this.steps.length) return null;
        return this.steps[this.stepIndex];
    }

    _applyCurrentStep() {
        const step = this.getCurrentStep();
        if (!step) {
            this.stop();
            return;
        }
        this.app.hud.showTutorialBanner(this.stepIndex + 1, this.steps.length, step.text);
        this.app.hud.highlightButton(step.buttonSelector || null);

        if (step.expect.kind === 'node' || step.expect.kind === 'aim') {
            this.app.viz.setTutorialHighlightRoom(step.expect.roomId);
        } else {
            this.app.viz.setTutorialHighlightRoom(null);
        }
    }

    /**
     * Gate checks called by App before allowing an action during tutorial mode.
     * Returns true if allowed, false if blocked.
     */
    allowNodeClick(roomId) {
        if (!this.active) return true;
        const step = this.getCurrentStep();
        if (!step) return true;
        if ((step.expect.kind === 'node' || step.expect.kind === 'aim') && step.expect.roomId === roomId) {
            return true;
        }
        this.app.hud.setSpeechStatus('Follow the highlighted tutorial step!', { isError: true, duration: 2500 });
        return false;
    }

    allowModeChange(mode) {
        if (!this.active) return true;
        const step = this.getCurrentStep();
        if (!step) return true;
        if (step.expect.kind === 'mode' && step.expect.mode === mode) {
            return true;
        }
        // Allow automatic reset back to 'move' right after firing
        if (mode === 'move' && step.expect.kind === 'fire') {
            return true;
        }
        this.app.hud.setSpeechStatus('Follow the highlighted tutorial step!', { isError: true, duration: 2500 });
        return false;
    }

    allowFire() {
        if (!this.active) return true;
        const step = this.getCurrentStep();
        if (!step) return true;
        if (step.expect.kind === 'fire') {
            return true;
        }
        this.app.hud.setSpeechStatus('Follow the highlighted tutorial step!', { isError: true, duration: 2500 });
        return false;
    }

    onActionCompleted(kind, value) {
        if (!this.active) return;
        const step = this.getCurrentStep();
        if (!step) return;

        const matched =
            (step.expect.kind === kind) &&
            (step.expect.roomId === undefined || step.expect.roomId === value) &&
            (step.expect.mode === undefined || step.expect.mode === value);

        if (matched) {
            this.stepIndex++;
            if (this.stepIndex >= this.steps.length) {
                this.stop();
            } else {
                // Slight pause after animated moves/shots so the player sees the result cleanly
                const delay = (kind === 'node' || kind === 'fire') ? 550 : 120;
                setTimeout(() => {
                    if (this.active) this._applyCurrentStep();
                }, delay);
            }
        }
    }
}
