import * as THREE from 'three';

/**
 * First-Person Cave View (secret mode activated by selecting the "Cave" theme).
 * Renders a real-world subterranean cavern (brown dirt floor, gray rock walls & ceiling,
 * green moss clusters, flickering torchlight) with clickable numbered directional arrows
 * for each tunnel, grayed-out view-only arrows, a rotate-around control, and a 3rd-person
 * chase camera behind the arrow when aiming/shooting.
 */
export class FirstPersonCave {
    constructor(scene, camera) {
        this.scene = scene;
        this.camera = camera;
        this.group = new THREE.Group();
        this.group.visible = false;
        this.scene.add(this.group);

        this.active = false;
        this.mode = 'move'; // 'move' or 'shoot'
        this.difficulty = 'normal';
        this.currentYaw = 0;
        this.targetYaw = 0;

        // Interactive directional arrow targets (raycastable)
        this.dynamicGroup = new THREE.Group();
        this.group.add(this.dynamicGroup);
        this.clickableArrows = [];
        this._hoveredArrow = null;

        // 3rd-person chase arrow (visible in shoot mode)
        this.chaseArrow = this._createChaseArrow();
        this.chaseArrow.visible = false;
        this.group.add(this.chaseArrow);

        // Ambient flickering torchlight inside the chamber
        this.torchLight = new THREE.PointLight(0xff9b42, 3.2, 130, 1.4);
        this.torchLight.position.set(0, 16, 4);
        this.group.add(this.torchLight);

        this.mossLight = new THREE.PointLight(0x4ade80, 0.7, 90, 1.8);
        this.mossLight.position.set(-14, 6, -18);
        this.group.add(this.mossLight);

        // Chamber static environment (dirt floor, rock walls, ceiling, stalactites, moss)
        this._buildChamberShell();
        this._lastStatus = null;
        this._lastMapData = null;
        this._aimRoomId = null;
        this._shootPath = [];
    }

    _makeMottledTexture(baseHex, speckleHexes, size = 128) {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = baseHex;
        ctx.fillRect(0, 0, size, size);

        for (let i = 0; i < 420; i++) {
            ctx.fillStyle = speckleHexes[i % speckleHexes.length];
            const x = Math.random() * size;
            const y = Math.random() * size;
            const r = 1 + Math.random() * 4.5;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
        }
        const tex = new THREE.CanvasTexture(canvas);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(4, 4);
        return tex;
    }

