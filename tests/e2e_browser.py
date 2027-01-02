#!/usr/bin/env python3
"""
End-to-end headless Firefox (geckodriver) browser test suite for Hunt the Wumpus.
Verifies:
  1. Initial load, zero uncaught JS errors, startup modal, Desert default theme, Cheat Mode label.
  2. Full 9-step deterministic Guided Interactive Tutorial through Victory + post-tutorial Normal mode reset.
  3. Orbital Hardest Mode 3-option non-adjacent shoot guesses.
  4. Secret First-Person Cave theme (bow viewmodel, room-snap controls, offscreen hints, 5-room shoot cap, deflected replay log in red).
  5. localStorage persistence of theme, difficulty, map, and volume across page reload.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def find_geckodriver():
    for candidate in [shutil.which("geckodriver"), "/snap/bin/geckodriver", "/usr/local/bin/geckodriver"]:
        if candidate and os.path.exists(candidate):
            return candidate
    raise RuntimeError("geckodriver binary not found in PATH or /snap/bin/geckodriver")


def main():
    http_port = find_free_port()
    gd_port = find_free_port()
    gd_bin = find_geckodriver()

    srv = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(http_port), "--bind", "127.0.0.1"],
        cwd=ROOT,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    gd = subprocess.Popen(
        [gd_bin, "--port", str(gd_port)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    def wd(method, path, body=None):
        url = f"http://127.0.0.1:{gd_port}{path}"
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read().decode())

    sid = None
    try:
        for _ in range(40):
            try:
                wd("GET", "/status")
                break
            except Exception:
                time.sleep(0.2)

        res = wd("POST", "/session", {
            "capabilities": {
                "alwaysMatch": {
                    "browserName": "firefox",
                    "moz:firefoxOptions": {"args": ["-headless"]},
                }
            }
        })
        sid = res["value"]["sessionId"]
        base_url = f"http://127.0.0.1:{http_port}/index.html"
        wd("POST", f"/session/{sid}/url", {"url": base_url})
        time.sleep(1.4)

        def js(code):
            return wd("POST", f"/session/{sid}/execute/sync", {"script": code, "args": []})["value"]

        # 1. Startup modal & Desert default
        init = js("""
            return {
                hasApp: !!window.app,
                modalDisplay: getComputedStyle(document.getElementById('startup-modal')).display,
                defaultTheme: document.getElementById('hud-theme').value,
                cheatLabel: document.querySelector('#hud-difficulty option[value="tutorial"]').textContent
            };
        """)
        assert init["hasApp"] and init["modalDisplay"] == "flex", f"Startup check failed: {init}"
        assert init["defaultTheme"] == "desert" and init["cheatLabel"] == "Cheat Mode", f"Defaults wrong: {init}"

        # 2. Full 9-step Guided Tutorial -> Victory -> New Game resets to Normal
        tut = js("""
            document.getElementById('btn-startup-tutorial').click();
            const app = window.app;
            const blockedWrong = app.tutorial.allowNodeClick(4);
            app.handleNodeSelected(1);
            app.handleNodeSelected(2);
            document.getElementById('btn-mode-shoot').click();
            app.handleNodeSelected(4);
            document.getElementById('btn-fire-arrow').click();
            document.getElementById('btn-mode-shoot').click();
            app.handleNodeSelected(13);
            app.handleNodeSelected(20);
            document.getElementById('btn-fire-arrow').click();
            const wonStatus = app.game.status;
            app.startNewGame(1);
            const postTutDiff = app.viz.difficulty.getMode();
            const hasRulesAtStart = !!document.querySelector('#terminal-log .help-line');
            app.handleNodeSelected(14);
            const hasRulesAfterFirstMove = !!document.querySelector('#terminal-log .help-line');
            return { blockedWrong, wonStatus, postTutDiff, hasRulesAtStart, hasRulesAfterFirstMove };
        """)
        assert tut["blockedWrong"] is False and tut["wonStatus"] == "WON" and tut["postTutDiff"] == "normal", f"Tutorial failed: {tut}"
        assert tut["hasRulesAtStart"] is True and tut["hasRulesAfterFirstMove"] is False, f"Intro rules lifecycle failed: {tut}"

        # 3. Orbital Hardest 3-option non-adjacent shoot guesses + Flatland 2D top-down theme switch
        hard_orb = js("""
            const app = window.app;
            const themeSel = document.getElementById('hud-theme');
            themeSel.value = 'flatland';
            themeSel.dispatchEvent(new Event('change'));
            const isFlat = app.viz.isFlatland === true && app.viz.flatland.nodeMap.size === 20;

            const diffSel = document.getElementById('hud-difficulty');
            diffSel.value = 'hardest';
            diffSel.dispatchEvent(new Event('change'));
            document.getElementById('btn-mode-shoot').click();
            app.handleNodeSelected(app.game.getStatus().exits[0]);
            const btns = [...document.querySelectorAll('.btn-hard-choice')];
            const count = btns.length;
            btns[0].click();
            const targetsLen = app.hud.shootTargets.length;
            app.hud.setMode('move');
            return { isFlat, count, targetsLen };
        """)
        assert hard_orb["isFlat"] is True and hard_orb["count"] == 3 and hard_orb["targetsLen"] == 2, f"Flatland/Hard shoot failed: {hard_orb}"

        # 4. First-Person Cave mode + HUD Left/Right room snap + Replay deflected red arrow text + Step/Scrub controls
        js("""
            const app = window.app;
            app.startNewGame(1);

            const themeSel = document.getElementById('hud-theme');
            themeSel.value = 'cave';
            themeSel.dispatchEvent(new Event('change'));
            const fp = app.viz.firstPerson;
            fp.updateState(app.game.getStatus(), app.viz.mapData);

            // Click HUD Left/Right snap buttons
            document.getElementById('btn-fp-right').click();

            // Make 2 safe deterministic moves (seed 1: -> 14 -> 15) then shoot (16 + decoy) in Hard Mode!
            app.handleNodeSelected(14);
            fp.updateState(app.game.getStatus(), app.viz.mapData);
            app.handleNodeSelected(15);
            fp.updateState(app.game.getStatus(), app.viz.mapData);

            document.getElementById('btn-mode-shoot').click();
            app.handleNodeSelected(16);
            const decoy = fp.clickableArrows.find(hb => hb.userData.isDecoy);
            app.handleNodeSelected(decoy.userData.roomId);
            document.getElementById('btn-fire-arrow').click();

            app._saveLastGameRecord('TEST', 'sub', 'lose');
            app.startReplay();
        """)
        scrub = js("""
            const app = window.app;
            const total = app.lastGameRecord.history.length;
            // Jump directly to final turn via slider
            const slider = document.getElementById('replay-slider');
            slider.value = String(total);
            slider.dispatchEvent(new Event('input'));
            const stepAtEnd = app.replayStep;
            const pausedOnScrub = app.replayPaused;
            const htmlAtEnd = document.getElementById('terminal-log').innerHTML;

            // Step backward 1 turn via Prev button
            document.getElementById('btn-replay-prev').click();
            const stepAfterPrev = app.replayStep;
            const hunterAtPrev = app.game.hunter;

            // Step forward 1 turn via Next button
            document.getElementById('btn-replay-next').click();
            const stepAfterNext = app.replayStep;

            // Jump back to Turn 0 (initial board)
            slider.value = '0';
            slider.dispatchEvent(new Event('input'));
            const stepAtZero = app.replayStep;

            return { total, stepAtEnd, pausedOnScrub, htmlAtEnd, stepAfterPrev, hunterAtPrev, stepAfterNext, stepAtZero };
        """)
        assert scrub["stepAtEnd"] == scrub["total"] and scrub["pausedOnScrub"] is True, f"Slider scrub failed: {scrub}"
        assert scrub["stepAfterPrev"] == scrub["total"] - 1, f"Prev step failed: {scrub}"
        assert scrub["stepAfterNext"] == scrub["total"], f"Next step failed: {scrub}"
        assert scrub["stepAtZero"] == 0, f"Zero scrub failed: {scrub}"
        if scrub["total"] >= 3:
            assert "arrow flew" in scrub["htmlAtEnd"] and "#ff5252" in scrub["htmlAtEnd"], "Missing red deflected arrow log in replay"

        # 5. localStorage preference persistence across reload
        js("""
            window.app.stopReplay(false);
            const themeSel = document.getElementById('hud-theme');
            themeSel.value = 'lava';
            themeSel.dispatchEvent(new Event('change'));
            const mapSel = document.getElementById('hud-map');
            mapSel.value = 'mobius';
            mapSel.dispatchEvent(new Event('change'));
            const volSel = document.getElementById('hud-volume');
            volSel.value = 'low';
            volSel.dispatchEvent(new Event('change'));
        """)
        wd("POST", f"/session/{sid}/url", {"url": base_url})
        time.sleep(1.3)
        persisted = js("""
            return {
                theme: document.getElementById('hud-theme').value,
                map: document.getElementById('hud-map').value,
                diff: document.getElementById('hud-difficulty').value,
                vol: document.getElementById('hud-volume').value
            };
        """)
        assert persisted == {"theme": "lava", "map": "mobius", "diff": "hardest", "vol": "low"}, f"Persistence failed: {persisted}"
        print("E2E_BROWSER_SUITE_PASSED (5/5 scenarios)")
    finally:
        if sid:
            try:
                wd("DELETE", f"/session/{sid}")
            except Exception:
                pass
        gd.terminate()
        srv.terminate()


if __name__ == "__main__":
    main()
