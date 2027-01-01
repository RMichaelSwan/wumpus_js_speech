import * as THREE from 'three';

/**
 * First-Person Cave View (secret mode activated by selecting the "Cave" theme).
 * Renders a dark, torchlit subterranean cavern (brown dirt floor, gray rock walls & ceiling,
 * green moss patches, mounted wall torches) shaped to match the current map topology,
 * with per-room randomized visuals, pitch-black stone archways at true 3D cardinal directions
 * and uphill/downhill slopes, a solid first-person bow viewmodel, tunnel walking animation,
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
        this._chamberR = 44;
        this._floorHeightFn = () => 0;
        this._torchFlames = [];
        this._torchCones = [];
        this._pitVortices = [];

        // Interactive archways, directional arrows, and miniature entities
        this.dynamicGroup = new THREE.Group();
        this.group.add(this.dynamicGroup);
        this.clickableArrows = [];
        this._currentOptions = []; // { roomId, angle, slope, isViewOnly, isDecoy }
        this._hoveredArrow = null;

        // 3rd-person dramatic event animations (pit fall, bat snatch, wumpus eat, wumpus killed)
        this.eventGroup = new THREE.Group();
        this.group.add(this.eventGroup);
        this._eventAnim = null;

        // First-person right-hand bow viewmodel (visible in move mode)
        this.bowGroup = this._createBowViewmodel();
        this.group.add(this.bowGroup);

        // 3rd-person chase arrow (visible in shoot mode)
        this.chaseArrow = this._createChaseArrow();
        this.chaseArrow.visible = false;
        this.group.add(this.chaseArrow);

        // Moody flickering torchlight inside the chamber
        this.torchLight = new THREE.PointLight(0xff8c32, 2.2, 115, 1.65);
        this.torchLight.position.set(0, 15, 2);
        this.group.add(this.torchLight);

        this.mossLight = new THREE.PointLight(0x3f8f4e, 0.32, 85, 1.9);
        this.mossLight.position.set(-14, 6, -16);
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
     * Build a 3D wall-mounted torch sconce with flickering flame.
     */
    _createWallTorch(angle, chamberR, floorY) {
        const g = new THREE.Group();

        const ironMat = new THREE.MeshStandardMaterial({ color: 0x26292e, metalness: 0.75, roughness: 0.5 });
        const woodMat = new THREE.MeshStandardMaterial({ color: 0x5c3416, roughness: 0.9 });

        // Wall bracket plate + ring
        const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.2, 0.5), ironMat);
        bracket.position.set(0, 0, -0.3);
        g.add(bracket);

        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 1.8), ironMat);
        arm.position.set(0, 0, 0.6);
        g.add(arm);

        // Angled wooden torch handle
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.18, 3.8, 7), woodMat);
        handle.rotation.x = 0.28;
        handle.position.set(0, 0.8, 1.35);
        g.add(handle);

        // Iron ember cup
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.34, 0.7, 8), ironMat);
        cup.position.set(0, 2.65, 1.85);
        g.add(cup);

        // Flickering flame (outer orange + inner bright yellow core)
        const flameGroup = new THREE.Group();
        flameGroup.position.set(0, 3.25, 1.85);

        const outerFlame = new THREE.Mesh(
            new THREE.ConeGeometry(0.58, 1.85, 7),
            new THREE.MeshBasicMaterial({ color: 0xff6b00, transparent: true, opacity: 0.92 })
        );
        outerFlame.position.y = 0.6;
        flameGroup.add(outerFlame);

        const innerFlame = new THREE.Mesh(
            new THREE.ConeGeometry(0.32, 1.25, 6),
            new THREE.MeshBasicMaterial({ color: 0xfef08a })
        );
        innerFlame.position.y = 0.45;
        flameGroup.add(innerFlame);

        g.add(flameGroup);
        this._torchFlames.push(flameGroup);

        // Atmospheric downward-projecting volumetric light triangle/pyramid cone from the torch
        const coneMat = new THREE.MeshBasicMaterial({
            color: 0xffb347,
            transparent: true,
            opacity: 0.13,
            depthWrite: false,
            side: THREE.DoubleSide
        });
        const lightCone = new THREE.Mesh(new THREE.ConeGeometry(4.4, 13.5, 4, 1, true), coneMat);
        lightCone.position.set(0, -3.5, 2.2);
        lightCone.rotation.y = Math.PI / 4;
        g.add(lightCone);
        this._torchCones.push(lightCone);

        const r = chamberR - 1.6;
        g.position.set(Math.sin(angle) * r, floorY + 11.2, -Math.cos(angle) * r);
        g.rotation.y = -angle;
        return g;
    }

    /**
     * Build a unique, gap-free chamber shell per (mapName, roomId) whose floor, walls,
     * and ceiling reflect the geometry of the current map (curved/twisted on Möbius,
     * sloped/domed on Dodecahedron & Risk, wet sloped basin on Waterslide).
     */
    _rebuildChamberShell(roomId, mapName, tunnelAngles = []) {
        const sig = `${mapName}:${roomId}`;
        if (this._shellSignature === sig) return;
        this._shellSignature = sig;

        while (this.shellGroup.children.length > 0) {
            this.shellGroup.remove(this.shellGroup.children[0]);
        }
        this._torchFlames = [];
        this._torchCones = [];

        let mapHash = 17;
        for (let i = 0; i < mapName.length; i++) {
            mapHash = (mapHash * 31 + mapName.charCodeAt(i)) >>> 0;
        }
        const rng = this._seededRng(mapHash ^ (roomId * 2654435761));

        // Darker earthy palettes (brown dirt, gray rock, subtle green moss)
        const dirtPalettes = [
            ['#472f1f', ['#2b1a10', '#5b3c27', '#382518', '#223a1a']],
            ['#3f2a1d', ['#24160e', '#523625', '#322015', '#2a4212']],
            ['#4e3422', ['#331f13', '#61422c', '#3b281a', '#24401d']],
            ['#3b281c', ['#22160f', '#4d3526', '#2e1f16', '#1a361b']],
            ['#4a3426', ['#2e1f15', '#5d4231', '#38271c', '#2b471f']]
        ];
        const rockPalettes = [
            ['#3d424a', ['#282c32', '#515862', '#1f2328', '#2e4710']],
            ['#383e47', ['#23272e', '#4c5460', '#1b1f25', '#22441e']],
            ['#444649', ['#2d2f32', '#575a5e', '#222427', '#2a4010']],
            ['#373c40', ['#23272a', '#4a5054', '#1c1f22', '#23441f']],
            ['#423f3d', ['#2b2927', '#55524f', '#211f1d', '#2e4710']]
        ];
        const dPal = dirtPalettes[Math.floor(rng() * dirtPalettes.length)];
        const rPal = rockPalettes[Math.floor(rng() * rockPalettes.length)];

        const dirtTex = this._makeMottledTexture(dPal[0], dPal[1], rng);
        const rockTex = this._makeMottledTexture(rPal[0], rPal[1], rng);

        const chamberR = 44 + (rng() - 0.5) * 3;
        const wallH = 34 + (rng() - 0.5) * 3;
        const twistPhase = rng() * Math.PI * 2;
        this._chamberR = chamberR;

        // Map-shaped floor elevation function (smooth, bounded, zero gaps)
        const floorHeightAt = (x, z) => {
            const dist = Math.hypot(x, z);
            const normR = Math.min(1, dist / chamberR);
            const ang = Math.atan2(x, -z);
            if (mapName === 'mobius') {
                return Math.sin(ang * 2 + twistPhase) * 3.2 * normR + Math.cos(ang - twistPhase) * 1.1 * normR;
            } else if (mapName === 'waterslide') {
                return -normR * normR * 2.0 - (z / chamberR) * 1.4;
            } else {
                return -normR * normR * 2.0 + Math.sin(ang * 3 + roomId) * 0.75 * normR;
            }
        };
        this._floorHeightFn = floorHeightAt;

        // 1. Wide subdivided floor extending well past wall radius so NO gap can ever appear
        const floorGeo = new THREE.PlaneGeometry(chamberR * 2.6, chamberR * 2.6, 26, 26);
        floorGeo.rotateX(-Math.PI / 2);
        const fPos = floorGeo.attributes.position;
        for (let i = 0; i < fPos.count; i++) {
            const x = fPos.getX(i);
            const z = fPos.getZ(i);
            const bump = (Math.sin(x * 0.24 + roomId) * Math.cos(z * 0.24 + roomId * 2)) * 0.38;
            fPos.setY(i, floorHeightAt(x, z) + bump);
        }
        floorGeo.computeVertexNormals();

        const floorMat = new THREE.MeshStandardMaterial({
            map: dirtTex,
            roughness: mapName === 'waterslide' ? 0.58 : 0.96,
            metalness: mapName === 'waterslide' ? 0.08 : 0.02,
            side: THREE.DoubleSide
        });
        const floor = new THREE.Mesh(floorGeo, floorMat);
        floor.frustumCulled = false;
        this.shellGroup.add(floor);

        // 2. Tall seamless rocky chamber walls extending deep below the floor (y = -12) so Möbius never shows a void!
        const totalWallH = wallH + 16;
        const wallGeo = new THREE.CylinderGeometry(chamberR * 0.96, chamberR * 1.03, totalWallH, 30, 8, true);
        const wPos = wallGeo.attributes.position;
        for (let i = 0; i < wPos.count; i++) {
            const x = wPos.getX(i);
            const y = wPos.getY(i);
            const z = wPos.getZ(i);
            const ang = Math.atan2(x, z);
            const jitter = 1.0 + Math.sin(ang * 5 + roomId) * 0.032 + Math.cos(y * 0.32 + roomId) * 0.025;
            wPos.setX(i, x * jitter);
            wPos.setZ(i, z * jitter);
        }
        wallGeo.computeVertexNormals();

        const wallMat = new THREE.MeshStandardMaterial({
            map: rockTex,
            roughness: mapName === 'waterslide' ? 0.72 : 0.94,
            metalness: mapName === 'waterslide' ? 0.08 : 0.04,
            side: THREE.BackSide,
            flatShading: true
        });
        const wall = new THREE.Mesh(wallGeo, wallMat);
        wall.position.y = totalWallH * 0.5 - 12;
        wall.frustumCulled = false;
        this.shellGroup.add(wall);

        // 3. Domed/curved rock ceiling overlapping cleanly with upper wall
        const ceilGeo = new THREE.SphereGeometry(chamberR * 1.08, 22, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
        const cPos = ceilGeo.attributes.position;
        for (let i = 0; i < cPos.count; i++) {
            const x = cPos.getX(i);
            const y = cPos.getY(i);
            const z = cPos.getZ(i);
            if (mapName === 'mobius') {
                const ang = Math.atan2(x, -z);
                cPos.setY(i, y + Math.sin(ang * 2 + twistPhase) * 2.6);
            }
        }
        ceilGeo.computeVertexNormals();
        const ceil = new THREE.Mesh(ceilGeo, wallMat);
        ceil.position.y = wallH - 12;
        ceil.scale.set(1, 0.5, 1);
        ceil.frustumCulled = false;
        this.shellGroup.add(ceil);

        // 4. Randomized stalactites hanging from ceiling
        const stalMat = new THREE.MeshStandardMaterial({
            color: rng() > 0.5 ? 0x4b525c : 0x424850,
            roughness: 0.9,
            flatShading: true
        });
        const stalCount = 10 + Math.floor(rng() * 9);
        for (let i = 0; i < stalCount; i++) {
            const ang = rng() * Math.PI * 2;
            const r = 10 + rng() * (chamberR - 14);
            const len = 3.8 + rng() * 8.5;
            const cone = new THREE.Mesh(new THREE.ConeGeometry(0.85 + rng() * 1.2, len, 6), stalMat);
            cone.rotation.x = Math.PI;
            const ceilY = wallH - 3.0 - (r / chamberR) * 4;
            cone.position.set(Math.cos(ang) * r, ceilY - len * 0.45, Math.sin(ang) * r);
            this.shellGroup.add(cone);
        }

        // 5. Natural green moss patches & gray cave boulders only (no colored crystal spikes!)
        const mossPalette = [0x365314, 0x264b1d, 0x3f6212, 0x1a472a];
        const boulderMat = new THREE.MeshStandardMaterial({
            color: 0x3d444e,
            roughness: 0.95,
            flatShading: true
        });

        const propCount = 12 + Math.floor(rng() * 8);
        for (let i = 0; i < propCount; i++) {
            const ang = rng() * Math.PI * 2;
            const r = chamberR - 5 - rng() * 10;
            const px = Math.cos(ang) * r;
            const pz = Math.sin(ang) * r;
            const py = floorHeightAt(px, pz);

            const mossMat = new THREE.MeshStandardMaterial({
                color: mossPalette[Math.floor(rng() * mossPalette.length)],
                roughness: 0.98,
                flatShading: true
            });
            const moss = new THREE.Mesh(
                new THREE.DodecahedronGeometry(1.5 + rng() * 2.0, 0),
                mossMat
            );
            moss.scale.set(1.6, 0.28, 1.4);
            moss.position.set(px, py + 0.22, pz);
            this.shellGroup.add(moss);

            if (rng() < 0.35) {
                const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.5 + rng() * 1.6, 0), boulderMat);
                rock.scale.set(1.15, 0.68, 1.0);
                rock.position.set(px * 0.95, py + 0.8, pz * 0.95);
                this.shellGroup.add(rock);
            }
        }

        // 6. Mount 3-4 visible flickering 3D wall torches in wall spaces away from tunnels
        const torchCount = 4;
        const baseTorchOffset = rng() * Math.PI * 0.5;
        for (let i = 0; i < torchCount; i++) {
            const candidateAng = this._normalizeAngle(baseTorchOffset + (i * Math.PI * 2) / torchCount);
            const tooCloseToTunnel = tunnelAngles.some(ta => Math.abs(this._normalizeAngle(ta - candidateAng)) < 0.42);
            if (!tooCloseToTunnel) {
                const tx = Math.sin(candidateAng) * (chamberR - 2);
                const tz = -Math.cos(candidateAng) * (chamberR - 2);
                const ty = floorHeightAt(tx, tz);
                const torch = this._createWallTorch(candidateAng, chamberR, ty);
                this.shellGroup.add(torch);
            }
        }

        // Warm flickering torchlight hue variation per room
        const torchHues = [0xff8c32, 0xff9b42, 0xff7b29, 0xf59e0b];
        this.torchLight.color.setHex(torchHues[Math.floor(rng() * torchHues.length)]);
    }

    /**
     * Solid first-person right-hand wooden bow & iron-tipped arrow viewmodel.
     * Uses exact CatmullRom curve coordinates so the bowstring connects cleanly tip-to-tip
     * with solid top and bottom limbs and horn nock tips.
     */
    _createBowViewmodel() {
        const g = new THREE.Group();

        const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c3f12, roughness: 0.78 });
        const gripMat = new THREE.MeshStandardMaterial({ color: 0x3b1f0e, roughness: 0.92 });
        const nockMat = new THREE.MeshStandardMaterial({ color: 0xd6cfc2, roughness: 0.6 });
        const stringMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
        const skinMat = new THREE.MeshStandardMaterial({ color: 0xd9a78b, roughness: 0.75 });
        const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x2c3e50, roughness: 0.88 });
        const ironMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.78, roughness: 0.32 });

        // Exact curved bow limb spine from bottom tip -> belly grip -> top tip
        const tipY = 1.95;
        const tipZ = -0.35;
        const bowCurve = new THREE.CatmullRomCurve3([
            new THREE.Vector3(0, -tipY, tipZ),
            new THREE.Vector3(0, -1.35, -1.45),
            new THREE.Vector3(0, -0.55, -2.05),
            new THREE.Vector3(0, 0, -2.18),
            new THREE.Vector3(0, 0.55, -2.05),
            new THREE.Vector3(0, 1.35, -1.45),
            new THREE.Vector3(0, tipY, tipZ)
        ]);
        const bowLimbs = new THREE.Mesh(new THREE.TubeGeometry(bowCurve, 24, 0.11, 8, false), woodMat);
        bowLimbs.frustumCulled = false;
        g.add(bowLimbs);

        // Horn nock tips at top and bottom of the bow where the string attaches
        const topNock = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), nockMat);
        topNock.position.set(0, tipY, tipZ);
        const botNock = topNock.clone();
        botNock.position.set(0, -tipY, tipZ);
        g.add(topNock, botNock);

        // Leather center grip
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.85, 8), gripMat);
        grip.position.set(0, 0, -2.18);
        g.add(grip);

        // Taut bowstring connecting EXACTLY from bottom nock to top nock
        const bowString = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, tipY * 2, 6), stringMat);
        bowString.position.set(0, 0, tipZ);
        g.add(bowString);

        // Knocked arrow resting on bow pointing forward (-Z)
        const arrowShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 3.3, 6), woodMat);
        arrowShaft.rotation.x = Math.PI / 2;
        arrowShaft.position.set(-0.15, 0.12, -1.95);
        g.add(arrowShaft);

        const arrowTip = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.5, 6), ironMat);
        arrowTip.rotation.x = -Math.PI / 2;
        arrowTip.position.set(-0.15, 0.12, -3.75);
        g.add(arrowTip);

        // Right hand + forearm gripping the bow handle
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), skinMat);
        hand.scale.set(1.0, 0.85, 1.15);
        hand.position.set(0.08, -0.08, -2.1);
        g.add(hand);

        const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 2.2, 8), sleeveMat);
        forearm.rotation.x = Math.PI * 0.44;
        forearm.rotation.z = -0.22;
        forearm.position.set(0.42, -0.7, -1.05);
        g.add(forearm);

        // Tilt bow naturally in right-hand ready stance
        g.rotation.z = 0.2;
        g.rotation.y = 0.08;
        g.traverse(obj => { obj.frustumCulled = false; });

        const container = new THREE.Group();
        container.add(g);
        return container;
    }

    /**
     * 3rd-person chase arrow with dark gray steel/iron arrowhead and natural subtle fletching
     * (no bright blue planes).
     */
    _createChaseArrow() {
        const g = new THREE.Group();
        const shaft = new THREE.Mesh(
            new THREE.CylinderGeometry(0.26, 0.26, 10.2, 8),
            new THREE.MeshStandardMaterial({ color: 0x92400e, emissive: 0x1c0a02, roughness: 0.6 })
        );
        shaft.rotation.x = Math.PI / 2;
        g.add(shaft);

        // Dark gray steel / iron broadhead tip
        const tip = new THREE.Mesh(
            new THREE.ConeGeometry(0.92, 3.1, 6),
            new THREE.MeshStandardMaterial({
                color: 0x4b5563,
                emissive: 0x111827,
                metalness: 0.78,
                roughness: 0.32
            })
        );
        tip.rotation.x = -Math.PI / 2;
        tip.position.z = -6.3;
        g.add(tip);

        // Iron collar ring behind the arrowhead
        const collar = new THREE.Mesh(
            new THREE.CylinderGeometry(0.36, 0.32, 0.65, 8),
            new THREE.MeshStandardMaterial({ color: 0x374151, metalness: 0.8, roughness: 0.3 })
        );
        collar.rotation.x = Math.PI / 2;
        collar.position.z = -4.8;
        g.add(collar);

        // Subtle natural feathered fletching (dark crimson & off-white, trim profile)
        const fletchMat = new THREE.MeshStandardMaterial({
            color: 0x991b1b,
            roughness: 0.85,
            side: THREE.DoubleSide
        });
        const f1 = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.85), fletchMat);
        f1.position.set(0, 0.42, 4.1);
        f1.rotation.y = Math.PI / 2;
        const f2 = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.85), fletchMat);
        f2.position.set(0.42, 0, 4.1);
        f2.rotation.x = Math.PI / 2;
        const f3 = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.85), fletchMat);
        f3.position.set(-0.42, 0, 4.1);
        f3.rotation.x = Math.PI / 2;
        g.add(f1, f2, f3);

        return g;
    }

    /**
     * Floating tilted directional arrow sign + numbered badge positioned above the archway,
     * with a tight hitbox and unmistakable hover highlight ring.
     */
    _createNumberedArrowMesh(roomId, angle, isViewOnly = false, isDecoy = false, displayLabel = null) {
        const g = new THREE.Group();

        const baseColor = isViewOnly ? 0x64748b : (this.mode === 'shoot' ? 0xf97316 : 0xfbbf24);
        const emissiveColor = isViewOnly ? 0x1e293b : (this.mode === 'shoot' ? 0x7c2d12 : 0x78350f);

        const mat = new THREE.MeshStandardMaterial({
            color: baseColor,
            emissive: emissiveColor,
            emissiveIntensity: 0.65,
            roughness: 0.35,
            metalness: 0.25,
            transparent: isViewOnly,
            opacity: isViewOnly ? 0.55 : 1.0
        });

        // Tilted 3D directional arrow pointing downward-forward into the black archway
        const arrowBody = new THREE.Group();
        arrowBody.rotation.x = -0.68;

        const stem = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.85, 3.8), mat);
        stem.position.set(0, 0, 1.2);
        arrowBody.add(stem);

        const head = new THREE.Mesh(new THREE.ConeGeometry(2.2, 3.4, 4), mat);
        head.rotation.x = -Math.PI / 2;
        head.rotation.y = Math.PI / 4;
        head.position.set(0, 0, -2.2);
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

        const labelText = displayLabel !== null ? String(displayLabel) : String(roomId);
        ctx.fillStyle = isViewOnly ? '#cbd5e1' : '#0f172a';
        ctx.font = `bold ${labelText.length >= 3 ? 38 : 48}px Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelText, 64, 60);

        if (isViewOnly) {
            ctx.fillStyle = '#e2e8f0';
            ctx.font = 'bold 16px Arial, sans-serif';
            ctx.fillText('VIEW ONLY', 64, 116);
        }

        const tex = new THREE.CanvasTexture(canvas);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
        sprite.position.set(0, 3.8, 0.25);
        sprite.scale.set(5.8, 5.8, 1);
        g.add(sprite);

        // Hover highlight halo ring (hidden until hovered!)
        const hoverRing = new THREE.Mesh(
            new THREE.RingGeometry(2.85, 3.35, 24),
            new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
        );
        hoverRing.position.set(0, 3.8, 0.15);
        hoverRing.visible = false;
        g.add(hoverRing);

        // Tight hitbox strictly around the visible arrow + badge (thin depth so neighboring tunnels never overlap!)
        const hitBox = new THREE.Mesh(
            new THREE.BoxGeometry(5.4, 5.8, 2.4),
            new THREE.MeshBasicMaterial({ visible: false })
        );
        hitBox.position.set(0, 2.2, 0.1);
        hitBox.userData = { roomId, angle, isViewOnly, isDecoy, arrowGroup: g, mat, hoverRing };
        g.add(hitBox);

        return { group: g, hitBox, mat };
    }

    /**
     * Proper flat-bottomed stone archway flush inside the chamber wall (zero wall phasing!)
     * with a pitch-black arched doorway opening. If cheatEntityType is provided, displays
     * the miniature monster cleanly framed inside a dark den alcove in the archway!
     */
    _createBlackArchway(angle, slope = 0, isViewOnly = false, cheatEntityType = null) {
        const arch = new THREE.Group();
        const r = this._chamberR - 3.2;
        const ax = Math.sin(angle) * r;
        const az = -Math.cos(angle) * r;
        const floorY = this._floorHeightFn(ax, az);

        const archW = 6.2; // half-width
        const straightH = 7.4;

        // 1. Pitch-black flat-bottomed arch opening (ShapeGeometry: straight sides + semicircle top)
        const archShape = new THREE.Shape();
        archShape.moveTo(-archW, -2.5);
        archShape.lineTo(-archW, straightH);
        archShape.absarc(0, straightH, archW, Math.PI, 0, true);
        archShape.lineTo(archW, -2.5);
        archShape.closePath();

        const blackMat = new THREE.MeshBasicMaterial({
            color: 0x000000,
            side: THREE.DoubleSide
        });
        const blackOpening = new THREE.Mesh(new THREE.ShapeGeometry(archShape, 18), blackMat);
        blackOpening.position.set(0, 0, -0.35);
        arch.add(blackOpening);

        // Short recessed black alcove shell behind the archway so side angles stay solid black
        const alcoveDepth = 5.5;
        const alcoveGeo = new THREE.ExtrudeGeometry(archShape, {
            depth: alcoveDepth,
            bevelEnabled: false,
            curveSegments: 14
        });
        const alcove = new THREE.Mesh(alcoveGeo, new THREE.MeshBasicMaterial({
            color: 0x000000,
            side: THREE.BackSide
        }));
        alcove.position.set(0, 0, -alcoveDepth - 0.35);
        arch.add(alcove);

        // 2. Stone doorway pillars + arched keystone surround (resting solidly below floorY)
        const stoneMat = new THREE.MeshStandardMaterial({
            color: isViewOnly ? 0x475569 : 0x525864,
            roughness: 0.93,
            flatShading: true
        });
        const pillarH = straightH + 3.2;
        const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(2.0, pillarH, 2.2), stoneMat);
        leftPillar.position.set(-archW - 0.8, straightH - pillarH * 0.5, 0.25);
        const rightPillar = leftPillar.clone();
        rightPillar.position.x = archW + 0.8;
        arch.add(leftPillar, rightPillar);

        // Semicircular stone arch top connecting the two pillars
        const archRim = new THREE.Mesh(new THREE.TorusGeometry(archW + 0.8, 1.15, 7, 16, Math.PI), stoneMat);
        archRim.position.set(0, straightH, 0.25);
        arch.add(archRim);

        // Subtle uphill/downhill threshold step cue on the doorway sill
        const sill = new THREE.Mesh(
            new THREE.BoxGeometry(archW * 2 + 1.8, 0.7, 2.8),
            new THREE.MeshStandardMaterial({ color: isViewOnly ? 0x334155 : 0x4a3423, roughness: 0.95 })
        );
        sill.position.set(0, 0.2 + Math.sin(slope) * 1.4, 0.9);
        sill.rotation.x = slope;
        arch.add(sill);

        // 3. In Cheat Mode / Game Over: frame the monster cleanly inside a lit cutout in the black arch!
        if (cheatEntityType) {
            const mini = this._createMiniEntity(cheatEntityType);
            mini.position.set(0, 0.5, 0.85);
            arch.add(mini);
        }

        arch.position.set(ax, floorY, az);
        arch.rotation.y = -angle;
        return arch;
    }

    _createMiniEntity(type) {
        const g = new THREE.Group();
        if (type === 'wumpus') {
            // Scary hulking demonic Wumpus with curved horns, glowing red eyes, fangs, and claws
            const hideMat = new THREE.MeshStandardMaterial({
                color: 0x3b0808,
                emissive: 0x5a0d0d,
                emissiveIntensity: 0.7,
                roughness: 0.85,
                flatShading: true
            });
            const body = new THREE.Mesh(new THREE.DodecahedronGeometry(4.0, 1), hideMat);
            body.scale.set(1.05, 1.2, 0.95);
            body.position.y = 4.6;
            g.add(body);

            // Brow ridge & fierce glowing red-orange eyes
            const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff2200 });
            const eL = new THREE.Mesh(new THREE.SphereGeometry(0.68, 8, 8), eyeMat);
            eL.position.set(-1.35, 5.7, 3.2);
            const eR = eL.clone();
            eR.position.x = 1.35;
            g.add(eL, eR);

            // Snarling open maw with jagged white fangs
            const maw = new THREE.Mesh(
                new THREE.BoxGeometry(2.8, 1.1, 1.2),
                new THREE.MeshBasicMaterial({ color: 0x090202 })
            );
            maw.position.set(0, 3.85, 3.3);
            g.add(maw);

            const fangMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
            for (let i = -2; i <= 2; i++) {
                const fang = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.85, 4), fangMat);
                fang.rotation.x = Math.PI;
                fang.position.set(i * 0.52, 4.2, 3.8);
                g.add(fang);
            }

            // Massive curved obsidian demon horns
            const hornMat = new THREE.MeshStandardMaterial({ color: 0x111318, roughness: 0.4, metalness: 0.65 });
            for (const side of [-1, 1]) {
                const horn = new THREE.Group();
                for (let s = 0; s < 4; s++) {
                    const seg = new THREE.Mesh(
                        new THREE.CylinderGeometry(0.65 * (1 - (s + 1) * 0.2), 0.65 * (1 - s * 0.2), 1.7, 7),
                        hornMat
                    );
                    seg.position.set(0, s * 1.4, 0);
                    seg.rotation.z = side * 0.24 * (s + 1);
                    horn.add(seg);
                }
                horn.position.set(side * 2.2, 7.6, 0.8);
                horn.rotation.z = -side * 0.35;
                g.add(horn);
            }

            // Outstretched clawed arms
            const talonMat = new THREE.MeshBasicMaterial({ color: 0x09090b });
            for (const side of [-1, 1]) {
                const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.6, 3.6, 7), hideMat);
                arm.position.set(side * 3.8, 4.4, 1.8);
                arm.rotation.x = 1.0;
                arm.rotation.z = side * 0.35;
                g.add(arm);
                for (let t = -1; t <= 1; t++) {
                    const claw = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.3, 4), talonMat);
                    claw.position.set(side * 4.2 + t * 0.38, 3.4, 3.6);
                    claw.rotation.x = 1.25;
                    g.add(claw);
                }
            }
            g.userData.isWumpusEntity = true;
        } else if (type === 'pit') {
            // Obvious glowing swirling black-hole vortex with rushing wind particles
            const hole = new THREE.Mesh(
                new THREE.CircleGeometry(4.4, 18),
                new THREE.MeshBasicMaterial({ color: 0x020100, side: THREE.DoubleSide })
            );
            hole.rotation.x = -Math.PI / 2;
            hole.position.y = 0.5;
            g.add(hole);

            const outerRim = new THREE.Mesh(
                new THREE.TorusGeometry(4.5, 0.45, 8, 22),
                new THREE.MeshBasicMaterial({ color: 0xfff3c4 })
            );
            outerRim.rotation.x = Math.PI / 2;
            outerRim.position.y = 0.6;
            g.add(outerRim);

            const innerRim = new THREE.Mesh(
                new THREE.TorusGeometry(2.7, 0.32, 8, 18),
                new THREE.MeshBasicMaterial({ color: 0xff8c00 })
            );
            innerRim.rotation.x = Math.PI / 2;
            innerRim.position.y = 0.42;
            g.add(innerRim);

            // Rushing wind/dust particles spiraling inward into the pit
            const pCount = 28;
            const pPositions = new Float32Array(pCount * 3);
            const pMeta = [];
            for (let i = 0; i < pCount; i++) {
                const rad = 1.2 + Math.random() * 6.5;
                const ang = Math.random() * Math.PI * 2;
                const y = 0.6 + (rad / 7.5) * 6.2;
                pPositions[i * 3] = Math.cos(ang) * rad;
                pPositions[i * 3 + 1] = y;
                pPositions[i * 3 + 2] = Math.sin(ang) * rad;
                pMeta.push({ radius: rad, angle: ang, speed: 3.0 + Math.random() * 2.5, swirl: 3.2 + Math.random() * 2.0 });
            }
            const pGeo = new THREE.BufferGeometry();
            pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
            const pPoints = new THREE.Points(
                pGeo,
                new THREE.PointsMaterial({ color: 0xfde68a, size: 0.55, transparent: true, opacity: 0.9 })
            );
            g.add(pPoints);
            this._pitVortices.push({ outerRim, innerRim, particles: pPoints, meta: pMeta, maxR: 7.5, maxY: 6.5 });
        } else if (type === 'bats') {
            const batMat = new THREE.MeshStandardMaterial({ color: 0x9333ea, emissive: 0x581c87, emissiveIntensity: 0.9 });
            for (let i = -1; i <= 1; i += 2) {
                const b = new THREE.Mesh(new THREE.SphereGeometry(1.15, 8, 8), batMat);
                b.position.set(i * 2.1, 8.2 + (i > 0 ? 0.8 : 0), 0);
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

        let up = p0.clone();
        if (up.lengthSq() < 1e-4) {
            up.set(0, 1, 0);
        } else {
            up.normalize();
        }

        const worldRef = Math.abs(up.y) > 0.92 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
        const east = new THREE.Vector3().crossVectors(worldRef, up).normalize();
        const north = new THREE.Vector3().crossVectors(up, east).normalize();

        const xComp = d.dot(east);
        const zComp = d.dot(north);
        const angle = Math.atan2(xComp, zComp);

        let slope = 0;
        const mapName = mapData.name || 'standard';
        if (mapName === 'waterslide') {
            slope = isViewOnly ? 0.24 : -0.22;
        } else {
            const verticalClimb = THREE.MathUtils.clamp((p1.y - p0.y) / Math.max(20, p1.distanceTo(p0)), -0.7, 0.7);
            slope = THREE.MathUtils.clamp(verticalClimb * 0.36, -0.26, 0.26);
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
        // Keep 3rd-person chase-arrow view active while an arrow flight animation is in progress
        if (this._arrowFlightAnim && mode !== 'shoot') {
            this._pendingModeAfterFlight = mode;
            return;
        }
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

    faceAngle(targetAngle) {
        const delta = this._normalizeAngle(targetAngle - this.targetYaw);
        this.targetYaw += delta;
    }

    /**
     * Snap camera yaw directly to the next connected room archway to the left (-1) or right (+1).
     */
    snapToAdjacentOption(direction) {
        if (!this._currentOptions || this._currentOptions.length === 0) return;
        const dir = direction < 0 ? -1 : 1;
        let best = null;
        let bestDist = Infinity;

        for (const opt of this._currentOptions) {
            let delta = this._normalizeAngle(opt.angle - this.targetYaw);
            if (dir > 0) {
                if (delta <= 0.06) delta += Math.PI * 2;
                if (delta < bestDist) {
                    bestDist = delta;
                    best = opt;
                }
            } else {
                if (delta >= -0.06) delta -= Math.PI * 2;
                const absDist = -delta;
                if (absDist < bestDist) {
                    bestDist = absDist;
                    best = opt;
                }
            }
        }
        if (best) {
            this.faceAngle(best.angle);
        }
    }

    animateWalk(path, onComplete) {
        if (!this.active || !path || path.length < 2) {
            if (onComplete) onComplete();
            return;
        }
        const destRoom = path[1];
        const opt = this._currentOptions.find(o => o.roomId === destRoom);
        const tunnelAngle = opt ? opt.angle : this.currentYaw;
        const tunnelSlope = opt ? opt.slope : 0;

        const deltaYaw = this._normalizeAngle(tunnelAngle - this.currentYaw);
        this.targetYaw = this.currentYaw + deltaYaw;

        // If the destination tunnel isn't already in front of us, rotate to face it FIRST before walking!
        const absDelta = Math.abs(deltaYaw);
        const turnDuration = absDelta > 0.18
            ? Math.round(Math.min(750, 220 + (absDelta / Math.PI) * 530))
            : 0;
        const walkDuration = 520;

        this._walkAnim = {
            startYaw: this.currentYaw,
            endYaw: this.targetYaw,
            tunnelAngle,
            tunnelSlope,
            startTime: performance.now(),
            turnDuration,
            walkDuration,
            onComplete
        };
    }

    /**
     * Follow the arrow in 3rd-person chase view from room to room along its entire flightPath!
     * Step 0 shows the hunter firing the arrow from their bow; subsequent rooms show the arrow
     * entering FROM the previous room's archway and curving smoothly toward the next target archway!
     */
    animateArrowFlight(flightPath, onComplete) {
        if (!this.active || !flightPath || flightPath.length < 2) {
            if (onComplete) onComplete();
            return;
        }
        this._clearEventAnim();
        this._pendingModeAfterFlight = 'move';
        this.mode = 'shoot';
        this.chaseArrow.visible = true;
        this.bowGroup.visible = false;

        this._arrowFlightAnim = {
            flightPath: [...flightPath],
            stepIdx: 0,
            startYaw: this.currentYaw,
            endYaw: this.currentYaw,
            startTime: performance.now(),
            turnDuration: 0,
            flightDuration: 680,
            curve: null,
            shooterMesh: null,
            onComplete
        };
        this._prepareArrowFlightStep(0);
    }

    _prepareArrowFlightStep(stepIdx) {
        const anim = this._arrowFlightAnim;
        if (!anim) return;

        // Clean up shooter figure from step 0 when advancing to step 1+
        if (anim.shooterMesh) {
            this.eventGroup.remove(anim.shooterMesh);
            anim.shooterMesh = null;
        }

        const fromRoom = anim.flightPath[stepIdx];
        const toRoom = anim.flightPath[stepIdx + 1];
        anim.stepIdx = stepIdx;

        // Rebuild chamber at fromRoom in shoot mode (hides room numbers as '?' in Hard Mode for stepIdx >= 1)
        this._shootPath = stepIdx === 0 ? [] : [fromRoom];
        this.rebuildRoom();

        const getAngleFor = (targetId) => {
            const opt = this._currentOptions.find(o => o.roomId === targetId);
            if (opt) return opt.angle;
            if (this._lastMapData) {
                return this._computeDirectionFromMap(fromRoom, targetId, this._lastMapData, false).angle;
            }
            return this.currentYaw;
        };

        const exitAngle = getAngleFor(toRoom);
        const exitPt = new THREE.Vector3(
            Math.sin(exitAngle) * (this._chamberR - 3),
            9.4,
            -Math.cos(exitAngle) * (this._chamberR - 3)
        );

        if (stepIdx === 0) {
            // Step 0: Show the 3rd-person hunter drawing and firing the arrow toward exitAngle!
            const deltaYaw = this._normalizeAngle(exitAngle - this.currentYaw);
            this.targetYaw = this.currentYaw + deltaYaw;
            const absDelta = Math.abs(deltaYaw);
            anim.startYaw = this.currentYaw;
            anim.endYaw = this.targetYaw;
            anim.turnDuration = absDelta > 0.16
                ? Math.round(Math.min(520, 180 + (absDelta / Math.PI) * 340))
                : 0;
            anim.flightDuration = 680;

            const floorY = this._floorHeightFn(0, 0);
            const shooter = this._createMiniHunter(false);
            // Add a small bow in the shooter's hands pointing forward
            const miniBow = new THREE.Mesh(
                new THREE.TorusGeometry(1.4, 0.12, 6, 14, Math.PI),
                new THREE.MeshStandardMaterial({ color: 0x7c3f12, roughness: 0.8 })
            );
            miniBow.rotation.y = Math.PI / 2;
            miniBow.rotation.z = -Math.PI / 2;
            miniBow.position.set(0.7, 3.6, -1.6);
            shooter.add(miniBow);

            const sx = -Math.sin(exitAngle) * 5.0;
            const sz = Math.cos(exitAngle) * 5.0;
            shooter.position.set(sx, floorY + 0.3, sz);
            shooter.rotation.y = -exitAngle;
            this.eventGroup.add(shooter);
            anim.shooterMesh = shooter;

            const startPt = new THREE.Vector3(
                -Math.sin(exitAngle) * 1.5,
                floorY + 4.4,
                Math.cos(exitAngle) * 1.5
            );
            const midPt = startPt.clone().lerp(exitPt, 0.5);
            midPt.y = 8.4;
            anim.curve = new THREE.QuadraticBezierCurve3(startPt, midPt, exitPt);
        } else {
            // Step 1+: Arrow enters FROM the previous room's archway and banks cleanly through the open center
            // into exitAngle using a 4-point CatmullRomCurve3 so sharp turns NEVER clip into walls!
            const prevRoom = anim.flightPath[stepIdx - 1];
            const entryAngle = getAngleFor(prevRoom);
            const entryDir = new THREE.Vector3(Math.sin(entryAngle), 0, -Math.cos(entryAngle));
            const exitDir = new THREE.Vector3(Math.sin(exitAngle), 0, -Math.cos(exitAngle));
            const p0 = entryDir.clone().multiplyScalar(this._chamberR - 7.5);
            p0.y = 9.4;
            const p1 = entryDir.clone().multiplyScalar(this._chamberR * 0.32);
            p1.y = 9.6;
            const p2 = exitDir.clone().multiplyScalar(this._chamberR * 0.32);
            p2.y = 9.6;
            const p3 = exitDir.clone().multiplyScalar(this._chamberR - 4.0);
            p3.y = 9.4;
            anim.curve = new THREE.CatmullRomCurve3([p0, p1, p2, p3]);
            anim.turnDuration = 0;
            anim.flightDuration = 840;
            this.currentYaw = exitAngle;
            this.targetYaw = exitAngle;
        }

        anim.startTime = performance.now();
    }

    updateState(status, mapData) {
        const prevRoom = this._lastRoomId;
        this._lastStatus = status;
        this._lastMapData = mapData;
        this._lastRoomId = status ? status.hunter : null;
        if (status && status.status === 'PLAYING' && this._eventAnim && this._eventAnim.type !== 'bat_snatch') {
            this._clearEventAnim();
        }
        this.rebuildRoom();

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

    rebuildRoom() {
        while (this.dynamicGroup.children.length > 0) {
            this.dynamicGroup.remove(this.dynamicGroup.children[0]);
        }
        this.clickableArrows = [];
        this._currentOptions = [];
        this._pitVortices = [];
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

        // Build directional options first so torches avoid tunnel archway angles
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

            // Separate close arches (>= 0.52 rad apart) so arches & hitboxes never overlap (e.g. on Waterslide)
            options.sort((a, b) => a.angle - b.angle);
            for (let pass = 0; pass < 4; pass++) {
                for (let i = 0; i < options.length; i++) {
                    const next = options[(i + 1) % options.length];
                    let gap = next.angle - options[i].angle;
                    if (i === options.length - 1) gap += Math.PI * 2;
                    if (gap < 0.52) {
                        const push = (0.52 - gap) * 0.5;
                        options[i].angle = this._normalizeAngle(options[i].angle - push);
                        next.angle = this._normalizeAngle(next.angle + push);
                    }
                }
            }
        }

        // Rebuild per-room randomized & map-shaped chamber shell (passing tunnel angles so torches don't collide)
        this._rebuildChamberShell(previewRoomId, mapName, options.map(o => o.angle));

        // Only reveal obstacles (Pits, Wumpus, Bats) in Cheat Mode, Replay, or after Game Over/Death
        const showEntities = this.difficulty === 'tutorial' || status.status !== 'PLAYING';

        if (showEntities && status.pits && status.pits.includes(previewRoomId)) {
            this._addRoomPitAbyss();
        }

        if (isShootMode && showEntities && this._shootPath.length > 0) {
            const centerFloorY = this._floorHeightFn(0, 0);
            if (previewRoomId === status.wumpus) {
                const w = this._createMiniEntity('wumpus');
                w.scale.setScalar(1.85);
                w.position.set(0, centerFloorY + 0.5, -10);
                this.dynamicGroup.add(w);
            } else if (status.bats && status.bats.includes(previewRoomId)) {
                const b = this._createMiniEntity('bats');
                b.scale.setScalar(1.65);
                b.position.set(0, centerFloorY + 1.0, -8);
                this.dynamicGroup.add(b);
            }
        }

        this._currentOptions = options;

        options.forEach((opt) => {
            const angle = opt.angle;
            const slope = opt.slope;

            let cheatEntityType = null;
            if (showEntities) {
                if (opt.roomId === status.wumpus) cheatEntityType = 'wumpus';
                else if (status.pits.includes(opt.roomId)) cheatEntityType = 'pit';
                else if (status.bats.includes(opt.roomId)) cheatEntityType = 'bats';
            }

            // Flush pitch-black stone archway (with framed monster alcove in Cheat Mode)
            const archway = this._createBlackArchway(angle, slope, opt.isViewOnly, cheatEntityType);
            this.dynamicGroup.add(archway);

            // Once 5 rooms are already selected in Shoot mode, hide clickable selection arrows so user can Fire or Clear
            if (isShootMode && this._shootPath.length >= 5) {
                return;
            }

            // Tilted numbered directional arrow mounted cleanly above the archway
            // In live Hard Mode arrow playback (not replay), mask room numbers beyond the adjacent room as '?'.
            // When aiming non-adjacent rooms in Hard Mode, append '?' (e.g. '14?') to indicate a guess!
            const maskAsQuestion = Boolean(
                this._arrowFlightAnim && this.difficulty === 'hardest' && this._arrowFlightAnim.stepIdx >= 1
            );
            const displayRoomLabel = maskAsQuestion
                ? '?'
                : (isBeyondSightInHard ? `${opt.roomId}?` : String(opt.roomId));
            const { group: arrowGroup, hitBox } = this._createNumberedArrowMesh(
                opt.roomId,
                angle,
                opt.isViewOnly,
                opt.isDecoy,
                displayRoomLabel
            );
            const arrowDist = this._chamberR - 11.5;
            const ax = Math.sin(angle) * arrowDist;
            const az = -Math.cos(angle) * arrowDist;
            const localFloorY = this._floorHeightFn(ax, az);
            arrowGroup.position.set(ax, localFloorY + 12.6, az);
            arrowGroup.rotation.y = -angle;
            this.dynamicGroup.add(arrowGroup);
            this.clickableArrows.push(hitBox);
        });
    }

    /**
     * Transform the center of the current chamber into a huge gaping bottomless pit vortex.
     */
    _addRoomPitAbyss() {
        const pitG = new THREE.Group();
        const floorY = this._floorHeightFn(0, 0);

        const abyss = new THREE.Mesh(
            new THREE.CircleGeometry(18.5, 28),
            new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide })
        );
        abyss.rotation.x = -Math.PI / 2;
        abyss.position.y = floorY + 0.35;
        pitG.add(abyss);

        const outerRim = new THREE.Mesh(
            new THREE.TorusGeometry(18.5, 1.0, 10, 32),
            new THREE.MeshBasicMaterial({ color: 0xfff3c4 })
        );
        outerRim.rotation.x = Math.PI / 2;
        outerRim.position.y = floorY + 0.55;
        pitG.add(outerRim);

        const innerRim = new THREE.Mesh(
            new THREE.TorusGeometry(11.5, 0.7, 8, 24),
            new THREE.MeshBasicMaterial({ color: 0xff8c00 })
        );
        innerRim.rotation.x = Math.PI / 2;
        innerRim.position.y = floorY - 1.5;
        pitG.add(innerRim);

        const pCount = 55;
        const pPositions = new Float32Array(pCount * 3);
        const pMeta = [];
        for (let i = 0; i < pCount; i++) {
            const rad = 2.5 + Math.random() * 19;
            const ang = Math.random() * Math.PI * 2;
            const y = floorY + (rad / 20) * 11;
            pPositions[i * 3] = Math.cos(ang) * rad;
            pPositions[i * 3 + 1] = y;
            pPositions[i * 3 + 2] = Math.sin(ang) * rad;
            pMeta.push({ radius: rad, angle: ang, speed: 5.5 + Math.random() * 4.0, swirl: 2.8 + Math.random() * 2.0 });
        }
        const pGeo = new THREE.BufferGeometry();
        pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
        const pPoints = new THREE.Points(
            pGeo,
            new THREE.PointsMaterial({ color: 0xfde68a, size: 0.9, transparent: true, opacity: 0.92 })
        );
        pitG.add(pPoints);
        this._pitVortices.push({ outerRim, innerRim, particles: pPoints, meta: pMeta, maxR: 21, maxY: 11, baseY: floorY });
        this.dynamicGroup.add(pitG);
    }

    /**
     * Build a stylized 3rd-person hunter figure for dramatic event animations.
     */
    _createMiniHunter(highlighted = false) {
        const g = new THREE.Group();
        const body = new THREE.Mesh(
            new THREE.CylinderGeometry(1.1, 1.4, 3.6, 8),
            new THREE.MeshStandardMaterial({
                color: 0x3b82f6,
                emissive: highlighted ? 0x1d4ed8 : 0x000000,
                emissiveIntensity: highlighted ? 0.9 : 0,
                roughness: 0.65
            })
        );
        body.position.y = 2.2;
        const head = new THREE.Mesh(
            new THREE.SphereGeometry(1.1, 10, 10),
            new THREE.MeshStandardMaterial({
                color: 0xf3c9ad,
                emissive: highlighted ? 0x7c5840 : 0x000000,
                emissiveIntensity: highlighted ? 0.55 : 0,
                roughness: 0.65
            })
        );
        head.position.y = 4.9;
        const hat = new THREE.Mesh(
            new THREE.ConeGeometry(1.5, 1.6, 8),
            new THREE.MeshStandardMaterial({
                color: 0x22c55e,
                emissive: highlighted ? 0x15803d : 0x000000,
                emissiveIntensity: highlighted ? 0.9 : 0,
                roughness: 0.7
            })
        );
        hat.position.y = 6.2;
        g.add(body, head, hat);

        if (highlighted) {
            // Bright glowing halo ring & personal light so the falling hunter stays clearly visible in the abyss
            const halo = new THREE.Mesh(
                new THREE.TorusGeometry(2.3, 0.24, 8, 24),
                new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
            );
            halo.rotation.x = Math.PI / 2;
            halo.position.y = 3.2;
            g.add(halo);

            const glow = new THREE.PointLight(0x7dd3fc, 2.8, 26);
            glow.position.set(0, 4.0, 0);
            g.add(glow);
        }
        return g;
    }

    _clearEventAnim() {
        this._eventAnim = null;
        while (this.eventGroup.children.length > 0) {
            this.eventGroup.remove(this.eventGroup.children[0]);
        }
        if (this.active) {
            this.bowGroup.visible = (this.mode !== 'shoot');
        }
    }

    /**
     * Play a dramatic 3rd-person event animation inside the first-person cave:
     * 'pit_fall' | 'bat_snatch' | 'wumpus_eat' | 'wumpus_killed'
     */
    playEventAnimation(type) {
        if (!this.active) return;
        this._clearEventAnim();
        this.bowGroup.visible = false;

        // Hide any Cheat-Mode doorway/chamber Wumpus meshes during Wumpus event animations so only ONE Wumpus appears!
        if (type === 'wumpus_killed' || type === 'wumpus_eat') {
            this.dynamicGroup.traverse(obj => {
                if (obj.userData && obj.userData.isWumpusEntity) {
                    obj.visible = false;
                }
            });
        }

        const floorY = this._floorHeightFn(0, 0);

        if (type === 'pit_fall') {
            const hunter = this._createMiniHunter(true);
            hunter.position.set(14, floorY + 2.5, 0);
            this.eventGroup.add(hunter);
            // 4x slower dramatic spiral into the bottomless abyss
            this._eventAnim = { type, hunter, floorY, startTime: performance.now(), duration: 5800 };
        } else if (type === 'bat_snatch') {
            const hunter = this._createMiniHunter();
            hunter.position.set(0, floorY + 0.5, 0);
            const bats = new THREE.Group();
            const batMat = new THREE.MeshStandardMaterial({ color: 0x9333ea, emissive: 0x581c87 });
            const wings = [];
            for (let i = -1; i <= 1; i += 2) {
                const b = new THREE.Group();
                const torso = new THREE.Mesh(new THREE.SphereGeometry(1.3, 8, 8), batMat);
                const wL = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.25, 1.4), batMat);
                wL.position.x = -1.8;
                const wR = wL.clone();
                wR.position.x = 1.8;
                b.add(torso, wL, wR);
                b.position.set(i * 2.6, 8.2, 0);
                bats.add(b);
                wings.push(wL, wR);
            }
            this.eventGroup.add(hunter, bats);
            this._eventAnim = { type, hunter, bats, wings, floorY, startTime: performance.now(), duration: 1200 };
        } else if (type === 'wumpus_eat') {
            const wumpus = this._createMiniEntity('wumpus');
            wumpus.scale.setScalar(2.35);
            wumpus.position.set(0, floorY + 0.8, -26);
            const hunter = this._createMiniHunter();
            hunter.position.set(0, floorY + 0.4, 3);
            this.eventGroup.add(wumpus, hunter);
            this._eventAnim = { type, wumpus, hunter, floorY, startTime: performance.now(), duration: 1350 };
        } else if (type === 'wumpus_killed') {
            const wumpus = this._createMiniEntity('wumpus');
            wumpus.scale.setScalar(2.4);
            wumpus.position.set(0, floorY + 0.8, -16);
            const arrow = this._createChaseArrow();
            arrow.scale.setScalar(0.85);
            arrow.position.set(0, floorY + 11.0, 20);
            this.eventGroup.add(wumpus, arrow);

            // Multi-wave colorful fireworks burst (triggered after Wumpus finishes toppling!)
            const fireworks = this._createFireworksBurst(new THREE.Vector3(0, floorY + 9.0, -16));
            fireworks.group.visible = false;
            this.eventGroup.add(fireworks.group);

            this._eventAnim = { type, wumpus, arrow, fireworks, floorY, startTime: performance.now(), duration: 2850 };
        } else if (type === 'shot_self') {
            // 3rd-person "arrow to the knee": arrow lands in hunter's knee -> crouches down -> falls over!
            const hunter = this._createMiniHunter(true);
            hunter.position.set(0, floorY + 0.5, -6);
            this.eventGroup.add(hunter);

            const arrow = this._createChaseArrow();
            arrow.scale.setScalar(0.42);
            arrow.position.set(0.65, floorY + 1.8, 16);
            this.eventGroup.add(arrow);

            this._eventAnim = { type, hunter, arrow, stuckToKnee: false, floorY, startTime: performance.now(), duration: 2300 };
        }
    }

    _createFireworksBurst(origin) {
        const group = new THREE.Group();
        group.position.copy(origin);
        const palette = [0xfde047, 0xff4d6d, 0x38bdf8, 0xc084fc, 0x4ade80, 0xfb923c, 0xffffff];
        const count = 110;
        const positions = new Float32Array(count * 3);
        const colors = new Float32Array(count * 3);
        const velocities = [];
        const delays = [];

        for (let i = 0; i < count; i++) {
            const wave = i < 45 ? 0 : (i < 80 ? 1 : 2);
            const theta = Math.random() * Math.PI * 2;
            const phi = Math.acos(2 * Math.random() - 1);
            const speed = (14 + Math.random() * 20) * (wave === 0 ? 1.0 : 0.85);
            velocities.push(new THREE.Vector3(
                Math.sin(phi) * Math.cos(theta) * speed,
                Math.cos(phi) * speed + 7.5,
                Math.sin(phi) * Math.sin(theta) * speed
            ));
            delays.push(wave * 0.16);
            positions[i * 3] = 0;
            positions[i * 3 + 1] = 0;
            positions[i * 3 + 2] = 0;

            const col = new THREE.Color(palette[i % palette.length]);
            colors[i * 3] = col.r;
            colors[i * 3 + 1] = col.g;
            colors[i * 3 + 2] = col.b;
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const mat = new THREE.PointsMaterial({
            size: 1.45,
            vertexColors: true,
            transparent: true,
            opacity: 1.0,
            depthWrite: false
        });
        const points = new THREE.Points(geo, mat);
        group.add(points);
        return { group, points, velocities, delays, mat };
    }

    getOffscreenIndicators() {
        if (!this.active || !this._currentOptions.length) return [];
        const halfFov = 0.62;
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

    isHitBoxInFront(hitBox) {
        if (!hitBox || !hitBox.userData) return false;
        const delta = this._normalizeAngle(hitBox.userData.angle - this.currentYaw);
        return Math.cos(delta) > 0.25;
    }

    getHoveredHitBox() {
        return this._hoveredArrow;
    }

    setHoveredHitBox(hitBox) {
        if (this._hoveredArrow && this._hoveredArrow !== hitBox) {
            this._hoveredArrow.userData.arrowGroup.scale.setScalar(1.0);
            if (this._hoveredArrow.userData.hoverRing) {
                this._hoveredArrow.userData.hoverRing.visible = false;
            }
            this._hoveredArrow.userData.mat.emissiveIntensity = 0.65;
        }
        this._hoveredArrow = hitBox || null;
        if (this._hoveredArrow && !this._hoveredArrow.userData.isViewOnly) {
            this._hoveredArrow.userData.arrowGroup.scale.setScalar(1.22);
            if (this._hoveredArrow.userData.hoverRing) {
                this._hoveredArrow.userData.hoverRing.visible = true;
            }
            this._hoveredArrow.userData.mat.emissiveIntensity = 1.45;
        }
    }

    _applyCameraPose(walkOffset = 0, walkBob = 0, walkSlope = 0, arrowLaunchOffset = 0) {
        if (!this.active) return;
        const sinY = Math.sin(this.currentYaw);
        const cosY = Math.cos(this.currentYaw);
        const rightX = cosY;
        const rightZ = sinY;

        if (this.mode === 'shoot') {
            // Chase camera flies forward right behind the arrow as it zips into each archway!
            const camForward = -17.5 + arrowLaunchOffset;
            const camY = 16.2 - Math.min(4.5, arrowLaunchOffset * 0.11);
            this.camera.position.set(sinY * camForward, camY, -cosY * camForward);
            this.camera.lookAt(sinY * (28 + arrowLaunchOffset), 7.2, -cosY * (28 + arrowLaunchOffset));

            const arrowDist = 4.0 + arrowLaunchOffset;
            const hoverY = 9.4 + Math.sin(this._time * 4.5) * 0.35;
            this.chaseArrow.position.set(sinY * arrowDist, hoverY, -cosY * arrowDist);
            this.chaseArrow.rotation.set(-0.08, -this.currentYaw, 0);
        } else {
            const baseBack = 9.0 - walkOffset;
            const camX = -sinY * baseBack;
            const camZ = cosY * baseBack;
            const groundY = this._floorHeightFn(camX, camZ);
            const eyeY = groundY + 9.2 + walkBob + Math.sin(walkSlope) * walkOffset * 0.35;

            this.camera.position.set(camX, eyeY, camZ);
            this.camera.lookAt(
                camX + sinY * 36,
                eyeY - 1.1 + Math.sin(walkSlope) * 14,
                camZ - cosY * 36
            );

            // Position right-hand bow comfortably forward-right so top limb & string are fully visible
            const idleBobY = Math.sin(this._time * 2.2) * 0.1 + walkBob * 0.55;
            const idleBobX = Math.cos(this._time * 1.1) * 0.06;
            const fwd = 6.2;
            const right = 2.4 + idleBobX;
            this.bowGroup.position.set(
                camX + sinY * fwd + rightX * right,
                eyeY - 1.95 + idleBobY,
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
            const elapsed = performance.now() - anim.startTime;
            if (anim.turnDuration > 0 && elapsed < anim.turnDuration) {
                // Phase 1: Rotate smoothly to face the tunnel before stepping forward
                const turnT = Math.min(1, elapsed / anim.turnDuration);
                const easeTurn = turnT < 0.5 ? 2 * turnT * turnT : 1 - Math.pow(-2 * turnT + 2, 2) / 2;
                this.currentYaw = anim.startYaw + (anim.endYaw - anim.startYaw) * easeTurn;
                walkOffset = 0;
                walkBob = 0;
                walkSlope = 0;
            } else {
                // Phase 2: Facing the tunnel — walk straight down it!
                this.currentYaw = anim.endYaw;
                const walkElapsed = elapsed - anim.turnDuration;
                const rawT = Math.min(1, walkElapsed / anim.walkDuration);
                const easeT = rawT < 0.5 ? 2 * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 2) / 2;
                walkOffset = easeT * (this._chamberR - 5);
                walkBob = Math.abs(Math.sin(rawT * Math.PI * 3.5)) * 1.05;
                walkSlope = anim.tunnelSlope;

                if (rawT >= 1) {
                    const cb = anim.onComplete;
                    this._walkAnim = null;
                    if (cb) cb();
                    return;
                }
            }
        } else if (this._arrowFlightAnim) {
            const anim = this._arrowFlightAnim;
            const elapsed = performance.now() - anim.startTime;
            if (anim.turnDuration > 0 && elapsed < anim.turnDuration) {
                // Phase 1 (Step 0): Rotate to face the target tunnel while hunter draws the bow
                const turnT = Math.min(1, elapsed / anim.turnDuration);
                const easeTurn = turnT < 0.5 ? 2 * turnT * turnT : 1 - Math.pow(-2 * turnT + 2, 2) / 2;
                this.currentYaw = anim.startYaw + (anim.endYaw - anim.startYaw) * easeTurn;
                this._applyCameraPose(0, 0, 0, 0);
                return;
            } else {
                // Phase 2: Fly arrow along curved Bezier trajectory with chase camera banking behind it!
                const flightElapsed = elapsed - anim.turnDuration;
                const rawT = Math.min(1, flightElapsed / anim.flightDuration);
                const arrowPos = anim.curve.getPoint(rawT);
                const tangent = anim.curve.getTangent(rawT).normalize();
                const yawAlongCurve = Math.atan2(tangent.x, -tangent.z);
                this.currentYaw = yawAlongCurve;

                this.chaseArrow.position.copy(arrowPos);
                this.chaseArrow.rotation.set(-0.06, -yawAlongCurve, 0);

                // Camera trails smoothly behind the curving arrow, clamped inside chamber walls so it never clips!
                const camBack = 15.0;
                const camPos = arrowPos.clone().addScaledVector(tangent, -camBack);
                const camHorizR = Math.hypot(camPos.x, camPos.z);
                const maxCamR = this._chamberR - 5.5;
                if (camHorizR > maxCamR) {
                    const scale = maxCamR / camHorizR;
                    camPos.x *= scale;
                    camPos.z *= scale;
                }
                camPos.y = Math.max(5.5, arrowPos.y + 4.8);
                this.camera.position.copy(camPos);
                const lookPt = arrowPos.clone().addScaledVector(tangent, 18);
                lookPt.y = Math.max(4.0, arrowPos.y - 1.2);
                this.camera.lookAt(lookPt);

                if (rawT >= 1) {
                    if (anim.stepIdx + 1 < anim.flightPath.length - 1) {
                        this._prepareArrowFlightStep(anim.stepIdx + 1);
                    } else {
                        if (anim.shooterMesh) {
                            this.eventGroup.remove(anim.shooterMesh);
                            anim.shooterMesh = null;
                        }
                        const cb = anim.onComplete;
                        const nextMode = this._pendingModeAfterFlight || 'move';
                        this._arrowFlightAnim = null;
                        this._pendingModeAfterFlight = null;
                        this.mode = nextMode;
                        this._shootPath = [];
                        this.chaseArrow.visible = (this.mode === 'shoot');
                        this.bowGroup.visible = (this.mode !== 'shoot');
                        if (cb) cb();
                    }
                }
                return;
            }
        } else {
            const diff = this.targetYaw - this.currentYaw;
            if (Math.abs(diff) > 0.001) {
                this.currentYaw += diff * 0.14;
            } else {
                this.currentYaw = this.targetYaw;
            }
        }

        // Animate rushing wind/dust particles in any visible pit vortices
        for (const v of this._pitVortices) {
            if (v.outerRim) v.outerRim.rotation.z = time * 2.2;
            if (v.innerRim) v.innerRim.rotation.z = -time * 3.4;
            const posAttr = v.particles.geometry.attributes.position;
            const baseY = v.baseY || 0;
            for (let i = 0; i < v.meta.length; i++) {
                const p = v.meta[i];
                const pull = 1 + Math.max(0, v.maxR - p.radius) * 0.14;
                p.radius -= p.speed * pull * 0.016;
                p.angle += p.swirl * pull * 0.016;
                if (p.radius <= 0.8) {
                    p.radius = v.maxR * (0.75 + Math.random() * 0.25);
                    p.angle = Math.random() * Math.PI * 2;
                }
                const py = baseY + 0.3 + (p.radius / v.maxR) * v.maxY;
                posAttr.setXYZ(i, Math.cos(p.angle) * p.radius, py, Math.sin(p.angle) * p.radius);
            }
            posAttr.needsUpdate = true;
        }

        // Dramatic 3rd-person event animations (pit fall, bat snatch, wumpus eat, wumpus killed)
        if (this._eventAnim) {
            const ev = this._eventAnim;
            const rawT = Math.min(1, (performance.now() - ev.startTime) / ev.duration);
            if (ev.type === 'pit_fall') {
                // Slow 4x spiral down into the gaping abyss with zoomed-out camera view
                const radius = (1 - rawT) * 14.5;
                const ang = rawT * Math.PI * 10.0;
                ev.hunter.position.set(
                    Math.cos(ang) * radius,
                    ev.floorY + 3.0 - rawT * 24.0,
                    Math.sin(ang) * radius
                );
                ev.hunter.rotation.y = ang * 1.4;
                ev.hunter.rotation.z = rawT * 3.2;
                const s = Math.max(0.015, 1 - rawT * 0.96);
                ev.hunter.scale.setScalar(s);
                this.camera.position.set(0, ev.floorY + 34, 42);
                this.camera.lookAt(0, ev.floorY - 3, 0);
            } else if (ev.type === 'bat_snatch') {
                // Bats swoop down, grab hunter, and carry him up toward the ceiling
                const lift = rawT < 0.3 ? 0 : Math.pow((rawT - 0.3) / 0.7, 1.5) * 24;
                ev.hunter.position.y = ev.floorY + 0.5 + lift;
                ev.hunter.rotation.z = Math.sin(rawT * 20) * 0.25;
                ev.bats.position.y = (rawT < 0.3 ? (1 - rawT / 0.3) * 14 : 0) + lift;
                const flap = Math.sin(time * 24) * 0.55;
                ev.wings.forEach((w, idx) => { w.rotation.z = idx % 2 === 0 ? flap : -flap; });
                this.camera.position.set(0, ev.floorY + 11, 22);
                this.camera.lookAt(0, ev.floorY + 6 + lift * 0.6, 0);
                if (rawT >= 1) this._clearEventAnim();
            } else if (ev.type === 'wumpus_eat') {
                // Wumpus lunges from the shadows & chomps the hunter with camera shake
                const lunge = Math.min(1, rawT * 1.6);
                ev.wumpus.position.z = -24 + lunge * 24;
                ev.wumpus.position.y = ev.floorY + 1.0 + Math.sin(lunge * Math.PI) * 5.0;
                if (rawT > 0.55) {
                    const shrink = Math.max(0.01, 1 - (rawT - 0.55) / 0.45);
                    ev.hunter.scale.setScalar(shrink);
                    ev.hunter.rotation.y += 0.35;
                }
                const shake = rawT > 0.45 ? (1 - rawT) * 1.8 : 0;
                this.camera.position.set(
                    Math.sin(time * 55) * shake,
                    ev.floorY + 11 + Math.cos(time * 48) * shake,
                    22
                );
                this.camera.lookAt(0, ev.floorY + 5, -4);
            } else if (ev.type === 'wumpus_killed') {
                // Phase 1 (0..0.18): Arrow zips into giant scary Wumpus
                // Phase 2 (0.18..0.54): Wumpus spins & topples in defeat
                // Phase 3 (0.54..1.0): Wumpus explodes into multi-wave colorful fireworks!
                if (rawT < 0.18) {
                    const ft = rawT / 0.18;
                    ev.arrow.position.z = 20 - ft * 34;
                } else if (rawT < 0.54) {
                    ev.arrow.visible = false;
                    const dt = (rawT - 0.18) / 0.36;
                    ev.wumpus.rotation.y = dt * Math.PI * 3.5;
                    ev.wumpus.rotation.x = Math.min(Math.PI / 2, dt * Math.PI * 0.9);
                    ev.wumpus.scale.setScalar(Math.max(0.4, 2.4 * (1 - dt * 0.55)));
                } else {
                    ev.arrow.visible = false;
                    ev.wumpus.visible = false;
                    const fw = ev.fireworks;
                    fw.group.visible = true;
                    const burstT = (rawT - 0.54) / 0.46; // 0..1
                    const posAttr = fw.points.geometry.attributes.position;
                    for (let i = 0; i < fw.velocities.length; i++) {
                        const localT = Math.max(0, burstT - fw.delays[i]);
                        const v = fw.velocities[i];
                        const px = v.x * localT;
                        const py = v.y * localT - 13.5 * localT * localT;
                        const pz = v.z * localT;
                        posAttr.setXYZ(i, px, py, pz);
                    }
                    posAttr.needsUpdate = true;
                    fw.mat.opacity = Math.max(0, 1 - Math.pow(burstT, 1.8));
                    fw.mat.size = 1.65 - burstT * 0.55;
                }
                this.camera.position.set(0, ev.floorY + 13, 27);
                this.camera.lookAt(0, ev.floorY + 8, -14);
            } else if (ev.type === 'shot_self') {
                // Phase 1 (0..0.26): Arrow zips into the hunter's right knee
                // Phase 2 (0.26..0.62): Hunter crouches down clutching the knee with arrow sticking out
                // Phase 3 (0.62..1.0): Hunter topples over flat onto the cavern floor!
                if (rawT < 0.26) {
                    const ft = rawT / 0.26;
                    ev.arrow.position.set(0.65, ev.floorY + 1.8, 16 - ft * 20.5);
                } else {
                    if (!ev.stuckToKnee) {
                        ev.stuckToKnee = true;
                        // Attach arrow directly to hunter's knee so it moves as they crouch & fall over
                        this.eventGroup.remove(ev.arrow);
                        ev.arrow.position.set(0.65, 1.35, 1.9);
                        ev.arrow.rotation.set(0.18, 0.15, 0);
                        ev.hunter.add(ev.arrow);
                    }
                    if (rawT < 0.62) {
                        const ct = (rawT - 0.26) / 0.36;
                        const easeC = ct < 0.5 ? 2 * ct * ct : 1 - Math.pow(-2 * ct + 2, 2) / 2;
                        ev.hunter.scale.set(1 + easeC * 0.12, 1 - easeC * 0.38, 1 + easeC * 0.12);
                        ev.hunter.position.y = ev.floorY + 0.5 - easeC * 0.3;
                        ev.hunter.rotation.z = Math.sin(ct * Math.PI * 5) * 0.14;
                    } else {
                        const fallT = (rawT - 0.62) / 0.38;
                        const easeF = fallT * fallT;
                        ev.hunter.scale.set(1.12, 0.68, 1.12);
                        ev.hunter.rotation.z = easeF * (Math.PI * 0.5);
                        ev.hunter.position.y = ev.floorY + 0.2 + easeF * 0.8;
                    }
                }
                this.camera.position.set(5, ev.floorY + 8.5, 11);
                this.camera.lookAt(0, ev.floorY + 2.8, -6);
            }
            return;
        }

        // Flicker chamber torchlight & individual wall torch flames + volumetric light cones
        const baseTorch = window.innerWidth <= 860 ? 2.85 : 2.15;
        this.torchLight.intensity = baseTorch + Math.sin(time * 9.5) * 0.22 + Math.cos(time * 17.0) * 0.12;
        for (let i = 0; i < this._torchFlames.length; i++) {
            const fl = this._torchFlames[i];
            const s = 0.92 + Math.sin(time * 13.0 + i * 2.1) * 0.14;
            fl.scale.set(1.0, s, 1.0);
            if (this._torchCones[i]) {
                this._torchCones[i].material.opacity = 0.11 + Math.sin(time * 11.0 + i * 1.7) * 0.03;
            }
        }

        this._applyCameraPose(walkOffset, walkBob, walkSlope, arrowLaunchOffset);
    }
}