    _buildChamberShell() {
        const shell = new THREE.Group();
        const radius = 44;
        const height = 28;

        // 1. Brown Dirt Floor
        const dirtTex = this._makeMottledTexture('#4a3520', ['#3b2816', '#5c4328', '#332415', '#2f4f24']);
        const floorMat = new THREE.MeshStandardMaterial({
            map: dirtTex,
            roughness: 0.96,
            metalness: 0.02
        });
        const floor = new THREE.Mesh(new THREE.CircleGeometry(radius + 2, 24), floorMat);
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = 0;
        shell.add(floor);

        // 2. Gray Rock Cylindrical Walls (open-ended, rendered on inside)
        const rockTex = this._makeMottledTexture('#525861', ['#3f454e', '#646b75', '#2e333b', '#3a4f36']);
        const wallMat = new THREE.MeshStandardMaterial({
            map: rockTex,
            roughness: 0.92,
            metalness: 0.06,
            side: THREE.BackSide,
            flatShading: true
        });
        const walls = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius + 2, height, 18, 3, true), wallMat);
        walls.position.y = height / 2;
        shell.add(walls);

        // 3. Domed Rock Ceiling
        const ceilGeom = new THREE.SphereGeometry(radius + 1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);
        const ceilMat = new THREE.MeshStandardMaterial({
            map: rockTex,
            color: 0x3b4048,
            roughness: 0.95,
            side: THREE.BackSide,
            flatShading: true
        });
        const ceiling = new THREE.Mesh(ceilGeom, ceilMat);
        ceiling.scale.set(1, 0.35, 1);
        ceiling.position.y = height - 4;
        shell.add(ceiling);

        // 4. Hanging Rock Stalactites
        const stalMat = new THREE.MeshStandardMaterial({
            color: 0x5c636e,
            roughness: 0.9,
            flatShading: true
        });
        for (let i = 0; i < 16; i++) {
            const ang = (i / 16) * Math.PI * 2 + 0.15;
            const dist = 12 + (i % 3) * 10;
            const len = 3.5 + (i % 4) * 1.8;
            const cone = new THREE.Mesh(new THREE.ConeGeometry(1.1 + (i % 2) * 0.5, len, 6), stalMat);
            cone.rotation.x = Math.PI;
            cone.position.set(Math.cos(ang) * dist, height - 2 - len * 0.3, Math.sin(ang) * dist);
            shell.add(cone);
        }

        // 5. Lush Green Moss Clusters along floor edges, rocks & boulders
        const mossMat = new THREE.MeshStandardMaterial({
            color: 0x2f7d32,
            emissive: 0x0a210c,
            roughness: 0.95,
            flatShading: true
        });
        const boulderMat = new THREE.MeshStandardMaterial({
            color: 0x626973,
            roughness: 0.92,
            flatShading: true
        });
        for (let i = 0; i < 22; i++) {
            const ang = (i / 22) * Math.PI * 2;
            const r = radius - 3.5 - (i % 3) * 2.2;
            const moss = new THREE.Mesh(new THREE.DodecahedronGeometry(2.2 + (i % 3) * 0.9, 0), mossMat);
            moss.scale.set(1.4, 0.55, 1.2);
            moss.position.set(Math.cos(ang) * r, 0.7, Math.sin(ang) * r);
            shell.add(moss);

            if (i % 3 === 0) {
                const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6, 0), boulderMat);
                rock.scale.set(1.1, 0.75, 1.0);
                rock.position.set(Math.cos(ang + 0.14) * (r - 2), 1.3, Math.sin(ang + 0.14) * (r - 2));
                shell.add(rock);
            }
        }

        this.group.add(shell);
    }

    _createChaseArrow() {
        const g = new THREE.Group();
        const shaft = new THREE.Mesh(
            new THREE.CylinderGeometry(0.32, 0.32, 10, 8),
            new THREE.MeshStandardMaterial({ color: 0xd97706, emissive: 0x451a03, roughness: 0.5 })
        );
        shaft.rotation.x = Math.PI / 2;
        g.add(shaft);

        const tip = new THREE.Mesh(
            new THREE.ConeGeometry(1.1, 2.8, 8),
            new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xca8a04, metalness: 0.7, roughness: 0.25 })
        );
        tip.rotation.x = -Math.PI / 2;
        tip.position.z = -6.0;
        g.add(tip);

        // Glowing fletching feathers
        const fletchMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide });
        const f1 = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.4), fletchMat);
        f1.position.set(0, 0.6, 4.2);
        f1.rotation.y = Math.PI / 2;
        const f2 = f1.clone();
        f2.rotation.z = Math.PI / 2;
        g.add(f1, f2);

        return g;
    }

    _createNumberedArrowMesh(roomId, isViewOnly = false, isDecoy = false) {
        const g = new THREE.Group();

        // 3D Arrow pointing forward down the tunnel (-Z in local group)
        const baseColor = isViewOnly ? 0x64748b : (this.mode === 'shoot' ? 0xf97316 : 0xfbbf24);
        const emissiveColor = isViewOnly ? 0x1e293b : (this.mode === 'shoot' ? 0x7c2d12 : 0x78350f);

        const mat = new THREE.MeshStandardMaterial({
            color: baseColor,
            emissive: emissiveColor,
            roughness: 0.4,
            metalness: 0.35,
            transparent: isViewOnly,
            opacity: isViewOnly ? 0.55 : 1.0
        });

        const stem = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.4, 5.2), mat);
        stem.position.set(0, 0, 1.5);
        g.add(stem);

        const head = new THREE.Mesh(new THREE.ConeGeometry(2.6, 4.2, 4), mat);
        head.rotation.x = -Math.PI / 2;
        head.rotation.y = Math.PI / 4;
        head.position.set(0, 0, -2.8);
        g.add(head);

        // Numbered badge floating cleanly above the arrow
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');

        ctx.beginPath();
        ctx.arc(64, 60, 44, 0, Math.PI * 2);
        ctx.fillStyle = isViewOnly ? 'rgba(71, 85, 105, 0.85)' : (this.mode === 'shoot' ? '#fb923c' : '#fde047');
        ctx.fill();
        ctx.lineWidth = 6;
        ctx.strokeStyle = isViewOnly ? '#94a3b8' : '#1e293b';
        ctx.stroke();

        ctx.fillStyle = isViewOnly ? '#cbd5e1' : '#0f172a';
        ctx.font = 'bold 48px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(roomId), 64, 60);

        if (isViewOnly) {
            ctx.fillStyle = '#e2e8f0';
            ctx.font = 'bold 16px Arial, sans-serif';
            ctx.fillText('VIEW ONLY', 64, 116);
        }

        const tex = new THREE.CanvasTexture(canvas);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
        sprite.position.set(0, 5.2, 0);
        sprite.scale.set(7.5, 7.5, 1);
        g.add(sprite);

        // Invisible larger hit box for effortless clicking/tapping on mobile
        const hitBox = new THREE.Mesh(
            new THREE.BoxGeometry(9.5, 11, 10),
            new THREE.MeshBasicMaterial({ visible: false })
        );
        hitBox.position.set(0, 2.5, 0);
        hitBox.userData = { roomId, isViewOnly, isDecoy, arrowGroup: g, mat };
        g.add(hitBox);

        return { group: g, hitBox, mat };
    }

    _createTunnelArchway(angle, isViewOnly = false) {
        const arch = new THREE.Group();
        const r = 41.5;

        // Dark recessed tunnel mouth
        const mouth = new THREE.Mesh(
            new THREE.CylinderGeometry(7.2, 7.8, 18, 12, 1, true),
            new THREE.MeshStandardMaterial({
                color: isViewOnly ? 0x1e293b : 0x090b0f,
                roughness: 1.0,
                side: THREE.BackSide
            })
        );
        mouth.rotation.x = Math.PI / 2;
        mouth.position.set(0, 7.5, -8);
        arch.add(mouth);

        // Dark back cap
        const cap = new THREE.Mesh(
            new THREE.CircleGeometry(7.4, 12),
            new THREE.MeshBasicMaterial({ color: 0x030406 })
        );
        cap.position.set(0, 7.5, -16.8);
        arch.add(cap);

        // Stone arch rim + moss stones
        const rimMat = new THREE.MeshStandardMaterial({
            color: isViewOnly ? 0x64748b : 0x5c6470,
            roughness: 0.9,
            flatShading: true
        });
        const rim = new THREE.Mesh(new THREE.TorusGeometry(7.8, 1.5, 7, 14, Math.PI), rimMat);
        rim.position.set(0, 7.5, 0.5);
        arch.add(rim);

        // Position archway around chamber wall facing inward
        arch.position.set(Math.sin(angle) * r, 0, -Math.cos(angle) * r);
        arch.rotation.y = -angle;
        return arch;
    }

    _createMiniEntity(type) {
        const g = new THREE.Group();
        if (type === 'wumpus') {
            const body = new THREE.Mesh(
                new THREE.DodecahedronGeometry(3.8, 0),
                new THREE.MeshStandardMaterial({ color: 0x2a0808, emissive: 0x450a0a, flatShading: true })
            );
            body.position.y = 4.2;
            g.add(body);
            const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff2200 });
            const eL = new THREE.Mesh(new THREE.SphereGeometry(0.65, 8, 8), eyeMat);
            eL.position.set(-1.3, 5.2, 3.2);
            const eR = eL.clone();
            eR.position.x = 1.3;
            g.add(eL, eR);
        } else if (type === 'pit') {
            const hole = new THREE.Mesh(
                new THREE.CircleGeometry(4.2, 16),
                new THREE.MeshBasicMaterial({ color: 0x000000 })
            );
            hole.rotation.x = -Math.PI / 2;
            hole.position.y = 0.25;
            g.add(hole);
            const rim = new THREE.Mesh(
                new THREE.TorusGeometry(4.3, 0.4, 8, 20),
                new THREE.MeshBasicMaterial({ color: 0xffa726 })
            );
            rim.rotation.x = Math.PI / 2;
            rim.position.y = 0.3;
            g.add(rim);
        } else if (type === 'bats') {
            const batMat = new THREE.MeshStandardMaterial({ color: 0x7e22ce, emissive: 0x3b0764 });
            for (let i = -1; i <= 1; i += 2) {
                const b = new THREE.Mesh(new THREE.SphereGeometry(1.4, 8, 8), batMat);
                b.position.set(i * 2.5, 11.5 + (i > 0 ? 1 : 0), 0);
                g.add(b);
            }
        }
        return g;
    }

    setActive(active) {
        this.active = Boolean(active);
        this.group.visible = this.active;
        if (this.active) {
            this.currentYaw = 0;
            this.targetYaw = 0;
            this._applyCameraPose();
        }
    }

    setMode(mode, shootPath = []) {
        this.mode = mode === 'shoot' ? 'shoot' : 'move';
        this._shootPath = [...shootPath];
        this.chaseArrow.visible = (this.mode === 'shoot');
        this.rebuildRoom();
    }

    setDifficulty(mode) {
        this.difficulty = mode;
        this.rebuildRoom();
    }

    rotateYaw(deltaRadians) {
        this.targetYaw += deltaRadians;
    }

    updateState(status, mapData) {
        this._lastStatus = status;
        this._lastMapData = mapData;
        this.rebuildRoom();
    }

    /**
     * Reconstruct tunnel archways, numbered directional arrows, and miniature entities
     * for either the player's current room (Move mode) or the arrow's current preview room (Shoot mode).
     */
    rebuildRoom() {
        while (this.dynamicGroup.children.length > 0) {
            this.dynamicGroup.remove(this.dynamicGroup.children[0]);
        }
        this.clickableArrows = [];
        this._hoveredArrow = null;

        if (!this._lastStatus || !this._lastMapData) return;
        const status = this._lastStatus;
        const rooms = this._lastMapData.rooms;

        // Determine which room we are viewing from
        const isShootMode = this.mode === 'shoot';
        const previewRoomId = isShootMode && this._shootPath.length > 0
            ? this._shootPath[this._shootPath.length - 1]
            : status.hunter;
        const roomData = rooms[previewRoomId];
        if (!roomData) return;

        // Build list of directional options:
        // In Shoot mode on Hardest difficulty, for steps BEYOND what the player directly sees (shootPath.length >= 1),
        // present 3 numbered options (mixing real neighbors with plausible decoys so mistakes are possible, as in text mode!).
        let options = [];
        const isBeyondSightInHard = isShootMode && this.difficulty === 'hardest' && this._shootPath.length >= 1;

        if (isBeyondSightInHard) {
            const realPassages = [...new Set([...roomData.outs, ...roomData.ins])].filter(
                r => r !== (this._shootPath.length >= 2 ? this._shootPath[this._shootPath.length - 2] : status.hunter)
            );
            const chosen = [];
            if (realPassages.length > 0) chosen.push(realPassages[0]);
            if (realPassages.length > 1) chosen.push(realPassages[1]);

            // Fill remaining slots up to 3 with deterministic decoy room numbers
            let seedVal = (previewRoomId * 7 + this._shootPath.length * 13) % 20 + 1;
            while (chosen.length < 3) {
                if (seedVal !== previewRoomId && !chosen.includes(seedVal)) {
                    chosen.push(seedVal);
                }
                seedVal = (seedVal % 20) + 1;
            }
            // Deterministic shuffle so the real passage isn't always first
            chosen.sort((a, b) => ((a * 17 + previewRoomId) % 23) - ((b * 17 + previewRoomId) % 23));
            options = chosen.map(id => ({ roomId: id, isViewOnly: false, isDecoy: !realPassages.includes(id) }));
        } else {
            const exits = [...roomData.outs];
            const entrancesOnly = roomData.ins.filter(x => !exits.includes(x));
            for (const id of exits) {
                options.push({ roomId: id, isViewOnly: false, isDecoy: false });
            }
            for (const id of entrancesOnly) {
                // In shoot mode you CAN shoot through entrances too; in move mode they are grayed-out view-only
                options.push({ roomId: id, isViewOnly: !isShootMode, isDecoy: false });
            }
        }

        // Place first 2-3 options in front (-42°, 0°, +42°), and extra options behind (145°, -145°)
        const bearings = options.length <= 3
            ? [-0.72, 0, 0.72].slice(0, options.length)
            : [-0.72, 0, 0.72, 2.55, -2.55, Math.PI].slice(0, options.length);

        const showEntities = this.difficulty === 'tutorial' || status.status !== 'PLAYING';

        options.forEach((opt, idx) => {
            const angle = bearings[idx] !== undefined ? bearings[idx] : (idx * Math.PI * 2) / options.length;
            const arch = this._createTunnelArchway(angle, opt.isViewOnly);
            this.dynamicGroup.add(arch);

            // Place numbered directional arrow along the passage floor leading into the archway
            const { group: arrowGroup, hitBox } = this._createNumberedArrowMesh(opt.roomId, opt.isViewOnly, opt.isDecoy);
            const arrowDist = 25;
            arrowGroup.position.set(Math.sin(angle) * arrowDist, 4.5, -Math.cos(angle) * arrowDist);
            arrowGroup.rotation.y = -angle;
            this.dynamicGroup.add(arrowGroup);
            this.clickableArrows.push(hitBox);

            // Show miniature scaled entity down the tunnel if Cheat Mode or Game Over
            if (showEntities) {
                let entityType = null;
                if (opt.roomId === status.wumpus) entityType = 'wumpus';
                else if (status.pits.includes(opt.roomId)) entityType = 'pit';
                else if (status.bats.includes(opt.roomId)) entityType = 'bats';

                if (entityType) {
                    const mini = this._createMiniEntity(entityType);
                    const eDist = 35;
                    mini.position.set(Math.sin(angle) * eDist, 0, -Math.cos(angle) * eDist);
                    mini.rotation.y = -angle;
                    this.dynamicGroup.add(mini);
                }
            }
        });
    }

    getClickableObjects() {
        return this.clickableArrows;
    }

    setHoveredHitBox(hitBox) {
        if (this._hoveredArrow && this._hoveredArrow !== hitBox) {
            this._hoveredArrow.userData.arrowGroup.scale.setScalar(1.0);
        }
        this._hoveredArrow = hitBox;
        if (hitBox && !hitBox.userData.isViewOnly) {
            hitBox.userData.arrowGroup.scale.setScalar(1.16);
        }
    }

    _applyCameraPose() {
        if (!this.active) return;
        const sinY = Math.sin(this.currentYaw);
        const cosY = Math.cos(this.currentYaw);

        if (this.mode === 'shoot') {
            // 3rd-person chase view slightly behind and above the glowing arrow
            const camDist = 20;
            this.camera.position.set(-sinY * camDist, 12.5, cosY * camDist);
            this.camera.lookAt(sinY * 22, 6.0, -cosY * 22);

            this.chaseArrow.position.set(-sinY * 6, 8.2, cosY * 6);
            this.chaseArrow.rotation.y = -this.currentYaw;
        } else {
            // 1st-person eye level inside the cavern chamber
            const camDist = 11;
            this.camera.position.set(-sinY * camDist, 9.2, cosY * camDist);
            this.camera.lookAt(sinY * 32, 7.2, -cosY * 32);
        }
    }

    update(time) {
        if (!this.active) return;

        // Smoothly interpolate camera yaw toward targetYaw
        const diff = this.targetYaw - this.currentYaw;
        if (Math.abs(diff) > 0.001) {
            this.currentYaw += diff * 0.14;
        } else {
            this.currentYaw = this.targetYaw;
        }

        // Flickering warm torchlight
        this.torchLight.intensity = 3.0 + Math.sin(time * 9.5) * 0.25 + Math.cos(time * 17.0) * 0.15;

        // Gentle hover bob on the 3rd-person arrow
        if (this.chaseArrow.visible) {
            this.chaseArrow.position.y = 8.2 + Math.sin(time * 4.5) * 0.45;
        }

        this._applyCameraPose();
    }
}
