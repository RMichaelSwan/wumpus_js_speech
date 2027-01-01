import * as THREE from 'three';

/**
 * Flatland 2D Top-Down Map View (activated by selecting the "Flatland" theme).
 * Renders a crisp, flat top-down drafted board map on the XY plane (Z = 0) using each map's
 * planar (x2d, y2d) coordinates, with pan-only camera controls and visually distinct
 * geometric 2D tokens for the Hunter, Wumpus, Bottomless Pits, Super Bats, and Crooked Arrows.
 */
export class FlatlandView {
    constructor(scene) {
        this.scene = scene;
        this.group = new THREE.Group();
        this.group.visible = false;
        this.scene.add(this.group);

        this.active = false;
        this.nodeScale = 1.5;
        this.boardSize = 360; // maps [0..1] -> [-180..+180]

        this.boardGroup = new THREE.Group();
        this.tunnelsGroup = new THREE.Group();
        this.nodesGroup = new THREE.Group();
        this.entitiesGroup = new THREE.Group();
        this.fxGroup = new THREE.Group();

        this.group.add(this.boardGroup, this.tunnelsGroup, this.nodesGroup, this.entitiesGroup, this.fxGroup);

        this.nodeMap = new Map(); // roomId -> { group, pos, hitMesh, baseDisc, rim, hoverRing, labelSprite, clues }
        this.tunnelList = [];     // { u, v, oneWay, mesh, mat, outlineMat, arrowGroup, curve }
        this.clickableMeshes = [];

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
    }

    _to2D(x2d, y2d) {
        // Note: y2d in map_data goes 0 (top) -> 1 (bottom), so invert Y for screen-up (+Y)
        const x = (x2d - 0.5) * this.boardSize;
        const y = (0.5 - y2d) * this.boardSize;
        return new THREE.Vector3(x, y, 0);
    }

