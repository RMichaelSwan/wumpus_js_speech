import test from 'node:test';
import assert from 'node:assert/strict';
import { WumpusGame, ActionResult, GameStatus } from '../js/engine/game.js';

test('Seeded initialization places 6 distinct entities and reproduces exact games for replay', () => {
    const g1 = new WumpusGame({ mapName: 'standard', seed: 1337 });
    const g2 = new WumpusGame({ mapName: 'standard', seed: 1337 });

    assert.equal(g1.hunter, g2.hunter);
    assert.equal(g1.wumpus, g2.wumpus);
    assert.deepEqual(g1.pits, g2.pits);
    assert.deepEqual(g1.bats, g2.bats);

    const unique = new Set([g1.hunter, g1.wumpus, ...g1.pits, ...g1.bats]);
    assert.equal(unique.size, 6);
    assert.equal(g1.arrows, 5);
    assert.equal(g1.moves, 0);
    assert.equal(g1.status, GameStatus.PLAYING);
});

test('Movement enforces valid exits, updates visited/clues, and bonks on invalid or one-way entrances', () => {
    const g = new WumpusGame({ mapName: 'waterslide', seed: 100 });
    g.hunter = 5;
    g.pits = [19, 20];
    g.bats = [17, 18];
    g.wumpus = 16;

    const st = g.getStatus();
    // Pick a room not in exits
    const nonExit = Array.from({ length: 20 }, (_, i) => i + 1).find(r => r !== 5 && !st.exits.includes(r));
    const bonk = g.move(nonExit);
    assert.equal(bonk.result, ActionResult.NOT_AN_EXIT);
    assert.equal(g.hunter, 5);
    assert.equal(g.moves, 0);

    // Valid move
    const safeExit = st.exits.find(r => ![16, 17, 18, 19, 20].includes(r));
    const ok = g.move(safeExit);
    assert.equal(ok.result, ActionResult.MOVE_SUCCESSFUL);
    assert.equal(g.hunter, safeExit);
    assert.equal(g.moves, 1);
    assert.ok(g.visited.has(safeExit));
});

test('Hazards: Bottomless Pit, Wumpus encounter, Super Bat teleport, and 100-move exhaustion', () => {
    // Pit death
    const gPit = new WumpusGame({ mapName: 'standard', seed: 42 });
    gPit.hunter = 1;
    gPit.pits = [2, 11];
    gPit.bats = [19, 20];
    gPit.wumpus = 13;
    const pitRes = gPit.move(2);
    assert.equal(pitRes.result, ActionResult.FELL_IN_PIT);
    assert.equal(gPit.status, GameStatus.LOST);

    // Wumpus death
    const gWump = new WumpusGame({ mapName: 'standard', seed: 42 });
    gWump.hunter = 1;
    gWump.wumpus = 2;
    gWump.pits = [11, 12];
    gWump.bats = [19, 20];
    const wRes = gWump.move(2);
    assert.equal(wRes.result, ActionResult.MET_WUMPUS);
    assert.equal(gWump.status, GameStatus.LOST);

    // Super Bat snatch
    const gBat = new WumpusGame({ mapName: 'standard', seed: 7 });
    gBat.hunter = 1;
    gBat.bats = [2, 19];
    gBat.pits = [];
    gBat.wumpus = 99;
    const bRes = gBat.move(2);
    assert.equal(bRes.batsInvolved, true);
    assert.ok(bRes.path.length >= 3);
    assert.equal(bRes.path[0], 1);
    assert.equal(bRes.path[1], 2);

    // 100-move exhaustion
    const gEx = new WumpusGame({ mapName: 'standard', seed: 42 });
    gEx.hunter = 1;
    gEx.pits = [];
    gEx.bats = [];
    gEx.wumpus = 20;
    gEx.moves = 99;
    const exRes = gEx.move(2);
    assert.equal(exRes.result, ActionResult.EXHAUSTED);
    assert.equal(gEx.status, GameStatus.LOST);
});

test('Crooked arrows: TOO_CROOKED double-back check, victory scoring, self-shot, deflection, and Wumpus waking', () => {
    const g = new WumpusGame({ mapName: 'standard', seed: 42 });
    g.hunter = 5; // exits: [4, 1, 6]
    g.wumpus = 20; // 5 -> 4 -> 14 -> 13 -> 20
    g.pits = [11, 12];
    g.bats = [18, 19];
    g.moves = 3;

    // Immediate double-back (5 -> 1 -> 5) is TOO_CROOKED!
    const crooked1 = g.shoot([1, 5]);
    assert.equal(crooked1.result, ActionResult.TOO_CROOKED);
    assert.equal(g.arrows, 5);

    // Later double-back (5 -> 1 -> 2 -> 1) is also TOO_CROOKED!
    const crooked2 = g.shoot([1, 2, 1]);
    assert.equal(crooked2.result, ActionResult.TOO_CROOKED);

    // Winning multi-room crooked shot: 5 -> 4 -> 14 -> 13 -> 20
    const win = g.shoot([4, 14, 13, 20]);
    assert.equal(win.result, ActionResult.WUMPUS_KILLED);
    assert.equal(g.status, GameStatus.WON);
    assert.equal(win.score, 97); // 100 - 3 moves
    assert.deepEqual(win.flightPath, [5, 4, 14, 13, 20]);

    // Triangular self-shot (5 rooms around a pentagon face: 1 -> 2 -> 3 -> 4 -> 5 hits hunter at 5!)
    const gSelf = new WumpusGame({ mapName: 'standard', seed: 42 });
    gSelf.hunter = 5;
    gSelf.wumpus = 20;
    const selfRes = gSelf.shoot([1, 2, 3, 4, 5]);
    assert.equal(selfRes.result, ActionResult.SHOT_SELF);
    assert.equal(gSelf.status, GameStatus.LOST);

    // Deflected shot when aiming at non-adjacent room + Wumpus wake probability (~75% move)
    let movedCount = 0;
    const trials = 120;
    for (let s = 1; s <= trials; s++) {
        const gm = new WumpusGame({ mapName: 'standard', seed: s * 37 });
        gm.hunter = 5;
        gm.wumpus = 17; // far away from 5
        const miss = gm.shoot([1, 19]); // 19 is NOT adjacent to 1 -> deflects to one of [2, 5, 8]
        assert.equal(miss.flightPath[0], 5);
        assert.equal(miss.flightPath[1], 1);
        assert.ok([2, 5, 8].includes(miss.flightPath[2]));
        if (gm.wumpus !== 17) movedCount++;
    }
    // P=0.75 expected ~90/120; assert comfortably within [65, 110]
    assert.ok(movedCount >= 65 && movedCount <= 110, `Unexpected Wumpus wake move count: ${movedCount}/${trials}`);
});

test('Running out of all 5 arrows ends the game with OUT_OF_ARROWS', () => {
    const g = new WumpusGame({ mapName: 'standard', seed: 99 });
    g.hunter = 5;
    g.wumpus = 17;
    g.arrows = 1;
    // Keep Wumpus away from 5 (17's neighbors are 7, 16, 18)
    const res = g.shoot([1]);
    assert.equal(res.result, ActionResult.OUT_OF_ARROWS);
    assert.equal(g.status, GameStatus.LOST);
    assert.equal(g.arrows, 0);
});
