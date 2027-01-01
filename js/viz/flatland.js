import * as THREE from 'three';

/**
 * Hand-crafted Risk world-board planar coordinates (normalized [0..1] in landscape aspect)
 * grouping the 20 rooms of MAP_DATA.risk into the 6 classic Risk continents!
 */
const RISK_WORLD_COORDS = {
    // North America (1=Alaska, 2=NW Territory, 4=W. US/Central Am, 5=E. US/Ontario, 6=Greenland)
    1:  { x: 0.10, y: 0.21, continent: 'na' },
    2:  { x: 0.21, y: 0.19, continent: 'na' },
    6:  { x: 0.35, y: 0.13, continent: 'na' },
    4:  { x: 0.16, y: 0.36, continent: 'na' },
    5:  { x: 0.26, y: 0.33, continent: 'na' },

    // South America (7=Venezuela, 8=Brazil, 9=Argentina)
    7:  { x: 0.23, y: 0.54, continent: 'sa' },
    8:  { x: 0.31, y: 0.64, continent: 'sa' },
    9:  { x: 0.25, y: 0.79, continent: 'sa' },

    // Europe (10=Iceland/N. Europe, 11=S. Europe)
    10: { x: 0.49, y: 0.21, continent: 'eu' },
    11: { x: 0.52, y: 0.35, continent: 'eu' },

    // Africa (16=N. Africa, 3=E./S. Africa)
    16: { x: 0.48, y: 0.55, continent: 'af' },
    3:  { x: 0.55, y: 0.74, continent: 'af' },

    // Asia (12=Ural/Siberia, 13=Middle East/India, 14=Kamchatka, 15=Siam/China)
    12: { x: 0.68, y: 0.20, continent: 'as' },
    14: { x: 0.89, y: 0.20, continent: 'as' },
    13: { x: 0.64, y: 0.43, continent: 'as' },
    15: { x: 0.76, y: 0.38, continent: 'as' },

    // Australia / Oceania (18=Indonesia, 17=New Guinea, 19=W. Australia, 20=E. Australia)
    18: { x: 0.77, y: 0.62, continent: 'au' },
    17: { x: 0.90, y: 0.60, continent: 'au' },
    19: { x: 0.79, y: 0.81, continent: 'au' },
    20: { x: 0.91, y: 0.80, continent: 'au' }
};

/**
 * Flatland 2D Top-Down Hand-Drawn Paper Map View (activated by selecting the "Flatland" theme).
 * - Hand-inked parchment map aesthetic with sketched woodland pine trees, hachure hills, and wobbly trails.
 * - Progressive "ink-sketch" drawing animation as rooms, paths, and surrounding forest are discovered.
 * - Starts zoomed in on the hunter's woodland clearing + outgoing paths (with clickable trail signposts
 *   for distant destinations) and seamlessly transitions into the full tabletop map as you zoom out.
 * - On the Risk map, arranges the zoomed-out board like the classic game of Risk with 6 color-washed
 *   hand-drawn continents, coastlines, mountain ranges, and dashed naval sea-lanes.
 */
export class FlatlandView {
    constructor(scene) {
        this.scene = scene;
        this.group = new THREE.Group();
        this.group.visible = false;
        this.scene.add(this.group);

        this.active = false;
        this.nodeScale = 1.5;
        this.boardW = 400;
        this.boardH = 400;
        this._cameraZ = 180;

        this.boardGroup = new THREE.Group();
        this.sceneryGroup = new THREE.Group();
        this.tunnelsGroup = new THREE.Group();
        this.signpostGroup = new THREE.Group();
        this.nodesGroup = new THREE.Group();
        this.entitiesGroup = new THREE.Group();
        this.fxGroup = new THREE.Group();

        this.group.add(
            this.boardGroup,
            this.sceneryGroup,
            this.tunnelsGroup,
            this.signpostGroup,
            this.nodesGroup,
            this.entitiesGroup,
            this.fxGroup
        );

        this.nodeMap = new Map();
        this.tunnelList = [];
        this.treeItems = [];       // { sprite, mat, homeRoom, baseScale, phase }
        this.signpostMeshes = [];  // clickable close-up trail signposts for distant neighbors
        this.clickableMeshes = [];

        // Progressive ink-drawing reveal state
        this._revealedRooms = new Set();
        this._roomInkStart = new Map();   // roomId -> timestamp (ms)
        this._revealedTunnels = new Set();
        this._tunnelInkStart = new Map(); // tunnelKey -> timestamp (ms)

        // Distinct 2D character & hazard tokens
        this.playerToken = this._createPlayerToken();
        this.wumpusToken = this._createWumpusToken();
        this.pitTokens = [this._createPitToken(), this._createPitToken()];
        this.batTokens = [this._createBatToken(), this._createBatToken()];
        this.arrowToken = this._createArrowToken();

        this.entitiesGroup.add(this.playerToken, this.wumpusToken, this.arrowToken);
        this.pitTokens.forEach(p => this.entitiesGroup.add(p));
        this.batTokens.forEach(b => this.entitiesGroup.add(b));

        this.wumpusToken.visible = false;
        this.pitTokens.forEach(p => { p.visible = false; });
        this.batTokens.forEach(b => { b.visible = false; });
        this.arrowToken.visible = false;

        // Animation states
        this.activeMoveAnim = null;
        this.activeArrowAnim = null;
        this.activeEventAnim = null;
        this._fireworks = null;
        this._kneeArrow = null;
        this._hoveredRoomId = null;
        this._tutorialRoomId = null;
        this._mapData = null;
        this._treeTextures = null;
    }