    buildMap(mapData) {
        this._mapData = mapData;
        while (this.boardGroup.children.length > 0) this.boardGroup.remove(this.boardGroup.children[0]);
        while (this.tunnelsGroup.children.length > 0) this.tunnelsGroup.remove(this.tunnelsGroup.children[0]);
        while (this.nodesGroup.children.length > 0) this.nodesGroup.remove(this.nodesGroup.children[0]);

        this.nodeMap.clear();
        this.tunnelList = [];
        this.clickableMeshes = [];

        this._buildDraftingBoard();
        if (!mapData || !mapData.rooms) return;

        const rooms = mapData.rooms;

        // 1. Precompute 2D room positions
        const posById = new Map();
        for (const [idStr, room] of Object.entries(rooms)) {
            posById.set(Number(idStr), this._to2D(room.x2d, room.y2d));
        }

        // 2. Build 2D corridors (gently bowing any chord that passes close to an unrelated room)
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
                const tunnelEntry = this._create2DTunnel(u, v, pA, pB, oneWay, posById);
                this.tunnelList.push(tunnelEntry);
                this.tunnelsGroup.add(tunnelEntry.group);
            }
        }

        // 3. Build distinct octagonal drafted room tiles
        for (const [idStr, room] of Object.entries(rooms)) {
            const id = Number(idStr);
            const pos = posById.get(id);
            const nodeObj = this._create2DNode(id, pos, room);
            this.nodeMap.set(id, nodeObj);
            this.nodesGroup.add(nodeObj.group);
            this.clickableMeshes.push(nodeObj.hitMesh);
        }

        this.setNodeScale(this.nodeScale);
    }

    _buildDraftingBoard() {
        // Framed cartographic slate-parchment board with subtle grid lines & corner compass rose
        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 512;
        const ctx = canvas.getContext('2d');

        // Warm slate-parchment background so bright cyan Hunter, crimson Wumpus, violet Bats & black Pits all pop!
        ctx.fillStyle = '#e8dfc8';
        ctx.fillRect(0, 0, 512, 512);

        // Subtle drafted graph-paper grid lines
        ctx.strokeStyle = 'rgba(71, 85, 105, 0.16)';
        ctx.lineWidth = 1;
        for (let g = 32; g < 512; g += 32) {
            ctx.beginPath();
            ctx.moveTo(g, 16);
            ctx.lineTo(g, 496);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(16, g);
            ctx.lineTo(496, g);
            ctx.stroke();
        }

        // Classic double cartographic border
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 6;
        ctx.strokeRect(10, 10, 492, 492);
        ctx.lineWidth = 2;
        ctx.strokeRect(18, 18, 476, 476);

        // Small compass rose watermark in top-right corner
        ctx.fillStyle = 'rgba(51, 65, 85, 0.38)';
        ctx.font = 'bold 16px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('N', 472, 34);
        ctx.beginPath();
        ctx.moveTo(472, 44);
        ctx.lineTo(477, 58);
        ctx.lineTo(472, 54);
        ctx.lineTo(467, 58);
        ctx.closePath();
        ctx.fill();

        const tex = new THREE.CanvasTexture(canvas);
        const boardW = this.boardSize + 84;
        const boardMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(boardW, boardW),
            new THREE.MeshBasicMaterial({ map: tex })
        );
        boardMesh.position.z = -1.5;
        this.boardGroup.add(boardMesh);

        // Subtle dark outer frame backing
        const frameMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(boardW + 18, boardW + 18),
            new THREE.MeshBasicMaterial({ color: 0x1e293b })
        );
        frameMesh.position.z = -2.0;
        this.boardGroup.add(frameMesh);
    }

    _create2DTunnel(u, v, pA, pB, oneWay, posById) {
        const group = new THREE.Group();
        const dir = pB.clone().sub(pA);
        const len = dir.length();
        const unit = dir.clone().normalize();
        const perp = new THREE.Vector3(-unit.y, unit.x, 0);

        // Check if straight segment passes too close to any third room node; if so, bow cleanly around it
        let bowOffset = 0;
        for (const [wId, pW] of posById.entries()) {
            if (wId === u || wId === v) continue;
            const rel = pW.clone().sub(pA);
            const proj = rel.dot(unit);
            if (proj > 12 && proj < len - 12) {
                const signedPerp = rel.dot(perp);
                if (Math.abs(signedPerp) < 18) {
                    bowOffset = signedPerp >= 0 ? -34 : 34;
                    break;
                }
            }
        }

        const mid = pA.clone().add(pB).multiplyScalar(0.5).addScaledVector(perp, bowOffset);
        const curve = new THREE.QuadraticBezierCurve3(
            new THREE.Vector3(pA.x, pA.y, 0),
            new THREE.Vector3(mid.x, mid.y, 0),
            new THREE.Vector3(pB.x, pB.y, 0)
        );

        // Build flat 2D ribbon geometry along the curve (dark border strip + colored inner road strip)
        const makeRibbon = (halfWidth, zOffset, mat) => {
            const segs = bowOffset !== 0 ? 18 : 2;
            const positions = [];
            const indices = [];
            for (let i = 0; i <= segs; i++) {
                const t = i / segs;
                const pt = curve.getPoint(t);
                const tan = curve.getTangent(t).normalize();
                const nrm = new THREE.Vector3(-tan.y, tan.x, 0);
                const left = pt.clone().addScaledVector(nrm, halfWidth);
                const right = pt.clone().addScaledVector(nrm, -halfWidth);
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
            color: 0x1e293b,
            transparent: true,
            opacity: 0.9,
            side: THREE.DoubleSide
        });
        const mat = new THREE.MeshBasicMaterial({
            color: 0x64748b,
            transparent: true,
            opacity: 0.9,
            side: THREE.DoubleSide
        });

        const outlineMesh = makeRibbon(4.2, -0.4, outlineMat);
        const roadMesh = makeRibbon(2.6, -0.2, mat);
        group.add(outlineMesh, roadMesh);

        // Crisp 2D directional chevron arrows along one-way tunnels (pointing u -> v)
        let arrowGroup = null;
        if (oneWay) {
            arrowGroup = new THREE.Group();
            const arrowMat = new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.DoubleSide });
            for (const t of [0.35, 0.65]) {
                const pt = curve.getPoint(t);
                const tan = curve.getTangent(t).normalize();
                const ang = Math.atan2(tan.y, tan.x);
                const chevShape = new THREE.Shape();
                chevShape.moveTo(4.2, 0);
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

        return { u, v, oneWay, group, roadMesh, mat, outlineMat, arrowGroup, curve };
    }

    _create2DNode(roomId, pos, roomData) {
        const group = new THREE.Group();
        group.position.copy(pos);

        // Octagonal cartographic stone tile (8 sides) with crisp dark ink border
        const outerOct = new THREE.Mesh(
            new THREE.CircleGeometry(13.2, 8),
            new THREE.MeshBasicMaterial({ color: 0x0f172a })
        );
        outerOct.rotation.z = Math.PI / 8;
        outerOct.position.z = 0.2;
        group.add(outerOct);

        const fillMat = new THREE.MeshBasicMaterial({
            color: 0xf8fafc,
            transparent: true,
            opacity: 1.0
        });
        const innerOct = new THREE.Mesh(new THREE.CircleGeometry(11.2, 8), fillMat);
        innerOct.rotation.z = Math.PI / 8;
        innerOct.position.z = 0.35;
        group.add(innerOct);

        // Hover / Tutorial pulsing highlight ring
        const hoverRing = new THREE.Mesh(
            new THREE.RingGeometry(13.8, 16.6, 8),
            new THREE.MeshBasicMaterial({ color: 0x0284c7, side: THREE.DoubleSide })
        );
        hoverRing.rotation.z = Math.PI / 8;
        hoverRing.position.z = 0.45;
        hoverRing.visible = false;
        group.add(hoverRing);

        // Crisp room number + sensory clue pips badge
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');
        const tex = new THREE.CanvasTexture(canvas);
        const spriteMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
        const labelSprite = new THREE.Sprite(spriteMat);
        labelSprite.scale.set(25, 25, 1);
        labelSprite.position.z = 6.0; // renders cleanly above entities when hovered!
        labelSprite.renderOrder = 10;
        group.add(labelSprite);

        // Invisible click/tap hit target
        const hitMesh = new THREE.Mesh(
            new THREE.CircleGeometry(15.5, 12),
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
            outerOct,
            innerOct,
            fillMat,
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
            fillMat.color.setHex(0xbae6fd);
            outerOct.material.color.setHex(0x0369a1);
        } else if (clues.isExit) {
            fillMat.color.setHex(0xfef08a);
            outerOct.material.color.setHex(0xb45309);
        } else {
            fillMat.color.setHex(0xf1f5f9);
            outerOct.material.color.setHex(0x1e293b);
        }

        // Crisp room number
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 50px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(roomId), 64, 68);

        // Distinct colored sensory pips along the top edge (with white rim for instant legibility)
        const drawPip = (x, y, fillHex) => {
            ctx.beginPath();
            ctx.arc(x, y, 11, 0, Math.PI * 2);
            ctx.fillStyle = fillHex;
            ctx.fill();
            ctx.lineWidth = 3;
            ctx.strokeStyle = '#0f172a';
            ctx.stroke();
        };
        if (clues.nearWumpus) drawPip(34, 22, '#ef4444'); // Crimson = Wumpus smell
        if (clues.nearPit) drawPip(64, 18, '#0284c7');    // Sky Blue = Pit draft
        if (clues.nearBats) drawPip(94, 22, '#9333ea');   // Violet = Super Bats

        tex.needsUpdate = true;
    }

    // =========================================================================
    // VISUALLY DISTINCT 2D CHARACTER & HAZARD TOKENS
    // =========================================================================

    /**
     * 1. HUNTER: Cyan/Royal-Blue Explorer Shield + Green Ranger Hood + Drawn Wooden Bow!
     */
    _createPlayerToken() {
        const root = new THREE.Group();
        const inner = new THREE.Group();
        root.add(inner);

        // Dark ink outline + bright electric cyan-blue circular ranger medallion
        const rim = new THREE.Mesh(
            new THREE.CircleGeometry(10.2, 24),
            new THREE.MeshBasicMaterial({ color: 0x082f49 })
        );
        const cloak = new THREE.Mesh(
            new THREE.CircleGeometry(8.6, 24),
            new THREE.MeshBasicMaterial({ color: 0x0284c7 })
        );
        cloak.position.z = 0.1;

        // Emerald-green pointed ranger hood/shoulders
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

        // Head circle
        const head = new THREE.Mesh(
            new THREE.CircleGeometry(3.4, 16),
            new THREE.MeshBasicMaterial({ color: 0xfde68a })
        );
        head.position.set(0, -0.5, 0.35);

        // Distinct curved wooden bow + knocked steel-tipped arrow pointing forward (+Y in local inner)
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

    /**
     * 2. WUMPUS: Large Jagged 8-Spiked Crimson Monster Star + Curved Black Demon Horns + Fangs!
     */
    _createWumpusToken() {
        const root = new THREE.Group();
        const inner = new THREE.Group();
        root.add(inner);

        // 8-spiked jagged monster star silhouette (unmistakably distinct from round Hunter & Pit!)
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

        // Curved black demon horns at top-left & top-right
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

        // Angry slanted glowing yellow eyes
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

        // Dark gaping maw + white jagged fangs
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

    /**
     * 3. BOTTOMLESS PIT: Pitch-Black Swirling Whirlpool Spiral + Rotating Amber Blades!
     */
    _createPitToken() {
        const root = new THREE.Group();

        // Outer amber-gold hazard ring + deep pitch-black abyss disc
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

        // Rotating curved amber/white whirlpool spiral arms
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

        // Inner dark core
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

    /**
     * 4. SUPER BATS: Wide Horizontal Scalloped Violet-Purple Bat Wings + Glowing Orange Eyes!
     */
    _createBatToken() {
        const root = new THREE.Group();
        const inner = new THREE.Group();
        root.add(inner);

        const buildBatSilhouette = (scale, hex, z) => {
            const s = new THREE.Shape();
            s.moveTo(0, 4.2 * scale);
            // Right ear + wide scalloped right wing
            s.lineTo(2.4 * scale, 7.6 * scale);
            s.lineTo(4.0 * scale, 3.8 * scale);
            s.quadraticCurveTo(10.5 * scale, 8.2 * scale, 16.5 * scale, 2.5 * scale);
            s.quadraticCurveTo(12.5 * scale, -1.0 * scale, 10.5 * scale, -4.5 * scale);
            s.quadraticCurveTo(6.5 * scale, -1.2 * scale, 4.2 * scale, -5.2 * scale);
            s.quadraticCurveTo(2.0 * scale, -2.5 * scale, 0, -6.0 * scale);
            // Left scalloped wing + left ear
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

        // Glowing orange-yellow bat eyes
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

    /**
     * 5. CROOKED ARROW: Sleek Top-Down Steel-Tipped Dart with Crimson/Gold Fletching!
     */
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
    // STATE, FOG OF WAR, HOVER, AND ANIMATIONS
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
        const s = scale / 1.5; // 1.0 at default 1.5 slider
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
        // Bring room number badge to full opacity when hovered so numbers under tokens are easy to read!
        node.labelSprite.material.opacity = isHov ? 1.0 : node.baseLabelOpacity;
    }

    updateState(status, difficultyMode = 'normal') {
        if (!status || this.nodeMap.size === 0) return;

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

        // 3. Room tiles & fog of war
        const visitedSet = new Set(visited);
        const exitSet = new Set(exits);
        const entranceSet = new Set(entrances);

        for (const [id, node] of this.nodeMap.entries()) {
            const isCurrent = id === hunter;
            const isExit = exitSet.has(id);
            const isEntrance = entranceSet.has(id);
            const isExplored = visitedSet.has(id);

            let visible = true;
            let opacity = 1.0;

            if (difficultyMode === 'hardest') {
                if (isCurrent || isExit || isEntrance || isGameOver) {
                    visible = true;
                    opacity = 1.0;
                } else {
                    visible = false;
                    opacity = 0.0;
                }
            } else if (difficultyMode === 'normal') {
                visible = true;
                opacity = (isCurrent || isExit || isExplored || isGameOver) ? 1.0 : 0.32;
            }

            node.group.visible = visible;
            node.fillMat.opacity = opacity;
            node.outerOct.material.transparent = opacity < 1.0;
            node.outerOct.material.opacity = opacity;

            const hasToken =
                (id === hunter && this.playerToken.visible) ||
                (id === wumpus && this.wumpusToken.visible) ||
                pits.some((pr, i) => pr === id && this.pitTokens[i] && this.pitTokens[i].visible) ||
                bats.some((br, i) => br === id && this.batTokens[i] && this.batTokens[i].visible);

            // Offset/soften number label slightly when occupied so the distinct character token stands out clearly,
            // while restoring full crisp opacity on hover!
            node.baseLabelOpacity = hasToken ? Math.min(opacity, 0.42) : opacity;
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

        // 4. 2D Corridors & fog of war
        for (const t of this.tunnelList) {
            const isActiveExit = (t.u === hunter && exitSet.has(t.v)) || (!t.oneWay && t.v === hunter && exitSet.has(t.u));
            const isViewOnly = t.oneWay && t.v === hunter && !exitSet.has(t.u);

            if (isActiveExit) {
                t.group.visible = true;
                t.mat.color.setHex(0xf59e0b);
                t.mat.opacity = 1.0;
                t.outlineMat.opacity = 0.95;
            } else if (isViewOnly) {
                t.group.visible = true;
                t.mat.color.setHex(0x38bdf8);
                t.mat.opacity = 0.6;
                t.outlineMat.opacity = 0.55;
            } else if (difficultyMode === 'hardest' && !isGameOver) {
                t.group.visible = false;
            } else if (difficultyMode === 'normal' && !isGameOver) {
                t.group.visible = true;
                const bothVisited = visitedSet.has(t.u) && visitedSet.has(t.v);
                t.mat.color.setHex(bothVisited ? 0x475569 : 0x94a3b8);
                t.mat.opacity = bothVisited ? 0.9 : 0.28;
                t.outlineMat.opacity = bothVisited ? 0.85 : 0.22;
            } else {
                t.group.visible = true;
                t.mat.color.setHex(0x64748b);
                t.mat.opacity = 0.88;
                t.outlineMat.opacity = 0.85;
            }
        }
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
            totalDuration: segments.length * 360,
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

        // Distinct idle animations for 2D tokens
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

        // 2D Player movement along corridor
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
            // Local +Y on playerToken points along bow -> rotate to face travel direction!
            this.playerToken.userData.inner.rotation.z = Math.atan2(tan.y, tan.x) - Math.PI / 2;

            if (rawT >= 1) {
                const cb = anim.onComplete;
                this.activeMoveAnim = null;
                if (cb) cb();
            }
        }

        // 2D Arrow flight along corridor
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

        // 2D Dramatic Event Animations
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
