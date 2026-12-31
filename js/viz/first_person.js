import * as THREE from 'three';

/**
 * First-Person Cave View (secret mode activated by selecting the "Cave" theme).
 * Renders a real-world subterranean cavern (brown dirt floor, gray rock walls & ceiling,
 * green moss clusters, flickering torchlight) shaped to match the current map topology,
 * with per-room randomized visuals, open receding tunnels at true 3D cardinal directions
 * and uphill/downhill slopes, a first-person bow viewmodel, tunnel walking animation,
 * off-screen numbered tunnel indicators, and a 3rd-person chase camera behind a steel-tipped
 * arrow when aiming/shooting.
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

        // Per-room static chamber shell (rebuilt per room for visual variety & map shape)
        this.shellGroup = new THREE.Group();
        this.group.add(this.shellGroup);
        this._shellSignature = null;

        // Interactive tunnels, directional arrows, and miniature entities
        this.dynamicGroup = new THREE.Group();
        this.group.add(this.dynamicGroup);
        this.clickableArrows = [];
        this._currentOptions = []; // { roomId, angle, slope, isViewOnly, isDecoy }
        this._hoveredArrow = null;

        // First-person right-hand bow viewmodel (visible in move mode)
        this.bowGroup = this._createBowViewmodel();
        this.group.add(this.bowGroup);

        // 3rd-person chase arrow (visible in shoot mode)
        this.chaseArrow = this._createChaseArrow();
        this.chaseArrow.visible = false;
        this.group.add(this.chaseArrow);

        // Ambient flickering torchlight inside the chamber
        this.torchLight = new THREE.PointLight(0xff9b42, 3.4, 150, 1.35);
        this.torchLight.position.set(0, 17, 4);
        this.group.add(this.torchLight);

        this.mossLight = new THREE.PointLight(0x4ade80, 0.85, 110, 1.7);
        this.mossLight.position.set(-14, 7, -18);
        this.group.add(this.mossLight);

        // Walk / arrow-flight animation state
        this._walkAnim = null;
        this._arrowFlightAnim = null;
        this._lastRoomId = null;
        this._lastStatus = null;
        this._lastMapData = null;
        this._shootPath = [];
        this._time = 0;
    }

    /**
     * Deterministic fast PRNG (Mulberry32) so each room has consistent unique visuals.
     */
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

    _normalizeAngle(a) {
        let res = a;
        while (res > Math.PI) res -= Math.PI * 2;
        while (res < -Math.PI) res += Math.PI * 2;
        return res;
    }

    _makeMottledTexture(baseHex, speckleHexes, rng, size = 128) {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = baseHex;
        ctx.fillRect(0, 0, size, size);

        for (let i = 0; i < 420; i++) {
            ctx.fillStyle = speckleHexes[Math.floor(rng() * speckleHexes.length)];
            const x = rng() * size;
            const y = rng() * size;
            const r = 1.5 + rng() * 6.5;
            ctx.globalAlpha = 0.25 + rng() * 0.45;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1.0;

        const tex = new THREE.CanvasTexture(canvas);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(4, 4);
        return tex;
    }

    /**
     * Build a unique chamber shell per (mapName, roomId) whose floor, walls, and ceiling
     * reflect the geometry of the current map (curved/twisted on Möbius, sloped/domed on
     * Dodecahedron & Risk, wet sloped basin on Waterslide).
     */
    _rebuildChamberShell(roomId, mapName) {
        const sig = `${mapName}:${roomId}`;
        if (this._shellSignature === sig) return;
        this._shellSignature = sig;

        while (this.shellGroup.children.length > 0) {
            this.shellGroup.remove(this.shellGroup.children[0]);
        }

        // Seed from mapName + roomId
        let mapHash = 17;
        for (let i = 0; i < mapName.length; i++) {
            mapHash = (mapHash * 31 + mapName.charCodeAt(i)) >>> 0;
        }
        const rng = this._seededRng(mapHash ^ (roomId * 2654435761));

        // Per-room color palette variation (brown dirt, gray rock, green moss)
        const dirtPalettes = [
            ['#5c3d28', ['#3b2416', '#744f34', '#4a3220', '#2d4a22']],
            ['#523726', ['#332014', '#6b4731', '#422c1d', '#365314']],
            ['#64432b', ['#452b19', '#7c563a', '#4d3623', '#2f5226']],
            ['#4b3425', ['#2e1e14', '#634532', '#3d2a1e', '#1f4421']],
            ['#5d4230', ['#3c291c', '#775640', '#493324', '#385c27']]
        ];
        const rockPalettes = [
            ['#525861', ['#3b4048', '#68707c', '#2e333a', '#3f6212']],
            ['#4b535e', ['#333942', '#646e7d', '#282d35', '#2d5a27']],
            ['#595b5e', ['#3f4144', '#717478', '#303236', '#365314']],
            ['#4a5054', ['#32373a', '#626a6f', '#272b2e', '#2e5929']],
            ['#565350', ['#3c3936', '#6e6a66', '#2e2b29', '#3f6212']]
        ];
        const dPal = dirtPalettes[Math.floor(rng() * dirtPalettes.length)];
        const rPal = rockPalettes[Math.floor(rng() * rockPalettes.length)];

        const dirtTex = this._makeMottledTexture(dPal[0], dPal[1], rng);
        const rockTex = this._makeMottledTexture(rPal[0], rPal[1], rng);

        const chamberR = 44 + (rng() - 0.5) * 4;
        const wallH = 30 + (rng() - 0.5) * 4;
        const twistPhase = rng() * Math.PI * 2;

        // Helper for map-shaped floor elevation at (x, z)
        const floorHeightAt = (x, z) => {
            const dist = Math.hypot(x, z);
            const normR = Math.min(1, dist / chamberR);
            const ang = Math.atan2(x, -z);
            if (mapName === 'mobius') {
                // Saddle-curved & twisted Möbius strip floor
                return Math.sin(ang * 2 + twistPhase) * 3.8 * normR + Math.cos(ang - twistPhase) * 1.4 * normR;
            } else if (mapName === 'waterslide') {
                // Gently banked wet stone basin sloping down forward
                return -normR * normR * 2.2 - (z / chamberR) * 1.6;
            } else {
                // Dodecahedron / Risk: subtle convex stone mound so passages dip/rise around the chamber
                return -normR * normR * 2.4 + Math.sin(ang * 3 + roomId) * 0.9 * normR;
            }
        };

        // 1. Subdivided terrain floor shaped to match the map
        const floorGeo = new THREE.PlaneGeometry(chamberR * 2.25, chamberR * 2.25, 24, 24);
        floorGeo.rotateX(-Math.PI / 2);
        const fPos = floorGeo.attributes.position;
        for (let i = 0; i < fPos.count; i++) {
            const x = fPos.getX(i);
            const z = fPos.getZ(i);
            const bump = (Math.sin(x * 0.25 + roomId) * Math.cos(z * 0.25 + roomId * 2)) * 0.45;
            fPos.setY(i, floorHeightAt(x, z) + bump);
        }
        floorGeo.computeVertexNormals();

        const floorMat = new THREE.MeshStandardMaterial({
            map: dirtTex,
            roughness: mapName === 'waterslide' ? 0.52 : 0.95,
            metalness: mapName === 'waterslide' ? 0.12 : 0.03
        });
        const floor = new THREE.Mesh(floorGeo, floorMat);
        this.shellGroup.add(floor);

        // 2. Irregular rocky chamber walls shaped to match map curvature
        const wallGeo = new THREE.CylinderGeometry(chamberR * 0.95, chamberR * 1.04, wallH, 28, 6, true);
        const wPos = wallGeo.attributes.position;
        for (let i = 0; i < wPos.count; i++) {
            const x = wPos.getX(i);
            const y = wPos.getY(i);
            const z = wPos.getZ(i);
            const ang = Math.atan2(x, z);
            const jitter = 1.0 + Math.sin(ang * 5 + roomId) * 0.04 + Math.cos(y * 0.35 + roomId) * 0.035;
            wPos.setX(i, x * jitter);
            wPos.setZ(i, z * jitter);
            if (mapName === 'mobius') {
                wPos.setY(i, y + Math.sin(ang * 2 + twistPhase) * 3.0);
            }
        }
        wallGeo.computeVertexNormals();

        const wallMat = new THREE.MeshStandardMaterial({
            map: rockTex,
            roughness: mapName === 'waterslide' ? 0.65 : 0.92,
            metalness: mapName === 'waterslide' ? 0.1 : 0.05,
            side: THREE.BackSide,
            flatShading: true
        });
        const wall = new THREE.Mesh(wallGeo, wallMat);
        wall.position.y = wallH * 0.5 - 2;
        this.shellGroup.add(wall);

        // 3. Domed/curved rock ceiling
        const ceilGeo = new THREE.SphereGeometry(chamberR * 1.06, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
        const cPos = ceilGeo.attributes.position;
        for (let i = 0; i < cPos.count; i++) {
            const x = cPos.getX(i);
            const y = cPos.getY(i);
            const z = cPos.getZ(i);
            if (mapName === 'mobius') {
                const ang = Math.atan2(x, -z);
                cPos.setY(i, y + Math.sin(ang * 2 + twistPhase) * 3.2);
            }
        }
        ceilGeo.computeVertexNormals();
        const ceil = new THREE.Mesh(ceilGeo, wallMat);
        ceil.position.y = wallH - 12;
        ceil.scale.set(1, 0.5, 1);
        this.shellGroup.add(ceil);

        // 4. Randomized stalactites hanging from ceiling
        const stalMat = new THREE.MeshStandardMaterial({
            color: rng() > 0.5 ? 0x626a75 : 0x565d66,
            roughness: 0.88,
            flatShading: true
        });
        const stalCount = 12 + Math.floor(rng() * 10);
        for (let i = 0; i < stalCount; i++) {
            const ang = rng() * Math.PI * 2;
            const r = 10 + rng() * (chamberR - 14);
            const len = 4.0 + rng() * 9.5;
            const cone = new THREE.Mesh(new THREE.ConeGeometry(0.9 + rng() * 1.3, len, 6), stalMat);
            cone.rotation.x = Math.PI;
            const ceilY = wallH - 2.5 - (r / chamberR) * 4;
            cone.position.set(Math.cos(ang) * r, ceilY - len * 0.45, Math.sin(ang) * r);
            this.shellGroup.add(cone);
        }

        // 5. Randomized green moss clusters, boulders & occasional cave crystals
        const mossPalette = [0x3f6212, 0x2f5e24, 0x4d7c0f, 0x166534];
        const boulderMat = new THREE.MeshStandardMaterial({
            color: 0x4b5563,
            roughness: 0.94,
            flatShading: true
        });
        const crystalColor = [0x38bdf8, 0xa855f7, 0x34d399, 0xfbbf24][Math.floor(rng() * 4)];
        const crystalMat = new THREE.MeshStandardMaterial({
            color: crystalColor,
            emissive: crystalColor,
            emissiveIntensity: 0.35,
            roughness: 0.25,
            metalness: 0.2,
            flatShading: true
        });

        const propCount = 14 + Math.floor(rng() * 10);
        for (let i = 0; i < propCount; i++) {
            const ang = rng() * Math.PI * 2;
            const r = chamberR - 5 - rng() * 11;
            const px = Math.cos(ang) * r;
            const pz = Math.sin(ang) * r;
            const py = floorHeightAt(px, pz);

            const mossMat = new THREE.MeshStandardMaterial({
                color: mossPalette[Math.floor(rng() * mossPalette.length)],
                roughness: 0.98,
                flatShading: true
            });
            const moss = new THREE.Mesh(
                new THREE.DodecahedronGeometry(1.6 + rng() * 2.2, 0),
                mossMat
            );
            moss.scale.set(1.5, 0.38, 1.3);
            moss.position.set(px, py + 0.35, pz);
            this.shellGroup.add(moss);

            if (rng() < 0.35) {
                const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.8 + rng() * 1.8, 0), boulderMat);
                rock.scale.set(1.1, 0.72, 1.0);
                rock.position.set(px * 0.94, py + 1.0, pz * 0.94);
                this.shellGroup.add(rock);
            } else if (rng() < 0.2) {
                // Small glowing cave crystal cluster for per-room landmark variety
                const crys = new THREE.Mesh(new THREE.ConeGeometry(0.55, 2.8 + rng() * 1.8, 5), crystalMat);
                crys.position.set(px * 0.92, py + 1.2, pz * 0.92);
                crys.rotation.z = (rng() - 0.5) * 0.5;
                this.shellGroup.add(crys);
            }
        }

        // Vary torchlight warmth subtly per room
        const torchHues = [0xff9b42, 0xffad5c, 0xff8938, 0xfbbf24, 0xff9f68];
        this.torchLight.color.setHex(torchHues[Math.floor(rng() * torchHues.length)]);
    }

    /**
     * First-person right-hand wooden bow & knocked arrow viewmodel.
     */
    _createBowViewmodel() {
        const g = new THREE.Group();

        const woodMat = new THREE.MeshStandardMaterial({ color: 0x8b4513, roughness: 0.75 });
        const gripMat = new THREE.MeshStandardMaterial({ color: 0x3b1f0e, roughness: 0.9 });
        const stringMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
        const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b89c, roughness: 0.7 });
        const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x1e40af, roughness: 0.85 });
        const ironMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.78, roughness: 0.32 });

        // Curved bow arc (held vertically, slightly tilted)
        const bowArc = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.14, 8, 22, Math.PI * 0.92), woodMat);
        bowArc.rotation.z = -Math.PI * 0.46;
        bowArc.rotation.y = Math.PI * 0.5;
        bowArc.position.set(0, 0, -0.6);
        g.add(bowArc);

        // Leather grip
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.9, 8), gripMat);
        grip.position.set(0, 0, -2.85);
        g.add(grip);

        // Bowstring
        const bowString = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 4.45, 6), stringMat);
        bowString.position.set(0, 0, -0.5);
        g.add(bowString);

        // Knocked arrow resting on bow pointing forward (-Z)
        const arrowShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 3.6, 6), woodMat);
        arrowShaft.rotation.x = Math.PI / 2;
        arrowShaft.position.set(-0.18, 0.15, -2.1);
        g.add(arrowShaft);

        const arrowTip = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.52, 6), ironMat);
        arrowTip.rotation.x = -Math.PI / 2;
        arrowTip.position.set(-0.18, 0.15, -4.05);
        g.add(arrowTip);

        // Right hand + forearm gripping the bow handle
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 10), skinMat);
        hand.scale.set(1.0, 0.85, 1.15);
        hand.position.set(0.08, -0.1, -2.75);
        g.add(hand);

        const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 2.4, 8), sleeveMat);
        forearm.rotation.x = Math.PI * 0.42;
        forearm.rotation.z = -0.25;
        forearm.position.set(0.45, -0.75, -1.65);
        g.add(forearm);

        // Tilt bow naturally in right-hand ready stance
        g.rotation.z = 0.22;
        g.rotation.y = 0.1;

        const container = new THREE.Group();
        container.add(g);
        return container;
    }

    /**
     * 3rd-person chase arrow with dark gray steel/iron arrowhead.
     */
    _createChaseArrow() {
        const g = new THREE.Group();
        const shaft = new THREE.Mesh(
            new THREE.CylinderGeometry(0.28, 0.28, 10.5, 8),
            new THREE.MeshStandardMaterial({ color: 0xb45309, emissive: 0x2d1202, roughness: 0.55 })
        );
        shaft.rotation.x = Math.PI / 2;
        g.add(shaft);

        // Dark gray steel / iron broadhead tip
        const tip = new THREE.Mesh(
            new THREE.ConeGeometry(0.95, 3.2, 6),
            new THREE.MeshStandardMaterial({
                color: 0x4b5563,
                emissive: 0x111827,
                metalness: 0.78,
                roughness: 0.32
            })
        );
        tip.rotation.x = -Math.PI / 2;
        tip.position.z = -6.5;
        g.add(tip);

        // Iron collar ring behind the arrowhead
        const collar = new THREE.Mesh(
            new THREE.CylinderGeometry(0.38, 0.34, 0.7, 8),
            new THREE.MeshStandardMaterial({ color: 0x374151, metalness: 0.8, roughness: 0.3 })
        );
        collar.rotation.x = Math.PI / 2;
        collar.position.z = -4.9;
        g.add(collar);

        // Bright fletching feathers
        const fletchMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide });
        const f1 = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 2.2), fletchMat);
        f1.position.set(0, 0.55, 4.3);
        f1.rotation.y = Math.PI / 2;
        const f2 = f1.clone();
        f2.rotation.z = Math.PI / 2;
        g.add(f1, f2);

        return g;
    }

    /**
     * Floating directional arrow sign + numbered badge positioned above the tunnel mouth
     * and tilted downward-forward (~38°) so the full arrow & tip are clearly visible
     * (instead of only seeing the back end), with a tight hitbox so clicking the ground
     * never accidentally clicks an arrow.
     */
    _createNumberedArrowMesh(roomId, isViewOnly = false, isDecoy = false) {
        const g = new THREE.Group();

        const baseColor = isViewOnly ? 0x64748b : (this.mode === 'shoot' ? 0xf97316 : 0xfbbf24);
        const emissiveColor = isViewOnly ? 0x1e293b : (this.mode === 'shoot' ? 0x9a3412 : 0x92400e);

        const mat = new THREE.MeshStandardMaterial({
            color: baseColor,
            emissive: emissiveColor,
            emissiveIntensity: 0.65,
            roughness: 0.35,
            metalness: 0.3,
            transparent: isViewOnly,
            opacity: isViewOnly ? 0.55 : 1.0
        });

        // Tilted 3D directional arrow pointing downward-forward into the tunnel mouth
        const arrowBody = new THREE.Group();
        arrowBody.rotation.x = -0.68; // ~39° downward tilt so top surface & arrowhead are clearly visible!

        const stem = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.9, 4.2), mat);
        stem.position.set(0, 0, 1.4);
        arrowBody.add(stem);

        const head = new THREE.Mesh(new THREE.ConeGeometry(2.4, 3.8, 4), mat);
        head.rotation.x = -Math.PI / 2;
        head.rotation.y = Math.PI / 4;
        head.position.set(0, 0, -2.4);
        arrowBody.add(head);

        g.add(arrowBody);

        // Crisp numbered circular badge floating right above the tilted arrow
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');

        ctx.beginPath();
        ctx.arc(64, 60, 44, 0, Math.PI * 2);
        ctx.fillStyle = isViewOnly ? 'rgba(71, 85, 105, 0.85)' : (this.mode === 'shoot' ? '#fb923c' : '#fde047');
        ctx.fill();
        ctx.lineWidth = 6;
        ctx.strokeStyle = isViewOnly ? '#94a3b8' : '#0f172a';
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
        sprite.position.set(0, 4.1, 0.3);
        sprite.scale.set(6.4, 6.4, 1);
        g.add(sprite);

        // Tight hitbox strictly around the visible arrow + numbered badge (does NOT extend to ground)
        const hitBox = new THREE.Mesh(
            new THREE.BoxGeometry(6.8, 7.0, 5.2),
            new THREE.MeshBasicMaterial({ visible: false })
        );
        hitBox.position.set(0, 2.2, 0);
        hitBox.userData = { roomId, isViewOnly, isDecoy, arrowGroup: g, mat };
        g.add(hitBox);

        return { group: g, hitBox, mat };
    }

    /**
     * Deep open rocky tunnel corridor tilted at the true uphill/downhill slope.
     * Open at the far end (no blocking black cap) with stone ribs receding into cavern haze.
     */
    _createOpenTunnel(angle, slope = 0, isViewOnly = false) {
        const arch = new THREE.Group();
        const r = 41.0;

        // Corridor container tilted by slope (positive = uphill, negative = downhill)
        const corridor = new THREE.Group();
        corridor.rotation.x = slope;

        // Long open-ended rocky tunnel tube receding into the cave
        const tunnelLen = 62;
        const tubeMat = new THREE.MeshStandardMaterial({
            color: isViewOnly ? 0x263244 : 0x282c34,
            roughness: 0.96,
            side: THREE.BackSide,
            flatShading: true
        });
        const tube = new THREE.Mesh(
            new THREE.CylinderGeometry(7.2, 8.2, tunnelLen, 12, 5, true),
            tubeMat
        );
        tube.rotation.x = Math.PI / 2;
        tube.position.set(0, 7.2, -tunnelLen * 0.5);
        corridor.add(tube);

        // Dirt floor ramp extending down the open tunnel
        const rampMat = new THREE.MeshStandardMaterial({
            color: isViewOnly ? 0x334155 : 0x4a3423,
            roughness: 0.95
        });
        const ramp = new THREE.Mesh(new THREE.PlaneGeometry(10.5, tunnelLen), rampMat);
        ramp.rotation.x = -Math.PI / 2;
        ramp.position.set(0, 0.35, -tunnelLen * 0.5);
        corridor.add(ramp);

        // Sequential rocky arch ribs receding down the tunnel for strong depth cues
        const ribMat = new THREE.MeshStandardMaterial({
            color: isViewOnly ? 0x64748b : 0x58606b,
            roughness: 0.92,
            flatShading: true
        });
        const ribDepths = [0.5, -14, -29, -45];
        ribDepths.forEach((zOff, idx) => {
            const scale = 1.0 - idx * 0.04;
            const rib = new THREE.Mesh(new THREE.TorusGeometry(7.7 * scale, 1.35, 6, 12, Math.PI), ribMat);
            rib.position.set(0, 7.0, zOff);
            corridor.add(rib);
        });

        // Subtle distant cavernous glow at the far end so the tunnel looks open & inviting
        const distantGlow = new THREE.Mesh(
            new THREE.CircleGeometry(6.2, 12),
            new THREE.MeshBasicMaterial({
                color: isViewOnly ? 0x1e293b : 0x1b2430,
                transparent: true,
                opacity: 0.75
            })
        );
        distantGlow.position.set(0, 6.8, -tunnelLen + 1);
        corridor.add(distantGlow);

        arch.add(corridor);

        // Place archway around chamber perimeter facing inward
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

    /**
     * Compute true 3D cardinal azimuth & uphill/downhill slope for a neighbor room
     * using the actual 3D map coordinates in mapData.rooms.
     */
    _computeDirectionFromMap(fromRoomId, toRoomId, mapData, isViewOnly = false) {
        const r0 = mapData.rooms[fromRoomId];
        const r1 = mapData.rooms[toRoomId];
        if (!r0 || !r1) return { angle: 0, slope: 0 };

        const p0 = new THREE.Vector3(r0.x3d, r0.y3d, r0.z3d);
        const p1 = new THREE.Vector3(r1.x3d, r1.y3d, r1.z3d);
        const d = p1.clone().sub(p0);
        if (d.lengthSq() < 1e-5) return { angle: 0, slope: 0 };
        d.normalize();

        // Local surface normal ("up") at room p0
        let up = p0.clone();
        if (up.lengthSq() < 1e-4) {
            up.set(0, 1, 0);
        } else {
            up.normalize();
        }

        // Consistent north/east tangent frame on the map surface
        const worldRef = Math.abs(up.y) > 0.92 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
        const east = new THREE.Vector3().crossVectors(worldRef, up).normalize();
        const north = new THREE.Vector3().crossVectors(up, east).normalize();

        const xComp = d.dot(east);
        const zComp = d.dot(north);
        const angle = Math.atan2(xComp, zComp); // 0 = north (-Z), +PI/2 = east (+X)

        // Compute uphill/downhill slope from 3D height delta + map geometry
        let slope = 0;
        const mapName = mapData.name || 'standard';
        if (mapName === 'waterslide') {
            slope = isViewOnly ? 0.24 : -0.22;
        } else {
            // Blend true world-Y climb with subtle polyhedral dip so dodecahedron tunnels visibly go uphill/downhill
            const verticalClimb = THREE.MathUtils.clamp((p1.y - p0.y) / Math.max(20, p1.distanceTo(p0)), -0.7, 0.7);
            slope = THREE.MathUtils.clamp(verticalClimb * 0.38, -0.28, 0.28);
        }

        return { angle, slope };
    }

    setActive(active) {
        this.active = Boolean(active);
        this.group.visible = this.active;
        if (this.active) {
            this._walkAnim = null;
            this._arrowFlightAnim = null;
            this.bowGroup.visible = (this.mode !== 'shoot');
            this._applyCameraPose();
        }
    }

    setMode(mode, shootPath = []) {
        this.mode = mode === 'shoot' ? 'shoot' : 'move';
        this._shootPath = [...shootPath];
        this.chaseArrow.visible = (this.mode === 'shoot');
        this.bowGroup.visible = (this.mode !== 'shoot');
        this.rebuildRoom();
        this._applyCameraPose();
    }

    setDifficulty(mode) {
        this.difficulty = mode;
        this.rebuildRoom();
    }

    rotateYaw(deltaRadians) {
        this.targetYaw += deltaRadians;
    }

    /**
     * Smoothly turn camera to face a specific azimuth angle (e.g. clicking an off-screen badge).
     */
    faceAngle(targetAngle) {
        const delta = this._normalizeAngle(targetAngle - this.targetYaw);
        this.targetYaw += delta;
    }

    /**
     * Animate walking down the chosen tunnel before transitioning into the destination room.
     */
    animateWalk(path, onComplete) {
        if (!this.active || !path || path.length < 2) {
            if (onComplete) onComplete();
            return;
        }
        const destRoom = path[1];
        const opt = this._currentOptions.find(o => o.roomId === destRoom);
        const tunnelAngle = opt ? opt.angle : this.currentYaw;
        const tunnelSlope = opt ? opt.slope : 0;

        // Shortest turn toward the chosen tunnel
        const deltaYaw = this._normalizeAngle(tunnelAngle - this.currentYaw);
        this.targetYaw = this.currentYaw + deltaYaw;

        this._walkAnim = {
            startYaw: this.currentYaw,
            endYaw: this.targetYaw,
            tunnelAngle,
            tunnelSlope,
            startTime: performance.now(),
            duration: 520,
            onComplete
        };
    }

    /**
     * Animate the 3rd-person arrow launching forward down the tunnel.
     */
    animateArrowFlight(flightPath, onComplete) {
        if (!this.active || !flightPath || flightPath.length < 2) {
            if (onComplete) onComplete();
            return;
        }
        const firstTarget = flightPath[1];
        const opt = this._currentOptions.find(o => o.roomId === firstTarget);
        const tunnelAngle = opt ? opt.angle : this.currentYaw;
        const deltaYaw = this._normalizeAngle(tunnelAngle - this.currentYaw);
        this.targetYaw = this.currentYaw + deltaYaw;

        this._arrowFlightAnim = {
            startTime: performance.now(),
            duration: 420,
            onComplete
        };
    }

    updateState(status, mapData) {
        const prevRoom = this._lastRoomId;
        this._lastStatus = status;
        this._lastMapData = mapData;
        this._lastRoomId = status ? status.hunter : null;
        this.rebuildRoom();

        // When arriving in a new room, gently orient yaw toward the first traversable exit
        // (preferring one that isn't straight back to the room we just came from)
        if (status && prevRoom !== status.hunter && this._currentOptions.length > 0 && this.mode === 'move') {
            const forwardOpt = this._currentOptions.find(o => !o.isViewOnly && o.roomId !== prevRoom)
                || this._currentOptions.find(o => !o.isViewOnly)
                || this._currentOptions[0];
            if (forwardOpt) {
                this.currentYaw = forwardOpt.angle;
                this.targetYaw = forwardOpt.angle;
                this._applyCameraPose();
            }
        }
    }

    /**
     * Reconstruct chamber shell, open sloped tunnels at true map cardinal directions,
     * tilted numbered directional arrows, and miniature entities.
     */
    rebuildRoom() {
        while (this.dynamicGroup.children.length > 0) {
            this.dynamicGroup.remove(this.dynamicGroup.children[0]);
        }
        this.clickableArrows = [];
        this._currentOptions = [];
        this._hoveredArrow = null;

        if (!this._lastStatus || !this._lastMapData) return;
        const status = this._lastStatus;
        const rooms = this._lastMapData.rooms;
        const mapName = this._lastMapData.name || 'standard';

        const isShootMode = this.mode === 'shoot';
        const previewRoomId = isShootMode && this._shootPath.length > 0
            ? this._shootPath[this._shootPath.length - 1]
            : status.hunter;
        const roomData = rooms[previewRoomId];
        if (!roomData) return;

        // Rebuild per-room randomized & map-shaped chamber shell
        this._rebuildChamberShell(previewRoomId, mapName);

        // Build directional options
        let options = [];
        const isBeyondSightInHard = isShootMode && this.difficulty === 'hardest' && this._shootPath.length >= 1;

        if (isBeyondSightInHard) {
            const realPassages = [...new Set([...roomData.outs, ...roomData.ins])].filter(
                r => r !== (this._shootPath.length >= 2 ? this._shootPath[this._shootPath.length - 2] : status.hunter)
            );
            const chosen = [];
            if (realPassages.length > 0) chosen.push(realPassages[0]);
            if (realPassages.length > 1) chosen.push(realPassages[1]);

            let seedVal = (previewRoomId * 7 + this._shootPath.length * 13) % 20 + 1;
            while (chosen.length < 3) {
                if (seedVal !== previewRoomId && !chosen.includes(seedVal)) {
                    chosen.push(seedVal);
                }
                seedVal = (seedVal % 20) + 1;
            }
            chosen.sort((a, b) => ((a * 17 + previewRoomId) % 23) - ((b * 17 + previewRoomId) % 23));
            const spreadAngles = [-0.72, 0, 0.72];
            options = chosen.map((id, i) => ({
                roomId: id,
                isViewOnly: false,
                isDecoy: !realPassages.includes(id),
                angle: this._normalizeAngle(this.targetYaw + spreadAngles[i]),
                slope: 0
            }));
        } else {
            const exits = [...roomData.outs];
            const entrancesOnly = roomData.ins.filter(x => !exits.includes(x));
            for (const id of exits) {
                const dir = this._computeDirectionFromMap(previewRoomId, id, this._lastMapData, false);
                options.push({ roomId: id, isViewOnly: false, isDecoy: false, angle: dir.angle, slope: dir.slope });
            }
            for (const id of entrancesOnly) {
                const dir = this._computeDirectionFromMap(previewRoomId, id, this._lastMapData, true);
                options.push({ roomId: id, isViewOnly: !isShootMode, isDecoy: false, angle: dir.angle, slope: dir.slope });
            }

            // Ensure no two tunnels overlap too tightly (< 0.42 rad apart) while keeping true cardinal order
            options.sort((a, b) => a.angle - b.angle);
            for (let pass = 0; pass < 3; pass++) {
                for (let i = 0; i < options.length; i++) {
                    const next = options[(i + 1) % options.length];
                    let gap = next.angle - options[i].angle;
                    if (i === options.length - 1) gap += Math.PI * 2;
                    if (gap < 0.46) {
                        const push = (0.46 - gap) * 0.5;
                        options[i].angle = this._normalizeAngle(options[i].angle - push);
                        next.angle = this._normalizeAngle(next.angle + push);
                    }
                }
            }
        }

        this._currentOptions = options;
        const showEntities = this.difficulty === 'tutorial' || status.status !== 'PLAYING';

        options.forEach((opt) => {
            const angle = opt.angle;
            const slope = opt.slope;

            // Open sloped tunnel corridor
            const tunnel = this._createOpenTunnel(angle, slope, opt.isViewOnly);
            this.dynamicGroup.add(tunnel);

            // Tilted numbered directional arrow mounted cleanly above the tunnel mouth (never on the ground!)
            const { group: arrowGroup, hitBox } = this._createNumberedArrowMesh(opt.roomId, opt.isViewOnly, opt.isDecoy);
            const arrowDist = 30;
            const arrowY = 12.2 + Math.sin(slope) * 4.5;
            arrowGroup.position.set(Math.sin(angle) * arrowDist, arrowY, -Math.cos(angle) * arrowDist);
            arrowGroup.rotation.y = -angle;
            this.dynamicGroup.add(arrowGroup);
            this.clickableArrows.push(hitBox);

            // Miniature scaled entity down the open tunnel in Cheat Mode or Game Over
            if (showEntities) {
                let entityType = null;
                if (opt.roomId === status.wumpus) entityType = 'wumpus';
                else if (status.pits.includes(opt.roomId)) entityType = 'pit';
                else if (status.bats.includes(opt.roomId)) entityType = 'bats';

                if (entityType) {
                    const mini = this._createMiniEntity(entityType);
                    const eDist = 42;
                    mini.position.set(Math.sin(angle) * eDist, Math.sin(slope) * 6, -Math.cos(angle) * eDist);
                    mini.rotation.y = -angle;
                    this.dynamicGroup.add(mini);
                }
            }
        });
    }

    /**
     * Return any tunnel options currently outside the camera's horizontal field of view
     * so the HUD can display numbered left/right edge indicators.
     */
    getOffscreenIndicators() {
        if (!this.active || !this._currentOptions.length) return [];
        const halfFov = 0.62; // ~35.5° from center
        const result = [];
        for (const opt of this._currentOptions) {
            const delta = this._normalizeAngle(opt.angle - this.currentYaw);
            if (Math.abs(delta) > halfFov) {
                result.push({
                    roomId: opt.roomId,
                    side: delta < 0 ? 'left' : 'right',
                    isViewOnly: opt.isViewOnly,
                    angle: opt.angle
                });
            }
        }
        return result;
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

    _applyCameraPose(walkOffset = 0, walkBob = 0, walkSlope = 0, arrowLaunchOffset = 0) {
        if (!this.active) return;
        const sinY = Math.sin(this.currentYaw);
        const cosY = Math.cos(this.currentYaw);
        const rightX = cosY;
        const rightZ = sinY;

        if (this.mode === 'shoot') {
            // Higher 3rd-person chase camera looking downward over the arrow so the shaft
            // and dark gray steel arrowhead are clearly visible pointing forward!
            const camDist = 17.5;
            this.camera.position.set(-sinY * camDist, 16.2, cosY * camDist);
            this.camera.lookAt(sinY * 28, 7.2, -cosY * 28);

            const arrowDist = 4.0 + arrowLaunchOffset;
            const hoverY = 9.4 + Math.sin(this._time * 4.5) * 0.35;
            this.chaseArrow.position.set(sinY * arrowDist, hoverY, -cosY * arrowDist);
            this.chaseArrow.rotation.set(-0.08, -this.currentYaw, 0);
        } else {
            // 1st-person eye level with optional walk-forward progress down the tunnel + footsteps bob
            const baseBack = 9.5 - walkOffset;
            const eyeY = 9.4 + walkBob + Math.sin(walkSlope) * walkOffset * 0.55;
            const camX = -sinY * baseBack;
            const camZ = cosY * baseBack;
            this.camera.position.set(camX, eyeY, camZ);
            this.camera.lookAt(
                camX + sinY * 36,
                eyeY - 1.2 + Math.sin(walkSlope) * 18,
                camZ - cosY * 36
            );

            // Position right-hand bow viewmodel slightly forward and to the right of the camera
            const idleBobY = Math.sin(this._time * 2.2) * 0.12 + walkBob * 0.65;
            const idleBobX = Math.cos(this._time * 1.1) * 0.08;
            const fwd = 5.4;
            const right = 2.5 + idleBobX;
            this.bowGroup.position.set(
                camX + sinY * fwd + rightX * right,
                eyeY - 2.35 + idleBobY,
                camZ - cosY * fwd + rightZ * right
            );
            this.bowGroup.rotation.set(0, -this.currentYaw, 0);
        }
    }

    update(time) {
        if (!this.active) return;
        this._time = time;

        let walkOffset = 0;
        let walkBob = 0;
        let walkSlope = 0;
        let arrowLaunchOffset = 0;

        if (this._walkAnim) {
            const anim = this._walkAnim;
            const rawT = Math.min(1, (performance.now() - anim.startTime) / anim.duration);
            const easeT = rawT < 0.5 ? 2 * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 2) / 2;
            this.currentYaw = anim.startYaw + (anim.endYaw - anim.startYaw) * Math.min(1, easeT * 1.6);
            walkOffset = easeT * 42; // walk deep into the open tunnel
            walkBob = Math.abs(Math.sin(rawT * Math.PI * 3.5)) * 1.15;
            walkSlope = anim.tunnelSlope;

            if (rawT >= 1) {
                const cb = anim.onComplete;
                this._walkAnim = null;
                if (cb) cb();
                return;
            }
        } else if (this._arrowFlightAnim) {
            const anim = this._arrowFlightAnim;
            const rawT = Math.min(1, (performance.now() - anim.startTime) / anim.duration);
            const diff = this.targetYaw - this.currentYaw;
            this.currentYaw += diff * 0.25;
            arrowLaunchOffset = rawT * 44;

            if (rawT >= 1) {
                const cb = anim.onComplete;
                this._arrowFlightAnim = null;
                if (cb) cb();
                return;
            }
        } else {
            // Smoothly interpolate camera yaw toward targetYaw
            const diff = this.targetYaw - this.currentYaw;
            if (Math.abs(diff) > 0.001) {
                this.currentYaw += diff * 0.14;
            } else {
                this.currentYaw = this.targetYaw;
            }
        }

        // Flickering warm torchlight
        this.torchLight.intensity = 3.2 + Math.sin(time * 9.5) * 0.28 + Math.cos(time * 17.0) * 0.16;

        this._applyCameraPose(walkOffset, walkBob, walkSlope, arrowLaunchOffset);
    }
}
