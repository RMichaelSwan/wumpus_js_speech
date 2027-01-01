# Hunt the Wumpus — 3D & Speech Edition

A responsive, zero-build, static HTML/JavaScript edition of the classic **Hunt the Wumpus**, combining nostalgic 3D & 8-bit arcade style with multimodal voice, touch, mouse, and terminal controls:

- **Three.js 0.187.0** interactive 3D cave visualizer across 4 classic maps (**Dodecahedron**, **Waterslide**, **Möbius**, and **Risk**).
- **9 Visual Themes** (persisted across sessions via `localStorage`):
  - **Desert** *(Default)*: Warm sandstone cavern facets.
  - **Christmas**: Festive green & crimson with falling snow particles.
  - **Forest**: Deep pine woodland with bark-brown nodes and mossy paths.
  - **Lava World**: Charred volcanic basalt with glowing molten magma tunnels.
  - **Obsidian Basalt**: Dark volcanic stone facets.
  - **Cave** *(Secret First-Person Mode!)*: Switches into a torchlit subterranean first-person cavern with a right-hand wooden bow viewmodel, map-shaped chamber floors/ceilings, stone archways at true 3D cardinal directions and uphill/downhill slopes, off-screen room badges, and a 3rd-person curved arrow-chase camera.
  - **Flatland** *(2D Top-Down Map Mode)*: Fixed flat top-down cartographic board view with pan-only camera controls and distinct 2D geometric tokens for the Hunter, Wumpus, Bottomless Pits, and Super Bats.
  - **Neon Crystal (Translucent)**: Holographic crystal facets.
  - **Deep Space (Open)**: Floating nodes and tunnels in an open cosmic void.
- **Guided Interactive Tutorial & Startup Modal**:
  - Choose **New Game** (with difficulty selector) or **Play Tutorial** right on launch (or click **🎓 Tutorial** anytime from the HUD).
  - Deterministic 9-step visual walkthrough in **Cheat Mode** covering movement, Super Bats, Bottomless Pits, Wumpus waking on a missed shot, self-shot warning, and a crooked-arrow victory.
- **Three Difficulty Tiers**:
  - **Normal**: Explored rooms stay visible with persistent sensory clue dots (`💨 Draft`, `🦇 Bats`, `🦨 Wumpus smell`).
  - **Hardest (Classic)**: Strict fog of war (only current room and immediate neighbors visible; terminal clears each turn; 3-option room guesses when aiming crooked arrows beyond sight).
  - **Cheat Mode**: Full map and all hazards revealed at all times.
- **Retro 8-Bit Audio & Character Animations**:
  - Web Audio 8-bit synthesizer (`sfx.js`) + offline pregenerated 8-bit character voice clips (`assets/audio/*.wav`) with High / Med / Low / Mute volume control.
  - Dramatic 3D animations in both Orbital and First-Person views: exact-bat pickup & return flight, 4x slow-motion Bottomless Pit spiral with Doppler scream, Wumpus jump-smash, arrow-to-the-knee self-shot collapse, and Wumpus defeat exploding into colorful 3D fireworks.
- **Full-Reveal Game Replay**:
  - Replay any finished game from its starting seed with all hazards revealed, camera arrow tracking, and red-highlighted deflected arrow rooms in the log.
- **Dual Speech-to-Text (STT)**:
  - **Web Speech API** (instant default) + **Local Whisper-tiny (~39MB Web Worker)** for offline speech recognition, permissive natural-language & homophone parsing, microphone selector, VAD auto-finish, and continuous **Auto-Listen** mode.

---

## Quick Start

Serve the directory with any static HTTP server:

```bash
cd wumpus_js_speech
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

---

## Running Tests

The test suite uses Node's built-in `node:test` runner (zero npm install required) plus an end-to-end headless Firefox (`geckodriver`) browser suite:

```bash
# Fast unit, parser, map topology, static asset, and headless Three.js 3D scene tests
npm test

# End-to-end headless Firefox browser tests (tutorial, FP mode, Hard Mode shooting, replay, persistence)
npm run test:e2e
```

GitHub Actions CI (`.github/workflows/ci.yml`) runs both suites automatically on every push and pull request.