    _seededRng(seed) {
        let a = seed >>> 0;
        return () => {
            a |= 0;
            a = (a + 0x6d2b79f5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    _to2D(xNorm, yNorm) {
        const x = (xNorm - 0.5) * this.boardW;
        const y = (0.5 - yNorm) * this.boardH;
        return new THREE.Vector3(x, y, 0);
    }

    setCameraZoomHeight(zHeight) {
        this._cameraZ = zHeight;
    }

    buildMap(mapData) {
        this._mapData = mapData;
        for (const grp of [this.boardGroup, this.sceneryGroup, this.tunnelsGroup, this.signpostGroup, this.nodesGroup]) {
            while (grp.children.length > 0) grp.remove(grp.children[0]);
        }

        this.nodeMap.clear();
        this.tunnelList = [];
        this.treeItems = [];
        this.signpostMeshes = [];
        this.clickableMeshes = [];
        this._revealedRooms.clear();
        this._roomInkStart.clear();
        this._revealedTunnels.clear();
        this._tunnelInkStart.clear();

        if (!mapData || !mapData.rooms) return;
        const isRisk = mapData.name === 'risk';
        this.boardW = isRisk ? 540 : 400;
        this.boardH = isRisk ? 370 : 400;

        const rooms = mapData.rooms;
        const posById = new Map();
        for (const [idStr, room] of Object.entries(rooms)) {
            const id = Number(idStr);
            if (isRisk && RISK_WORLD_COORDS[id]) {
                posById.set(id, this._to2D(RISK_WORLD_COORDS[id].x, RISK_WORLD_COORDS[id].y));
            } else {
                posById.set(id, this._to2D(room.x2d, room.y2d));
            }
        }

        this._buildHandDrawnParchment(isRisk, posById);

        // Build hand-drawn trails / sea routes
        const drawnEdges = new Set();
        for (const [idStr, room] of Object.entries(rooms)) {
            const u = Number(idStr);
            for (const v of room.outs) {
                const key = u < v ? `${u}-${v}` : `${v}-${u}`;
                if (drawnEdges.has(key)) continue;
                drawnEdges.add(key);

                const reverseExists = Boolean(rooms[v] && rooms[v].outs.includes(u));
                const oneWay = !reverseExists;
                const pA = posById.get(u);
                const pB = posById.get(v);
                const tunnelEntry = this._createHandDrawnTunnel(key, u, v, pA, pB, oneWay, posById, isRisk);
                this.tunnelList.push(tunnelEntry);
                this.tunnelsGroup.add(tunnelEntry.group);
            }
        }

        // Build hand-drawn room clearings
        for (const [idStr, room] of Object.entries(rooms)) {
            const id = Number(idStr);
            const pos = posById.get(id);
            const nodeObj = this._createHandDrawnNode(id, pos, room);
            this.nodeMap.set(id, nodeObj);
            this.nodesGroup.add(nodeObj.group);
            this.clickableMeshes.push(nodeObj.hitMesh);
        }

        // Scatter hand-sketched forest pine trees & hills around rooms (inked in as you explore!)
        this._buildHandDrawnForest(posById, isRisk);

        this.setNodeScale(this.nodeScale);
    }

    /**
     * Paint aged hand-drawn vellum parchment (and on Risk, the 6 hand-drawn Risk continents,
     * coastlines, ocean ripples, and mountain ranges!).
     */
    _buildHandDrawnParchment(isRisk, posById) {
        const cw = isRisk ? 1024 : 800;
        const ch = isRisk ? 704 : 800;
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        const rng = this._seededRng(isRisk ? 918273 : 445566);

        // 1. Warm aged parchment / ocean vellum base
        ctx.fillStyle = isRisk ? '#dfd4b4' : '#ece0c4';
        ctx.fillRect(0, 0, cw, ch);

        // Organic tea-stain / aged parchment mottling
        for (let i = 0; i < 160; i++) {
            const x = rng() * cw;
            const y = rng() * ch;
            const r = 18 + rng() * 68;
            ctx.fillStyle = rng() > 0.5 ? 'rgba(180, 148, 98, 0.06)' : 'rgba(255, 248, 228, 0.07)';
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
        }

        // Helper to convert 2D world coords -> canvas pixels
        const totalW = this.boardW + 96;
        const totalH = this.boardH + 96;
        const toPx = (wx, wy) => ({
            x: ((wx / totalW) + 0.5) * cw,
            y: (0.5 - (wy / totalH)) * ch
        });

        // 2. If Risk map: paint the 6 classic Risk continents with hand-wobbled inked coastlines!
        if (isRisk) {
            // Faint latitude/longitude cartographic lines over the oceans
            ctx.strokeStyle = 'rgba(74, 58, 38, 0.11)';
            ctx.lineWidth = 1;
            for (let gx = 96; gx < cw - 60; gx += 110) {
                ctx.beginPath();
                ctx.moveTo(gx, 24);
                ctx.lineTo(gx, ch - 24);
                ctx.stroke();
            }
            for (let gy = 88; gy < ch - 60; gy += 95) {
                ctx.beginPath();
                ctx.moveTo(24, gy);
                ctx.lineTo(cw - 24, gy);
                ctx.stroke();
            }

            const continents = [
                {
                    label: 'NORTH AMERICA',
                    rooms: [1, 2, 6, 4, 5],
                    fill: 'rgba(218, 165, 72, 0.42)',
                    pad: 52,
                    labelOffset: { x: -12, y: -4 }
                },
                {
                    label: 'SOUTH AMERICA',
                    rooms: [7, 8, 9],
                    fill: 'rgba(209, 107, 74, 0.42)',
                    pad: 46,
                    labelOffset: { x: 8, y: 12 }
                },
                {
                    label: 'EUROPE',
                    rooms: [10, 11],
                    fill: 'rgba(102, 144, 188, 0.42)',
                    pad: 46,
                    labelOffset: { x: 0, y: -8 }
                },
                {
                    label: 'AFRICA',
                    rooms: [16, 3],
                    fill: 'rgba(189, 132, 76, 0.44)',
                    pad: 48,
                    labelOffset: { x: 6, y: 6 }
                },
                {
                    label: 'ASIA',
                    rooms: [12, 14, 13, 15],
                    fill: 'rgba(122, 166, 98, 0.42)',
                    pad: 54,
                    labelOffset: { x: 10, y: -12 }
                },
                {
                    label: 'AUSTRALIA',
                    rooms: [18, 17, 19, 20],
                    fill: 'rgba(162, 116, 168, 0.40)',
                    pad: 46,
                    labelOffset: { x: 4, y: 6 }
                }
            ];

            for (const cont of continents) {
                const pts = cont.rooms.map(id => toPx(posById.get(id).x, posById.get(id).y));
                const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
                const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;

                // Build an organic hand-drawn coastline polygon hugging the continent's territories
                const steps = 36;
                const coast = [];
                for (let s = 0; s < steps; s++) {
                    const ang = (s / steps) * Math.PI * 2;
                    const dirX = Math.cos(ang);
                    const dirY = Math.sin(ang);
                    let maxProj = 28;
                    for (const p of pts) {
                        const dx = p.x - cx;
                        const dy = p.y - cy;
                        const proj = dx * dirX + dy * dirY;
                        const perp = Math.abs(-dx * dirY + dy * dirX);
                        const influence = Math.max(0, 1 - perp / 130);
                        maxProj = Math.max(maxProj, proj * influence + cont.pad);
                    }
                    const wobble = Math.sin(ang * 5 + cx) * 7 + Math.cos(ang * 9 + cy) * 4.5;
                    const rad = maxProj + wobble;
                    coast.push({ x: cx + dirX * rad, y: cy + dirY * rad });
                }

                // Outer coastal water-ripple rings (classic vintage Risk map coastline shading!)
                for (const rippleExpand of [10, 5]) {
                    ctx.beginPath();
                    coast.forEach((pt, idx) => {
                        const dx = pt.x - cx;
                        const dy = pt.y - cy;
                        const len = Math.hypot(dx, dy) || 1;
                        const rx = pt.x + (dx / len) * rippleExpand;
                        const ry = pt.y + (dy / len) * rippleExpand;
                        if (idx === 0) ctx.moveTo(rx, ry);
                        else ctx.lineTo(rx, ry);
                    });
                    ctx.closePath();
                    ctx.strokeStyle = 'rgba(72, 96, 118, 0.22)';
                    ctx.lineWidth = 1.4;
                    ctx.stroke();
                }

                // Continent color wash + double-inked hand-drawn coastline
                ctx.beginPath();
                coast.forEach((pt, idx) => {
                    if (idx === 0) ctx.moveTo(pt.x, pt.y);
                    else ctx.lineTo(pt.x, pt.y);
                });
                ctx.closePath();
                ctx.fillStyle = cont.fill;
                ctx.fill();
                ctx.strokeStyle = '#3b2b1a';
                ctx.lineWidth = 2.6;
                ctx.stroke();

                // Vintage serif continent title watermark
                ctx.fillStyle = 'rgba(54, 38, 22, 0.55)';
                ctx.font = 'bold 15px Georgia, serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(cont.label, cx + cont.labelOffset.x, cy + cont.labelOffset.y);
            }

            // Little hand-sketched sea wave flourishes in open oceans
            const seaSpots = [
                { x: cw * 0.12, y: ch * 0.68 },
                { x: cw * 0.41, y: ch * 0.42 },
                { x: cw * 0.41, y: ch * 0.80 },
                { x: cw * 0.66, y: ch * 0.76 },
                { x: cw * 0.90, y: ch * 0.43 }
            ];
            ctx.strokeStyle = 'rgba(62, 84, 105, 0.35)';
            ctx.lineWidth = 1.6;
            for (const sp of seaSpots) {
                for (let row = 0; row < 2; row++) {
                    ctx.beginPath();
                    const sy = sp.y + row * 9;
                    ctx.moveTo(sp.x - 18, sy);
                    ctx.quadraticCurveTo(sp.x - 9, sy - 5, sp.x, sy);
                    ctx.quadraticCurveTo(sp.x + 9, sy + 5, sp.x + 18, sy);
                    ctx.stroke();
                }
            }
        }

        // 3. Hand-inked wobbly double-line map border (looks hand-ruled with dip pen!)
        const drawHandRect = (pad, lw, alpha) => {
            ctx.strokeStyle = `rgba(54, 38, 22, ${alpha})`;
            ctx.lineWidth = lw;
            ctx.beginPath();
            const segs = 28;
            // Top
            for (let i = 0; i <= segs; i++) {
                const x = pad + ((cw - pad * 2) * i) / segs;
                const y = pad + Math.sin(i * 1.7) * 1.4;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            // Right
            for (let i = 1; i <= segs; i++) {
                const x = cw - pad + Math.cos(i * 1.9) * 1.4;
                const y = pad + ((ch - pad * 2) * i) / segs;
                ctx.lineTo(x, y);
            }
            // Bottom
            for (let i = 1; i <= segs; i++) {
                const x = cw - pad - ((cw - pad * 2) * i) / segs;
                const y = ch - pad + Math.sin(i * 2.1) * 1.4;
                ctx.lineTo(x, y);
            }
            // Left
            for (let i = 1; i <= segs; i++) {
                const x = pad + Math.cos(i * 1.5) * 1.4;
                const y = ch - pad - ((ch - pad * 2) * i) / segs;
                ctx.lineTo(x, y);
            }
            ctx.closePath();
            ctx.stroke();
        };
        drawHandRect(12, 4.5, 0.85);
        drawHandRect(21, 1.8, 0.65);

        // 4. Hand-sketched compass rose in corner
        const rx = cw - 56;
        const ry = 56;
        ctx.strokeStyle = 'rgba(54, 38, 22, 0.62)';
        ctx.fillStyle = 'rgba(54, 38, 22, 0.62)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(rx, ry, 20, 0, Math.PI * 2);
        ctx.stroke();
        ctx.font = 'bold 14px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('N', rx, ry - 28);
        ctx.beginPath();
        ctx.moveTo(rx, ry - 18);
        ctx.lineTo(rx + 6, ry + 6);
        ctx.lineTo(rx, ry + 1);
        ctx.lineTo(rx - 6, ry + 6);
        ctx.closePath();
        ctx.fill();

        const tex = new THREE.CanvasTexture(canvas);
        const boardMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(totalW, totalH),
            new THREE.MeshBasicMaterial({ map: tex })
        );
        boardMesh.position.z = -1.5;
        this.boardGroup.add(boardMesh);

        const deskBacking = new THREE.Mesh(
            new THREE.PlaneGeometry(totalW + 24, totalH + 24),
            new THREE.MeshBasicMaterial({ color: 0x292018 })
        );
        deskBacking.position.z = -2.1;
        this.boardGroup.add(deskBacking);
    }

    /**
     * Generate hand-sketched ink-and-watercolor pine tree, bush & hill textures once
     * so we can scatter a lush hand-drawn forest around rooms that sketches in as you explore!
     */
    _ensureTreeTextures() {
        if (this._treeTextures) return this._treeTextures;

        const makeSketchSprite = (drawFn) => {
            const c = document.createElement('canvas');
            c.width = 96;
            c.height = 96;
            const ctx = c.getContext('2d');
            drawFn(ctx);
            return new THREE.CanvasTexture(c);
        };

        // Variant 1: Hand-sketched tall conifer pine tree
        const pine1 = makeSketchSprite((ctx) => {
            // Soft sage watercolor wash offset slightly like hand-tinted ink art
            ctx.fillStyle = 'rgba(74, 124, 68, 0.55)';
            ctx.beginPath();
            ctx.moveTo(50, 14);
            ctx.lineTo(76, 72);
            ctx.lineTo(24, 72);
            ctx.closePath();
            ctx.fill();

            // Trunk
            ctx.strokeStyle = '#3b2818';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(48, 70);
            ctx.lineTo(48, 86);
            ctx.stroke();

            // 3 tiered hand-inked pine boughs
            ctx.strokeStyle = '#273822';
            ctx.lineWidth = 2.8;
            const tiers = [
                { top: 12, bot: 38, w: 16 },
                { top: 28, bot: 55, w: 22 },
                { top: 44, bot: 72, w: 27 }
            ];
            for (const t of tiers) {
                ctx.beginPath();
                ctx.moveTo(48, t.top);
                ctx.quadraticCurveTo(48 - t.w * 0.5, t.bot - 4, 48 - t.w, t.bot);
                ctx.quadraticCurveTo(48, t.bot - 5, 48 + t.w, t.bot);
                ctx.quadraticCurveTo(48 + t.w * 0.5, t.bot - 4, 48, t.top);
                ctx.stroke();
            }
        });

        // Variant 2: Twin sketched woodland pines + grass tuft
        const pine2 = makeSketchSprite((ctx) => {
            const drawMiniPine = (cx, topY, scale, fill) => {
                ctx.fillStyle = fill;
                ctx.beginPath();
                ctx.moveTo(cx + 2, topY + 2);
                ctx.lineTo(cx + 20 * scale, topY + 52 * scale);
                ctx.lineTo(cx - 18 * scale, topY + 52 * scale);
                ctx.closePath();
                ctx.fill();

                ctx.strokeStyle = '#2b2117';
                ctx.lineWidth = 2.5;
                ctx.beginPath();
                ctx.moveTo(cx, topY + 50 * scale);
                ctx.lineTo(cx, topY + 62 * scale);
                ctx.stroke();

                ctx.beginPath();
                ctx.moveTo(cx, topY);
                ctx.lineTo(cx - 18 * scale, topY + 28 * scale);
                ctx.lineTo(cx - 7 * scale, topY + 26 * scale);
                ctx.lineTo(cx - 21 * scale, topY + 50 * scale);
                ctx.lineTo(cx + 21 * scale, topY + 50 * scale);
                ctx.lineTo(cx + 7 * scale, topY + 26 * scale);
                ctx.lineTo(cx + 18 * scale, topY + 28 * scale);
                ctx.closePath();
                ctx.stroke();
            };
            drawMiniPine(34, 24, 0.85, 'rgba(92, 138, 76, 0.5)');
            drawMiniPine(60, 16, 1.0, 'rgba(64, 112, 62, 0.55)');
        });

        // Variant 3: Hand-sketched cartographic hill / mountain peak with ink hachures
        const hill = makeSketchSprite((ctx) => {
            ctx.fillStyle = 'rgba(156, 134, 98, 0.36)';
            ctx.beginPath();
            ctx.moveTo(48, 22);
            ctx.lineTo(82, 72);
            ctx.lineTo(14, 72);
            ctx.closePath();
            ctx.fill();

            ctx.strokeStyle = '#3b2b1a';
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.moveTo(14, 72);
            ctx.quadraticCurveTo(32, 46, 48, 22);
            ctx.quadraticCurveTo(64, 46, 82, 72);
            ctx.stroke();

            // Ink shadow hachure strokes on right slope
            ctx.lineWidth = 1.8;
            for (let i = 1; i <= 4; i++) {
                const sx = 48 + i * 5;
                const sy = 24 + i * 9;
                ctx.beginPath();
                ctx.moveTo(48 + i * 2, sy - 4);
                ctx.lineTo(sx + 6, sy + 7);
                ctx.stroke();
            }
        });

        this._treeTextures = [pine1, pine2, hill];
        return this._treeTextures;
    }

    /**
     * Scatter hand-drawn pine trees & hills in the spaces around rooms (avoiding room tiles & paths).
     * Each tree belongs to its closest room so the forest "sketches itself onto the paper" as you move!
     */
    _buildHandDrawnForest(posById, isRisk) {
        const textures = this._ensureTreeTextures();
        const rng = this._seededRng(isRisk ? 77123 : 33981);
        const roomEntries = [...posById.entries()];

        // Generate candidate forest clusters in rings around each room clearing
        for (const [roomId, rPos] of roomEntries) {
            const count = isRisk ? 6 : 8;
            for (let i = 0; i < count; i++) {
                const ang = (i / count) * Math.PI * 2 + rng() * 0.65;
                const dist = 24 + rng() * (isRisk ? 24 : 34);
                const tx = rPos.x + Math.cos(ang) * dist;
                const ty = rPos.y + Math.sin(ang) * dist;

                // Keep inside parchment margins
                if (Math.abs(tx) > this.boardW * 0.5 + 18 || Math.abs(ty) > this.boardH * 0.5 + 18) continue;

                // Reject if overlapping any room tile
                let hitsRoom = false;
                let nearestId = roomId;
                let nearestDist = Infinity;
                for (const [otherId, oPos] of roomEntries) {
                    const d = Math.hypot(tx - oPos.x, ty - oPos.y);
                    if (d < 19.5) {
                        hitsRoom = true;
                        break;
                    }
                    if (d < nearestDist) {
                        nearestDist = d;
                        nearestId = otherId;
                    }
                }
                if (hitsRoom) continue;

                // Reject if sitting directly on top of a footpath centerline
                let hitsTunnel = false;
                for (const tun of this.tunnelList) {
                    for (const sampleT of [0.25, 0.5, 0.75]) {
                        const pt = tun.curve.getPoint(sampleT);
                        if (Math.hypot(tx - pt.x, ty - pt.y) < 10.5) {
                            hitsTunnel = true;
                            break;
                        }
                    }
                    if (hitsTunnel) break;
                }
                if (hitsTunnel) continue;

                // Pick pine trees mostly, occasional sketched mountain hill
                const texIdx = rng() < 0.18 ? 2 : (rng() < 0.55 ? 0 : 1);
                const mat = new THREE.SpriteMaterial({
                    map: textures[texIdx],
                    transparent: true,
                    opacity: 0.0,
                    depthWrite: false
                });
                const sprite = new THREE.Sprite(mat);
                const baseScale = (isRisk ? 14.5 : 17.5) + rng() * 6.5;
                sprite.position.set(tx, ty, 0.15);
                sprite.scale.set(0.01, 0.01, 1);
                sprite.visible = false;
                this.sceneryGroup.add(sprite);

                this.treeItems.push({
                    sprite,
                    mat,
                    homeRoom: nearestId,
                    baseScale,
                    staggerMs: Math.floor(rng() * 260),
                    phase: rng() * Math.PI * 2
                });
            }
        }
    }

    _createHandDrawnTunnel(key, u, v, pA, pB, oneWay, posById, isRisk) {
        const group = new THREE.Group();
        const dir = pB.clone().sub(pA);
        const len = dir.length();
        const unit = dir.clone().normalize();
        const perp = new THREE.Vector3(-unit.y, unit.x, 0);

        let curve;
        // Classic Risk Alaska (1) <-> Kamchatka (14): arc cleanly across the northern Arctic Sea!
        if (isRisk && ((u === 1 && v === 14) || (u === 14 && v === 1))) {
            const topY = this.boardH * 0.5 + 24;
            curve = new THREE.CubicBezierCurve3(
                new THREE.Vector3(pA.x, pA.y, 0),
                new THREE.Vector3(pA.x, topY, 0),
                new THREE.Vector3(pB.x, topY, 0),
                new THREE.Vector3(pB.x, pB.y, 0)
            );
        } else {
            // Check if straight chord passes near another room; also add organic hand-drawn trail bend
            let bowOffset = ((u * 7 + v * 13) % 2 === 0 ? 1 : -1) * Math.min(10, len * 0.06);
            for (const [wId, pW] of posById.entries()) {
                if (wId === u || wId === v) continue;
                const rel = pW.clone().sub(pA);
                const proj = rel.dot(unit);
                if (proj > 12 && proj < len - 12) {
                    const signedPerp = rel.dot(perp);
                    if (Math.abs(signedPerp) < 19) {
                        bowOffset = signedPerp >= 0 ? -36 : 36;
                        break;
                    }
                }
            }
            const mid = pA.clone().add(pB).multiplyScalar(0.5).addScaledVector(perp, bowOffset);
            curve = new THREE.QuadraticBezierCurve3(
                new THREE.Vector3(pA.x, pA.y, 0),
                new THREE.Vector3(mid.x, mid.y, 0),
                new THREE.Vector3(pB.x, pB.y, 0)
            );
        }

        // Build slightly wobbly hand-drawn footpath ribbon (supports progressive drawRange reveal!)
        const segs = 24;
        const makeWobblyRibbon = (halfWidth, zOffset, mat) => {
            const positions = [];
            const indices = [];
            for (let i = 0; i <= segs; i++) {
                const t = i / segs;
                const pt = curve.getPoint(t);
                const tan = curve.getTangent(t).normalize();
                const nrm = new THREE.Vector3(-tan.y, tan.x, 0);
                // Hand-inked organic edge wobble (zero at endpoints so it meets room tiles cleanly)
                const env = Math.sin(t * Math.PI);
                const wobble = Math.sin(t * 19 + u * 3 + v) * 1.15 * env;
                const widthJitter = 1.0 + Math.cos(t * 13 + u) * 0.12 * env;
                const center = pt.clone().addScaledVector(nrm, wobble);
                const left = center.clone().addScaledVector(nrm, halfWidth * widthJitter);
                const right = center.clone().addScaledVector(nrm, -halfWidth * widthJitter);
                positions.push(left.x, left.y, zOffset, right.x, right.y, zOffset);
                if (i < segs) {
                    const base = i * 2;
                    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
                }
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            geo.setIndex(indices);
            return new THREE.Mesh(geo, mat);
        };

        const outlineMat = new THREE.MeshBasicMaterial({
            color: 0x3b2818,
            transparent: true,
            opacity: 0.9,
            side: THREE.DoubleSide
        });
        const mat = new THREE.MeshBasicMaterial({
            color: 0x9c825b,
            transparent: true,
            opacity: 0.9,
            side: THREE.DoubleSide
        });

        const outlineMesh = makeWobblyRibbon(3.9, -0.4, outlineMat);
        const roadMesh = makeWobblyRibbon(2.3, -0.2, mat);
        group.add(outlineMesh, roadMesh);

        // Hand-inked center trail dashes (gives footpaths & Risk sea-lanes a hand-drawn map feel!)
        const dashGroup = new THREE.Group();
        const dashMat = new THREE.MeshBasicMaterial({
            color: 0x4a3520,
            transparent: true,
            opacity: 0.45,
            side: THREE.DoubleSide
        });
        for (let i = 2; i <= segs - 2; i += 2) {
            const t = i / segs;
            const pt = curve.getPoint(t);
            const tan = curve.getTangent(t).normalize();
            const dash = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.85), dashMat);
            dash.position.set(pt.x, pt.y, -0.1);
            dash.rotation.z = Math.atan2(tan.y, tan.x);
            dashGroup.add(dash);
        }
        group.add(dashGroup);

        let arrowGroup = null;
        if (oneWay) {
            arrowGroup = new THREE.Group();
            const arrowMat = new THREE.MeshBasicMaterial({ color: 0x1e293b, side: THREE.DoubleSide });
            for (const t of [0.35, 0.65]) {
                const pt = curve.getPoint(t);
                const tan = curve.getTangent(t).normalize();
                const ang = Math.atan2(tan.y, tan.x);
                const chevShape = new THREE.Shape();
                chevShape.moveTo(4.4, 0);
                chevShape.lineTo(-3.2, 3.6);
                chevShape.lineTo(-1.4, 0);
                chevShape.lineTo(-3.2, -3.6);
                chevShape.closePath();
                const chev = new THREE.Mesh(new THREE.ShapeGeometry(chevShape), arrowMat);
                chev.position.set(pt.x, pt.y, -0.05);
                chev.rotation.z = ang;
                arrowGroup.add(chev);
            }
            group.add(arrowGroup);
        }

        return {
            key,
            u,
            v,
            oneWay,
            group,
            outlineMesh,
            roadMesh,
            dashMat,
            totalIndices: segs * 6,
            mat,
            outlineMat,
            arrowGroup,
            curve
        };
    }

    /**
     * Hand-sketched wobbly ink room circle on parchment.
     */
    _createHandDrawnNode(roomId, pos, roomData) {
        const group = new THREE.Group();
        group.position.copy(pos);

        // Hand-wobbled outer ink ring + inner parchment clearing disc
        const makeWobblyDisc = (radius, seedOff, colorHex, z) => {
            const shape = new THREE.Shape();
            const pts = 20;
            for (let i = 0; i < pts; i++) {
                const a = (i / pts) * Math.PI * 2;
                const r = radius + Math.sin(a * 3 + roomId + seedOff) * 0.65 + Math.cos(a * 5 + roomId * 2) * 0.4;
                const x = Math.cos(a) * r;
                const y = Math.sin(a) * r;
                if (i === 0) shape.moveTo(x, y);
                else shape.lineTo(x, y);
            }
            shape.closePath();
            const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 1.0 });
            const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat);
            m.position.z = z;
            return { mesh: m, mat };
        };

        const outer = makeWobblyDisc(13.2, 0, 0x2b1d0e, 0.2);
        const inner = makeWobblyDisc(11.1, 2, 0xfaf3e0, 0.35);
        group.add(outer.mesh, inner.mesh);

        // Hover / Tutorial pulsing highlight ring
        const hoverRing = new THREE.Mesh(
            new THREE.RingGeometry(13.8, 16.8, 24),
            new THREE.MeshBasicMaterial({ color: 0x0284c7, side: THREE.DoubleSide })
        );
        hoverRing.position.z = 0.45;
        hoverRing.visible = false;
        group.add(hoverRing);

        // Hand-lettered room number + sensory pips sprite
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');
        const tex = new THREE.CanvasTexture(canvas);
        const spriteMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
        const labelSprite = new THREE.Sprite(spriteMat);
        labelSprite.scale.set(25, 25, 1);
        labelSprite.position.z = 6.0;
        labelSprite.renderOrder = 10;
        group.add(labelSprite);

        const hitMesh = new THREE.Mesh(
            new THREE.CircleGeometry(15.5, 14),
            new THREE.MeshBasicMaterial({ visible: false })
        );
        hitMesh.position.z = 1.0;
        hitMesh.userData = { roomId };
        group.add(hitMesh);

        const nodeObj = {
            roomId,
            group,
            pos,
            data: roomData,
            outerOct: outer.mesh,
            innerOct: inner.mesh,
            fillMat: inner.mat,
            hoverRing,
            labelSprite,
            canvas,
            ctx,
            tex,
            hitMesh,
            baseLabelOpacity: 1.0
        };
        this._drawNodeBadge(nodeObj, {});
        return nodeObj;
    }

    _drawNodeBadge(nodeObj, clues = {}) {
        const { ctx, tex, roomId, fillMat, outerOct } = nodeObj;
        ctx.clearRect(0, 0, 128, 128);

        if (clues.isCurrent) {
            fillMat.color.setHex(0xcffafe);
            outerOct.material.color.setHex(0x0369a1);
        } else if (clues.isExit) {
            fillMat.color.setHex(0xfef08a);
            outerOct.material.color.setHex(0x92400e);
        } else {
            fillMat.color.setHex(0xf7eed7);
            outerOct.material.color.setHex(0x3b2818);
        }

        // Hand-inked serif room number
        ctx.fillStyle = '#23170b';
        ctx.font = 'bold 48px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(roomId), 64, 68);

        const drawPip = (x, y, fillHex) => {
            ctx.beginPath();
            ctx.arc(x, y, 11, 0, Math.PI * 2);
            ctx.fillStyle = fillHex;
            ctx.fill();
            ctx.lineWidth = 3;
            ctx.strokeStyle = '#23170b';
            ctx.stroke();
        };
        if (clues.nearWumpus) drawPip(34, 22, '#dc2626');
        if (clues.nearPit) drawPip(64, 18, '#0284c7');
        if (clues.nearBats) drawPip(94, 22, '#9333ea');

        tex.needsUpdate = true;
    }

    /**
     * Rebuild clickable local trail signposts around the player's current room for any
     * connected destination room that lies far away (so in the zoomed-in clearing view,
     * every outgoing path clearly shows where it leads and can be clicked directly!).
     * Signposts smoothly fade out as the user zooms out to the full-map view.
     */
    _rebuildTrailSignposts(hunterRoom, exits = []) {
        while (this.signpostGroup.children.length > 0) {
            this.signpostGroup.remove(this.signpostGroup.children[0]);
        }
        this.signpostMeshes = [];
        if (!hunterRoom || !this.nodeMap.has(hunterRoom)) return;

        const hPos = this.nodeMap.get(hunterRoom).pos;

        for (const targetId of exits) {
            if (!this.nodeMap.has(targetId)) continue;
            const tPos = this.nodeMap.get(targetId).pos;
            const dist = hPos.distanceTo(tPos);
            // Only place a close-up trail signpost when the destination room is far across the board
            if (dist < 82) continue;

            const { curve, reverse } = this._findCurveBetween(hunterRoom, targetId);
            const curveLen = curve.getLength() || dist;
            const sampleFrac = Math.min(0.45, 44 / curveLen);
            const u = reverse ? (1 - sampleFrac) : sampleFrac;
            const pt = curve.getPoint(u);
            const tan = curve.getTangent(u).normalize();
            if (reverse) tan.negate();

            const canvas = document.createElement('canvas');
            canvas.width = 128;
            canvas.height = 64;
            const ctx = canvas.getContext('2d');

            // Hand-drawn wooden/parchment trail signpost tag
            ctx.fillStyle = '#fef3c7';
            ctx.strokeStyle = '#78350f';
            ctx.lineWidth = 5;
            ctx.beginPath();
            ctx.rect(10, 10, 108, 44);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#451a03';
            ctx.font = 'bold 28px Georgia, serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const arrowChar = tan.x >= 0 ? `${targetId} →` : `← ${targetId}`;
            ctx.fillText(arrowChar, 64, 33);

            const tex = new THREE.CanvasTexture(canvas);
            const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.95, depthTest: false });
            const sp = new THREE.Sprite(mat);
            sp.position.set(pt.x, pt.y, 4.8);
            sp.scale.set(22, 11, 1);
            sp.renderOrder = 9;
            this.signpostGroup.add(sp);

            const hit = new THREE.Mesh(
                new THREE.CircleGeometry(11, 10),
                new THREE.MeshBasicMaterial({ visible: false })
            );
            hit.position.set(pt.x, pt.y, 1.5);
            hit.userData = { roomId: targetId, isSignpost: true, spriteMat: mat };
            this.signpostGroup.add(hit);
            this.signpostMeshes.push(hit);
        }
    }

    // =========================================================================
    // VISUALLY DISTINCT 2D CHARACTER & HAZARD TOKENS
    // =========================================================================

    _createPlayerToken() {
        const root = new THREE.Group();
        const inner = new THREE.Group();
        root.add(inner);

        const rim = new THREE.Mesh(
            new THREE.CircleGeometry(10.2, 24),
            new THREE.MeshBasicMaterial({ color: 0x082f49 })
        );
        const cloak = new THREE.Mesh(
            new THREE.CircleGeometry(8.6, 24),
            new THREE.MeshBasicMaterial({ color: 0x0284c7 })
        );
        cloak.position.z = 0.1;

        const hoodShape = new THREE.Shape();
        hoodShape.moveTo(0, 6.5);
        hoodShape.lineTo(-6.2, -4.5);
        hoodShape.lineTo(6.2, -4.5);
        hoodShape.closePath();
        const hood = new THREE.Mesh(
            new THREE.ShapeGeometry(hoodShape),
            new THREE.MeshBasicMaterial({ color: 0x16a34a })
        );
        hood.position.z = 0.25;

        const head = new THREE.Mesh(
            new THREE.CircleGeometry(3.4, 16),
            new THREE.MeshBasicMaterial({ color: 0xfde68a })
        );
        head.position.set(0, -0.5, 0.35);

        const bowArc = new THREE.Mesh(
            new THREE.RingGeometry(8.8, 10.6, 16, 1, Math.PI * 0.15, Math.PI * 0.7),
            new THREE.MeshBasicMaterial({ color: 0x92400e, side: THREE.DoubleSide })
        );
        bowArc.position.set(0, 2.5, 0.4);

        const stringLine = new THREE.Mesh(
            new THREE.PlaneGeometry(16.0, 0.8),
            new THREE.MeshBasicMaterial({ color: 0xf8fafc })
        );
        stringLine.position.set(0, 6.8, 0.38);

        const shaft = new THREE.Mesh(
            new THREE.PlaneGeometry(1.3, 11.5),
            new THREE.MeshBasicMaterial({ color: 0xb45309 })
        );
        shaft.position.set(0, 9.5, 0.45);

        const tipShape = new THREE.Shape();
        tipShape.moveTo(0, 17.8);
        tipShape.lineTo(-2.8, 13.5);
        tipShape.lineTo(2.8, 13.5);
        tipShape.closePath();
        const tip = new THREE.Mesh(
            new THREE.ShapeGeometry(tipShape),
            new THREE.MeshBasicMaterial({ color: 0x334155 })
        );
        tip.position.z = 0.5;

        inner.add(rim, cloak, hood, head, bowArc, stringLine, shaft, tip);
        root.position.z = 2.5;
        root.userData = { inner };
        return root;
    }

    _createWumpusToken() {
        const root = new THREE.Group();
        const inner = new THREE.Group();
        root.add(inner);

        const makeStar = (outerR, innerR, spikes, hex, z) => {
            const s = new THREE.Shape();
            for (let i = 0; i < spikes * 2; i++) {
                const r = i % 2 === 0 ? outerR : innerR;
                const a = (i * Math.PI) / spikes;
                const x = Math.cos(a) * r;
                const y = Math.sin(a) * r;
                if (i === 0) s.moveTo(x, y);
                else s.lineTo(x, y);
            }
            s.closePath();
            const m = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshBasicMaterial({ color: hex }));
            m.position.z = z;
            return m;
        };

        inner.add(makeStar(15.8, 10.2, 8, 0x1a0404, 0.0));
        inner.add(makeStar(14.0, 8.8, 8, 0xdc2626, 0.12));

        for (const side of [-1, 1]) {
            const horn = new THREE.Shape();
            horn.moveTo(side * 5.0, 8.0);
            horn.quadraticCurveTo(side * 15.0, 12.0, side * 12.5, 19.5);
            horn.quadraticCurveTo(side * 9.5, 13.5, side * 2.5, 9.8);
            horn.closePath();
            const hMesh = new THREE.Mesh(
                new THREE.ShapeGeometry(horn),
                new THREE.MeshBasicMaterial({ color: 0x0f172a })
            );
            hMesh.position.z = 0.25;
            inner.add(hMesh);
        }

        for (const side of [-1, 1]) {
            const eye = new THREE.Shape();
            eye.moveTo(side * 1.6, 1.8);
            eye.lineTo(side * 6.8, 4.4);
            eye.lineTo(side * 5.6, 1.0);
            eye.closePath();
            const eMesh = new THREE.Mesh(
                new THREE.ShapeGeometry(eye),
                new THREE.MeshBasicMaterial({ color: 0xfef08a })
            );
            eMesh.position.z = 0.3;
            inner.add(eMesh);
        }

        const maw = new THREE.Mesh(
            new THREE.PlaneGeometry(9.6, 4.2),
            new THREE.MeshBasicMaterial({ color: 0x180404 })
        );
        maw.position.set(0, -4.0, 0.28);
        inner.add(maw);

        for (const fx of [-3.2, 0, 3.2]) {
            const fang = new THREE.Shape();
            fang.moveTo(fx - 1.2, -2.0);
            fang.lineTo(fx + 1.2, -2.0);
            fang.lineTo(fx, -5.2);
            fang.closePath();
            const fMesh = new THREE.Mesh(
                new THREE.ShapeGeometry(fang),
                new THREE.MeshBasicMaterial({ color: 0xffffff })
            );
            fMesh.position.z = 0.35;
            inner.add(fMesh);
        }

        root.position.z = 2.8;
        root.userData = { inner };
        return root;
    }

    _createPitToken() {
        const root = new THREE.Group();

        const outerRim = new THREE.Mesh(
            new THREE.CircleGeometry(13.0, 28),
            new THREE.MeshBasicMaterial({ color: 0xd97706 })
        );
        const abyss = new THREE.Mesh(
            new THREE.CircleGeometry(11.4, 28),
            new THREE.MeshBasicMaterial({ color: 0x030305 })
        );
        abyss.position.z = 0.08;
        root.add(outerRim, abyss);

        const swirlGroup = new THREE.Group();
        swirlGroup.position.z = 0.18;
        for (let i = 0; i < 4; i++) {
            const arm = new THREE.Shape();
            arm.moveTo(1.5, 0);
            arm.quadraticCurveTo(6.5, 4.5, 10.2, 1.2);
            arm.quadraticCurveTo(6.0, 6.8, 1.2, 1.8);
            arm.closePath();
            const armMesh = new THREE.Mesh(
                new THREE.ShapeGeometry(arm),
                new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0xfbbf24 : 0xfef3c7 })
            );
            armMesh.rotation.z = (i * Math.PI) / 2;
            swirlGroup.add(armMesh);
        }
        root.add(swirlGroup);

        const core = new THREE.Mesh(
            new THREE.CircleGeometry(3.2, 16),
            new THREE.MeshBasicMaterial({ color: 0x000000 })
        );
        core.position.z = 0.25;
        root.add(core);

        root.position.z = 1.6;
        root.userData = { swirlGroup };
        return root;
    }

    _createBatToken() {
        const root = new THREE.Group();
        const inner = new THREE.Group();
        root.add(inner);

        const buildBatSilhouette = (scale, hex, z) => {
            const s = new THREE.Shape();
            s.moveTo(0, 4.2 * scale);
            s.lineTo(2.4 * scale, 7.6 * scale);
            s.lineTo(4.0 * scale, 3.8 * scale);
            s.quadraticCurveTo(10.5 * scale, 8.2 * scale, 16.5 * scale, 2.5 * scale);
            s.quadraticCurveTo(12.5 * scale, -1.0 * scale, 10.5 * scale, -4.5 * scale);
            s.quadraticCurveTo(6.5 * scale, -1.2 * scale, 4.2 * scale, -5.2 * scale);
            s.quadraticCurveTo(2.0 * scale, -2.5 * scale, 0, -6.0 * scale);
            s.quadraticCurveTo(-2.0 * scale, -2.5 * scale, -4.2 * scale, -5.2 * scale);
            s.quadraticCurveTo(-6.5 * scale, -1.2 * scale, -10.5 * scale, -4.5 * scale);
            s.quadraticCurveTo(-12.5 * scale, -1.0 * scale, -16.5 * scale, 2.5 * scale);
            s.quadraticCurveTo(-10.5 * scale, 8.2 * scale, -4.0 * scale, 3.8 * scale);
            s.lineTo(-2.4 * scale, 7.6 * scale);
            s.closePath();
            const m = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshBasicMaterial({ color: hex }));
            m.position.z = z;
            return m;
        };

        inner.add(buildBatSilhouette(1.08, 0x1e1b4b, 0.0));
        inner.add(buildBatSilhouette(0.95, 0x9333ea, 0.12));

        for (const side of [-1, 1]) {
            const eye = new THREE.Mesh(
                new THREE.CircleGeometry(1.35, 10),
                new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
            );
            eye.position.set(side * 2.0, 1.5, 0.25);
            inner.add(eye);
        }

        root.position.z = 2.4;
        root.userData = { inner };
        return root;
    }

    _createArrowToken() {
        const g = new THREE.Group();
        const shaft = new THREE.Mesh(
            new THREE.PlaneGeometry(2.2, 16),
            new THREE.MeshBasicMaterial({ color: 0x92400e })
        );
        const tipShape = new THREE.Shape();
        tipShape.moveTo(0, 13.0);
        tipShape.lineTo(-4.2, 6.2);
        tipShape.lineTo(4.2, 6.2);
        tipShape.closePath();
        const tip = new THREE.Mesh(
            new THREE.ShapeGeometry(tipShape),
            new THREE.MeshBasicMaterial({ color: 0x334155 })
        );
        tip.position.z = 0.1;

        const fletch = new THREE.Shape();
        fletch.moveTo(0, -4.5);
        fletch.lineTo(-4.0, -9.5);
        fletch.lineTo(0, -7.8);
        fletch.lineTo(4.0, -9.5);
        fletch.closePath();
        const fletchMesh = new THREE.Mesh(
            new THREE.ShapeGeometry(fletch),
            new THREE.MeshBasicMaterial({ color: 0xdc2626 })
        );
        fletchMesh.position.z = 0.1;

        g.add(shaft, tip, fletchMesh);
        g.position.z = 3.5;
        return g;
    }

    // =========================================================================
    // STATE, PROGRESSIVE INK DRAWING, FOG OF WAR, AND ANIMATIONS
    // =========================================================================

    setActive(active) {
        this.active = Boolean(active);
        this.group.visible = this.active;
        if (!this.active) {
            this.cancelAnimations();
        }
    }

    setNodeScale(scale) {
        this.nodeScale = scale;
        const s = scale / 1.5;
        for (const node of this.nodeMap.values()) {
            node.outerOct.scale.setScalar(s);
            node.innerOct.scale.setScalar(s);
            node.hoverRing.scale.setScalar(s);
            node.hitMesh.scale.setScalar(s);
            node.labelSprite.scale.set(25 * s, 25 * s, 1);
        }
        const tokenScale = 0.85 + 0.25 * s;
        this.playerToken.scale.setScalar(tokenScale);
        this.wumpusToken.scale.setScalar(tokenScale);
        this.pitTokens.forEach(p => p.scale.setScalar(tokenScale));
        this.batTokens.forEach(b => b.scale.setScalar(tokenScale));
    }

    getRoomPosition(roomId) {
        const node = this.nodeMap.get(roomId);
        return node ? node.pos.clone() : null;
    }

    getClickableObjects() {
        // Include close-up trail signposts only when zoomed in enough for them to be visible
        if (this._cameraZ < 330 && this.signpostMeshes.length > 0) {
            return [...this.signpostMeshes, ...this.clickableMeshes];
        }
        return this.clickableMeshes;
    }

    setHoveredRoom(roomId) {
        if (this._hoveredRoomId && this._hoveredRoomId !== roomId) {
            this._refreshNodeHighlight(this._hoveredRoomId);
        }
        this._hoveredRoomId = roomId || null;
        if (this._hoveredRoomId) {
            this._refreshNodeHighlight(this._hoveredRoomId);
        }
    }

    setTutorialHighlightRoom(roomId) {
        const prev = this._tutorialRoomId;
        this._tutorialRoomId = roomId || null;
        if (prev) this._refreshNodeHighlight(prev);
        if (this._tutorialRoomId) this._refreshNodeHighlight(this._tutorialRoomId);
    }

    _refreshNodeHighlight(roomId) {
        const node = this.nodeMap.get(roomId);
        if (!node) return;
        const isTut = roomId === this._tutorialRoomId;
        const isHov = roomId === this._hoveredRoomId;
        node.hoverRing.visible = isTut || isHov;
        if (isTut) {
            node.hoverRing.material.color.setHex(0x00ffaa);
        } else if (isHov) {
            node.hoverRing.material.color.setHex(0x0284c7);
        }
        node.labelSprite.material.opacity = isHov ? 1.0 : node.baseLabelOpacity;
    }

    _markRoomRevealed(roomId, nowMs) {
        if (!this._revealedRooms.has(roomId)) {
            this._revealedRooms.add(roomId);
            this._roomInkStart.set(roomId, nowMs);
        }
    }

    _markTunnelRevealed(key, nowMs) {
        if (!this._revealedTunnels.has(key)) {
            this._revealedTunnels.add(key);
            this._tunnelInkStart.set(key, nowMs);
        }
    }

    updateState(status, difficultyMode = 'normal') {
        if (!status || this.nodeMap.size === 0) return;
        const nowMs = performance.now();

        const {
            hunter,
            wumpus,
            pits = [],
            bats = [],
            exits = [],
            entrances = [],
            visited = [],
            sensedClues = {},
            status: gameStatus
        } = status;

        const isGameOver = gameStatus !== 'PLAYING';

        // Reset progressive ink history on a brand-new game (moves === 0 and visited.length <= 1)
        if (status.moves === 0 && visited.length <= 1 && !isGameOver) {
            this._revealedRooms.clear();
            this._roomInkStart.clear();
            this._revealedTunnels.clear();
            this._tunnelInkStart.clear();
        }

        if (!isGameOver && this.activeEventAnim && this.activeEventAnim.type !== 'bat_snatch') {
            this.resetEventTransforms();
        }

        // 1. Position tokens at their rooms
        if (hunter && this.nodeMap.has(hunter) && !this.activeMoveAnim) {
            const p = this.nodeMap.get(hunter).pos;
            this.playerToken.position.set(p.x, p.y, 2.5);
            this.playerToken.visible = true;
        }
        if (wumpus && this.nodeMap.has(wumpus)) {
            const p = this.nodeMap.get(wumpus).pos;
            this.wumpusToken.position.set(p.x, p.y, 2.8);
        }
        pits.forEach((pitRoom, idx) => {
            if (this.pitTokens[idx] && this.nodeMap.has(pitRoom)) {
                const p = this.nodeMap.get(pitRoom).pos;
                this.pitTokens[idx].position.set(p.x, p.y, 1.6);
            }
        });
        bats.forEach((batRoom, idx) => {
            if (this.batTokens[idx] && this.nodeMap.has(batRoom)) {
                const p = this.nodeMap.get(batRoom).pos;
                if (!this.activeEventAnim || this.activeEventAnim.type !== 'bat_snatch') {
                    this.batTokens[idx].position.set(p.x, p.y, 2.4);
                }
            }
        });

        // 2. Token visibility per difficulty
        if (difficultyMode === 'tutorial' || isGameOver) {
            this.wumpusToken.visible = true;
            this.pitTokens.forEach(p => { p.visible = true; });
            this.batTokens.forEach(b => { b.visible = true; });
        } else if (difficultyMode === 'normal') {
            this.wumpusToken.visible = false;
            this.pitTokens.forEach((p, idx) => { p.visible = visited.includes(pits[idx]); });
            this.batTokens.forEach((b, idx) => { b.visible = visited.includes(bats[idx]); });
        } else {
            this.wumpusToken.visible = false;
            this.pitTokens.forEach(p => { p.visible = false; });
            this.batTokens.forEach(b => { b.visible = false; });
        }

        // 3. Room tiles & progressive "hand-drawn ink" fog of war!
        // Unvisited, non-adjacent rooms remain undrawn on the parchment until discovered
        // (unless in Cheat Mode or Game Over, where the whole map inks itself in!).
        const visitedSet = new Set(visited);
        const exitSet = new Set(exits);
        const entranceSet = new Set(entrances);

        // In Normal mode, also keep rooms adjacent to previously visited rooms sketched on the map!
        const seenFromHistory = new Set(visited);
        if (difficultyMode === 'normal' && this._mapData && this._mapData.rooms) {
            for (const vId of visited) {
                const rData = this._mapData.rooms[vId];
                if (rData) {
                    rData.outs.forEach(n => seenFromHistory.add(n));
                    rData.ins.forEach(n => seenFromHistory.add(n));
                }
            }
        }

        for (const [id, node] of this.nodeMap.entries()) {
            const isCurrent = id === hunter;
            const isExit = exitSet.has(id);
            const isEntrance = entranceSet.has(id);
            const isExplored = visitedSet.has(id);

            let visible = false;
            let targetOpacity = 1.0;

            if (difficultyMode === 'hardest') {
                if (isCurrent || isExit || isEntrance || isGameOver) {
                    visible = true;
                    targetOpacity = 1.0;
                }
            } else if (difficultyMode === 'normal') {
                if (isCurrent || isExit || isExplored || isGameOver) {
                    visible = true;
                    targetOpacity = 1.0;
                } else if (seenFromHistory.has(id)) {
                    visible = true;
                    targetOpacity = 0.62;
                } else {
                    visible = false;
                    targetOpacity = 0.0;
                }
            } else {
                // Cheat Mode ('tutorial')
                visible = true;
                targetOpacity = 1.0;
            }

            if (visible) {
                this._markRoomRevealed(id, nowMs);
            }

            node.group.visible = visible;
            node.targetOpacity = targetOpacity;
            node.fillMat.opacity = targetOpacity;
            node.outerOct.material.transparent = targetOpacity < 1.0;
            node.outerOct.material.opacity = targetOpacity;

            const hasToken =
                (id === hunter && this.playerToken.visible) ||
                (id === wumpus && this.wumpusToken.visible) ||
                pits.some((pr, i) => pr === id && this.pitTokens[i] && this.pitTokens[i].visible) ||
                bats.some((br, i) => br === id && this.batTokens[i] && this.batTokens[i].visible);

            node.baseLabelOpacity = hasToken ? Math.min(targetOpacity, 0.42) : targetOpacity;
            node.labelSprite.material.opacity = (id === this._hoveredRoomId) ? 1.0 : node.baseLabelOpacity;

            const clues = sensedClues[id] || {};
            const showClues = (difficultyMode === 'tutorial')
                || (difficultyMode === 'normal' && isExplored)
                || (difficultyMode === 'hardest' && isCurrent);

            this._drawNodeBadge(node, {
                isCurrent,
                isExit,
                nearWumpus: showClues && clues.nearWumpus,
                nearPit: showClues && clues.nearPit,
                nearBats: showClues && clues.nearBats
            });
            this._refreshNodeHighlight(id);
        }

        // 4. Hand-drawn trails & progressive ink reveal
        for (const t of this.tunnelList) {
            const isActiveExit = (t.u === hunter && exitSet.has(t.v)) || (!t.oneWay && t.v === hunter && exitSet.has(t.u));
            const isViewOnly = t.oneWay && t.v === hunter && !exitSet.has(t.u);
            const touchesVisited = visitedSet.has(t.u) || visitedSet.has(t.v);

            if (isActiveExit) {
                t.group.visible = true;
                t.mat.color.setHex(0xeab308);
                t.mat.opacity = 1.0;
                t.outlineMat.opacity = 0.95;
                this._markTunnelRevealed(t.key, nowMs);
            } else if (isViewOnly) {
                t.group.visible = true;
                t.mat.color.setHex(0x38bdf8);
                t.mat.opacity = 0.65;
                t.outlineMat.opacity = 0.55;
                this._markTunnelRevealed(t.key, nowMs);
            } else if (difficultyMode === 'hardest' && !isGameOver) {
                t.group.visible = false;
            } else if (difficultyMode === 'normal' && !isGameOver) {
                if (touchesVisited) {
                    t.group.visible = true;
                    const bothVisited = visitedSet.has(t.u) && visitedSet.has(t.v);
                    t.mat.color.setHex(bothVisited ? 0x856844 : 0xb59e7a);
                    t.mat.opacity = bothVisited ? 0.92 : 0.52;
                    t.outlineMat.opacity = bothVisited ? 0.85 : 0.45;
                    this._markTunnelRevealed(t.key, nowMs);
                } else {
                    t.group.visible = false;
                }
            } else {
                t.group.visible = true;
                t.mat.color.setHex(0x8c7353);
                t.mat.opacity = 0.88;
                t.outlineMat.opacity = 0.82;
                this._markTunnelRevealed(t.key, nowMs);
            }
        }

        // 5. Rebuild close-up trail signposts for distant neighbors
        this._rebuildTrailSignposts(hunter, isGameOver ? [] : exits);
    }

    _findCurveBetween(rA, rB) {
        for (const t of this.tunnelList) {
            if (t.u === rA && t.v === rB) return { curve: t.curve, reverse: false };
            if (t.v === rA && t.u === rB) return { curve: t.curve, reverse: true };
        }
        const pA = this.getRoomPosition(rA) || new THREE.Vector3();
        const pB = this.getRoomPosition(rB) || new THREE.Vector3();
        return {
            curve: new THREE.QuadraticBezierCurve3(pA, pA.clone().lerp(pB, 0.5), pB),
            reverse: false
        };
    }

    animatePlayerMove(roomPath, onComplete) {
        if (!roomPath || roomPath.length < 2) {
            if (onComplete) onComplete();
            return;
        }
        const segments = [];
        for (let i = 0; i < roomPath.length - 1; i++) {
            segments.push(this._findCurveBetween(roomPath[i], roomPath[i + 1]));
        }
        this.activeMoveAnim = {
            segments,
            startTime: performance.now(),
            totalDuration: segments.length * 400,
            onComplete
        };
    }

    animateArrowShoot(flightPath, onComplete) {
        if (!flightPath || flightPath.length < 2) {
            if (onComplete) onComplete();
            return;
        }
        const segments = [];
        for (let i = 0; i < flightPath.length - 1; i++) {
            segments.push(this._findCurveBetween(flightPath[i], flightPath[i + 1]));
        }
        this.arrowToken.visible = true;
        this.activeArrowAnim = {
            segments,
            startTime: performance.now(),
            totalDuration: segments.length * 480,
            onComplete
        };
    }

    playEventAnimation(type, opts = {}) {
        const durations = {
            pit_fall: 4800,
            bat_snatch: 1650,
            wumpus_eat: 1400,
            wumpus_killed: 2700,
            shot_self: 2200
        };
        const anim = {
            type,
            startTime: performance.now(),
            duration: durations[type] || 1400,
            onComplete: opts.onComplete || null
        };

        if (type === 'bat_snatch') {
            const idx = (typeof opts.batIndex === 'number' && opts.batIndex >= 0 && opts.batIndex < this.batTokens.length)
                ? opts.batIndex
                : 0;
            const bat = this.batTokens[idx];
            anim.bat = bat;
            anim.batWasVisible = bat.visible;
            anim.batPos = (opts.batRoom && this.getRoomPosition(opts.batRoom)) || bat.position.clone();
            anim.dropPos = (opts.dropRoom && this.getRoomPosition(opts.dropRoom)) || this.playerToken.position.clone();
            anim.dropped = false;
            bat.visible = true;
        } else if (type === 'wumpus_killed') {
            this._clearFx();
            const palette = [0xf59e0b, 0xef4444, 0x0284c7, 0x9333ea, 0x16a34a, 0xf97316];
            const count = 84;
            const positions = new Float32Array(count * 3);
            const colors = new Float32Array(count * 3);
            const velocities = [];
            for (let i = 0; i < count; i++) {
                const ang = Math.random() * Math.PI * 2;
                const spd = 28 + Math.random() * 56;
                velocities.push({ vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd });
                const c = new THREE.Color(palette[i % palette.length]);
                colors[i * 3] = c.r;
                colors[i * 3 + 1] = c.g;
                colors[i * 3 + 2] = c.b;
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            const mat = new THREE.PointsMaterial({ size: 6.5, vertexColors: true, transparent: true, opacity: 1.0 });
            const pts = new THREE.Points(geo, mat);
            pts.position.set(this.wumpusToken.position.x, this.wumpusToken.position.y, 4.5);
            pts.visible = false;
            this.fxGroup.add(pts);
            this._fireworks = { pts, velocities, mat };
            anim.fireworks = this._fireworks;
        } else if (type === 'shot_self') {
            this._clearFx();
            const ka = this._createArrowToken();
            ka.scale.setScalar(0.55);
            ka.rotation.z = Math.PI / 2;
            ka.position.set(22, -2, 0.8);
            this.playerToken.userData.inner.add(ka);
            this._kneeArrow = ka;
            anim.kneeArrow = ka;
        }

        this.activeEventAnim = anim;
    }

    _clearFx() {
        if (this._fireworks) {
            this.fxGroup.remove(this._fireworks.pts);
            this._fireworks.pts.geometry.dispose();
            this._fireworks.pts.material.dispose();
            this._fireworks = null;
        }
        if (this._kneeArrow && this._kneeArrow.parent) {
            this._kneeArrow.parent.remove(this._kneeArrow);
        }
        this._kneeArrow = null;
    }

    resetEventTransforms() {
        this.activeEventAnim = null;
        this._clearFx();
        const pInner = this.playerToken.userData.inner;
        pInner.scale.setScalar(1);
        pInner.position.set(0, 0, 0);
        const wInner = this.wumpusToken.userData.inner;
        wInner.visible = true;
        wInner.scale.setScalar(1);
        wInner.rotation.z = 0;
        wInner.position.set(0, 0, 0);
    }

    cancelAnimations() {
        this.activeMoveAnim = null;
        this.activeArrowAnim = null;
        this.arrowToken.visible = false;
        this.resetEventTransforms();
    }

    update(timeSec) {
        if (!this.active) return;
        const now = performance.now();

        // 1. Progressive "Ink-Drawing" animations for newly revealed rooms, forest trees, and trails!
        const inkDuration = 520;
        for (const [id, node] of this.nodeMap.entries()) {
            if (!node.group.visible) continue;
            const start = this._roomInkStart.get(id);
            if (start !== undefined) {
                const t = Math.min(1, (now - start) / inkDuration);
                const ease = 1 - Math.pow(1 - t, 3);
                node.group.scale.setScalar(0.35 + 0.65 * ease);
                if (t >= 1) this._roomInkStart.delete(id);
            } else {
                node.group.scale.setScalar(1.0);
            }
        }

        for (const tun of this.tunnelList) {
            if (!tun.group.visible) continue;
            const start = this._tunnelInkStart.get(tun.key);
            if (start !== undefined) {
                const t = Math.min(1, (now - start) / inkDuration);
                const count = Math.max(6, Math.floor((tun.totalIndices * t) / 6) * 6);
                tun.roadMesh.geometry.setDrawRange(0, count);
                tun.outlineMesh.geometry.setDrawRange(0, count);
                if (t >= 1) {
                    tun.roadMesh.geometry.setDrawRange(0, Infinity);
                    tun.outlineMesh.geometry.setDrawRange(0, Infinity);
                    this._tunnelInkStart.delete(tun.key);
                }
            }
        }

        // Forest trees sketch themselves onto the paper around discovered rooms + gentle breeze sway!
        for (const tree of this.treeItems) {
            const roomNode = this.nodeMap.get(tree.homeRoom);
            const shouldShow = Boolean(roomNode && roomNode.group.visible);
            if (!shouldShow) {
                tree.sprite.visible = false;
                continue;
            }
            tree.sprite.visible = true;
            const roomStart = this._roomInkStart.get(tree.homeRoom);
            let inkT = 1.0;
            if (roomStart !== undefined) {
                inkT = Math.max(0, Math.min(1, (now - roomStart - tree.staggerMs) / 420));
            }
            const ease = 1 - Math.pow(1 - inkT, 3);
            const breeze = 1.0 + Math.sin(timeSec * 1.8 + tree.phase) * 0.03;
            const s = Math.max(0.01, tree.baseScale * ease * breeze);
            tree.sprite.scale.set(s, s, 1);
            tree.mat.opacity = 0.88 * ease;
        }

        // Fade out close-up trail signposts smoothly as player zooms out to full-map view!
        const signpostAlpha = THREE.MathUtils.clamp((330 - this._cameraZ) / 90, 0, 0.95);
        this.signpostGroup.visible = signpostAlpha > 0.03;
        for (const hit of this.signpostMeshes) {
            if (hit.userData.spriteMat) {
                hit.userData.spriteMat.opacity = signpostAlpha;
            }
        }

        // 2. Distinct idle animations for 2D tokens
        this.pitTokens.forEach((pit, idx) => {
            if (pit.visible && pit.userData.swirlGroup) {
                pit.userData.swirlGroup.rotation.z = -timeSec * 2.4 + idx;
            }
        });
        this.batTokens.forEach((bat, idx) => {
            if (bat.visible && bat.userData.inner) {
                const flap = 1.0 + 0.14 * Math.sin(timeSec * 11 + idx * 2);
                bat.userData.inner.scale.set(flap, 2.0 - flap * 0.98, 1);
            }
        });
        if (this.wumpusToken.visible && (!this.activeEventAnim || this.activeEventAnim.type !== 'wumpus_killed')) {
            const pulse = 1.0 + 0.06 * Math.sin(timeSec * 3.2);
            this.wumpusToken.userData.inner.scale.setScalar(pulse);
        }
        if (this._tutorialRoomId && this.nodeMap.has(this._tutorialRoomId)) {
            const tNode = this.nodeMap.get(this._tutorialRoomId);
            const pulse = (this.nodeScale / 1.5) * (1.06 + 0.14 * Math.sin(timeSec * 7.0));
            tNode.hoverRing.scale.setScalar(pulse);
        }

        // 3. 2D Player movement along hand-drawn trail
        if (this.activeMoveAnim) {
            const anim = this.activeMoveAnim;
            const rawT = Math.min(1, (now - anim.startTime) / anim.totalDuration);
            const segFloat = rawT * anim.segments.length;
            const idx = Math.min(anim.segments.length - 1, Math.floor(segFloat));
            const localT = segFloat - idx;
            const { curve, reverse } = anim.segments[idx];
            const u = reverse ? (1 - localT) : localT;
            const pt = curve.getPoint(u);
            const tan = curve.getTangent(u).normalize();
            if (reverse) tan.negate();

            this.playerToken.position.set(pt.x, pt.y, 2.5);
            this.playerToken.userData.inner.rotation.z = Math.atan2(tan.y, tan.x) - Math.PI / 2;

            if (rawT >= 1) {
                const cb = anim.onComplete;
                this.activeMoveAnim = null;
                if (cb) cb();
            }
        }

        // 4. 2D Arrow flight along trail
        if (this.activeArrowAnim) {
            const anim = this.activeArrowAnim;
            const rawT = Math.min(1, (now - anim.startTime) / anim.totalDuration);
            const segFloat = rawT * anim.segments.length;
            const idx = Math.min(anim.segments.length - 1, Math.floor(segFloat));
            const localT = segFloat - idx;
            const { curve, reverse } = anim.segments[idx];
            const u = reverse ? (1 - localT) : localT;
            const pt = curve.getPoint(u);
            const tan = curve.getTangent(u).normalize();
            if (reverse) tan.negate();

            this.arrowToken.position.set(pt.x, pt.y, 3.5);
            this.arrowToken.rotation.z = Math.atan2(tan.y, tan.x) - Math.PI / 2;

            if (rawT >= 1) {
                this.arrowToken.visible = false;
                const cb = anim.onComplete;
                this.activeArrowAnim = null;
                if (cb) cb();
            }
        }

        // 5. 2D Dramatic Event Animations
        if (this.activeEventAnim) {
            const ev = this.activeEventAnim;
            const t = Math.min(1, (now - ev.startTime) / ev.duration);
            const pInner = this.playerToken.userData.inner;
            const wInner = this.wumpusToken.userData.inner;

            if (ev.type === 'pit_fall') {
                const rad = (1 - t) * 11.0;
                const ang = t * Math.PI * 10;
                pInner.position.set(Math.cos(ang) * rad, Math.sin(ang) * rad, 0);
                pInner.rotation.z = ang * 1.4;
                pInner.scale.setScalar(Math.max(0.02, 1 - t * 0.96));
            } else if (ev.type === 'bat_snatch') {
                const bat = ev.bat;
                if (t < 0.6) {
                    const ct = t / 0.6;
                    const ease = ct < 0.5 ? 2 * ct * ct : 1 - Math.pow(-2 * ct + 2, 2) / 2;
                    const pos = new THREE.Vector3().lerpVectors(ev.batPos, ev.dropPos, ease);
                    const swoopScale = 1 + Math.sin(ct * Math.PI) * 0.45;
                    this.playerToken.position.set(pos.x, pos.y, 3.2);
                    pInner.scale.setScalar(swoopScale);
                    if (bat) bat.position.set(pos.x, pos.y + 8, 3.6);
                } else {
                    if (!ev.dropped) {
                        ev.dropped = true;
                        this.playerToken.position.set(ev.dropPos.x, ev.dropPos.y, 2.5);
                        pInner.scale.setScalar(1);
                        if (ev.onComplete) ev.onComplete();
                    }
                    const rt = (t - 0.6) / 0.4;
                    const easeR = rt < 0.5 ? 2 * rt * rt : 1 - Math.pow(-2 * rt + 2, 2) / 2;
                    if (bat) {
                        const ret = new THREE.Vector3().lerpVectors(ev.dropPos, ev.batPos, easeR);
                        bat.position.set(ret.x, ret.y, 3.2);
                    }
                }
                if (t >= 1) {
                    pInner.scale.setScalar(1);
                    if (bat) {
                        bat.position.set(ev.batPos.x, ev.batPos.y, 2.4);
                        bat.visible = ev.batWasVisible;
                    }
                    this.activeEventAnim = null;
                }
            } else if (ev.type === 'wumpus_eat') {
                wInner.scale.setScalar(1 + Math.sin(t * Math.PI) * 0.55);
                if (t >= 0.5) {
                    const st = Math.min(1, (t - 0.5) / 0.2);
                    pInner.scale.set(1 + st * 0.6, Math.max(0.15, 1 - st * 0.82), 1);
                }
            } else if (ev.type === 'wumpus_killed') {
                if (t < 0.5) {
                    const dt = t / 0.5;
                    wInner.rotation.z = dt * Math.PI * 5;
                    wInner.scale.setScalar(Math.max(0.25, 1 - dt * 0.7));
                } else {
                    wInner.visible = false;
                    if (ev.fireworks) {
                        const fw = ev.fireworks;
                        fw.pts.visible = true;
                        const bt = (t - 0.5) / 0.5;
                        const posAttr = fw.pts.geometry.attributes.position;
                        for (let i = 0; i < fw.velocities.length; i++) {
                            const v = fw.velocities[i];
                            posAttr.setXYZ(i, v.vx * bt, v.vy * bt, 0);
                        }
                        posAttr.needsUpdate = true;
                        fw.mat.opacity = Math.max(0, 1 - Math.pow(bt, 1.6));
                    }
                }
            } else if (ev.type === 'shot_self') {
                if (t < 0.25) {
                    const ft = t / 0.25;
                    if (ev.kneeArrow) ev.kneeArrow.position.set(22 - ft * 14, -2, 0.8);
                } else if (t < 0.6) {
                    if (ev.kneeArrow) ev.kneeArrow.position.set(8, -2, 0.8);
                    const ct = (t - 0.25) / 0.35;
                    pInner.scale.setScalar(1 - ct * 0.28);
                    pInner.position.x = Math.sin(ct * Math.PI * 6) * 2.2;
                } else {
                    const fallT = (t - 0.6) / 0.4;
                    pInner.position.x = 0;
                    pInner.rotation.z += 0.12 * (1 - fallT);
                    pInner.scale.set(0.95, 0.55, 1);
                }
            }
        }
    }
}
