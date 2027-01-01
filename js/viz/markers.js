import * as THREE from 'three';

/**
 * Creates and manages 3D entity markers and path animations
 */
export class MarkerManager {
    constructor(scene) {
        this.scene = scene;
        this.markersGroup = new THREE.Group();
        this.scene.add(this.markersGroup);

        this.playerMesh = this._createPlayerMesh();
        this.wumpusMesh = this._createWumpusMesh();
        this.pitMeshes = [this._createPitMesh(), this._createPitMesh()];
        this.batMeshes = [this._createBatMesh(), this._createBatMesh()];
        this.arrowMesh = this._createArrowMesh();

        this.markersGroup.add(this.playerMesh);
        this.markersGroup.add(this.wumpusMesh);
        this.pitMeshes.forEach(m => this.markersGroup.add(m));
        this.batMeshes.forEach(m => this.markersGroup.add(m));
        this.markersGroup.add(this.arrowMesh);

        // Hide markers initially
        this.wumpusMesh.visible = false;
        this.pitMeshes.forEach(m => m.visible = false);
        this.batMeshes.forEach(m => m.visible = false);
        this.arrowMesh.visible = false;

        // Active animations
        this.activeMoveAnimation = null;
        this.activeArrowAnimation = null;
        this.activeEventAnimation = null;
    }

    /**
     * Trigger dramatic 3D event animations on the normal 3D cave board:
     * 'pit_fall' | 'bat_snatch' | 'wumpus_eat' | 'wumpus_killed'
     */
    playEventAnimation(type, opts = {}) {
        const durationMap = {
            pit_fall: 4800,
            bat_snatch: 1650,
            wumpus_eat: 1400,
            wumpus_killed: 2700,
            shot_self: 2200
        };
        const anim = {
            type,
            startTime: performance.now(),
            duration: durationMap[type] || 1300,
            onComplete: opts.onComplete || null
        };

        // For bat_snatch in orbital view, use the EXACT bat from batRoom to carry the player
        // from batPos -> dropPos and then fly smoothly back to its original batPos perch!
        if (type === 'bat_snatch' && this.batMeshes.length > 0 && this.playerMesh) {
            const idx = (typeof opts.batIndex === 'number' && opts.batIndex >= 0 && opts.batIndex < this.batMeshes.length)
                ? opts.batIndex
                : 0;
            const bat = this.batMeshes[idx];
            anim.bat = bat;
            anim.batWasVisible = bat.visible;
            anim.batPos = opts.batPos ? opts.batPos.clone() : bat.position.clone();
            anim.dropPos = opts.dropPos ? opts.dropPos.clone() : this.playerMesh.position.clone();
            anim.batOrigPos = bat.position.clone();
            anim.batOrigQuat = bat.quaternion.clone();
            anim.dropped = false;
            bat.visible = true;
        }

        // For wumpus_killed in orbital view, prepare colorful 3D fireworks burst at the Wumpus's position
        if (type === 'wumpus_killed' && this.wumpusMesh) {
            this._removeFireworks();
            const palette = [0xfde047, 0xff4d6d, 0x38bdf8, 0xc084fc, 0x4ade80, 0xfb923c, 0xffffff];
            const count = 90;
            const positions = new Float32Array(count * 3);
            const colors = new Float32Array(count * 3);
            const velocities = [];
            for (let i = 0; i < count; i++) {
                const theta = Math.random() * Math.PI * 2;
                const phi = Math.acos(2 * Math.random() - 1);
                const speed = 42 + Math.random() * 58;
                velocities.push(new THREE.Vector3(
                    Math.sin(phi) * Math.cos(theta) * speed,
                    Math.cos(phi) * speed,
                    Math.sin(phi) * Math.sin(theta) * speed
                ));
                const col = new THREE.Color(palette[i % palette.length]);
                colors[i * 3] = col.r;
                colors[i * 3 + 1] = col.g;
                colors[i * 3 + 2] = col.b;
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            const mat = new THREE.PointsMaterial({
                size: 5.5,
                vertexColors: true,
                transparent: true,
                opacity: 1.0,
                depthWrite: false
            });
            const points = new THREE.Points(geo, mat);
            points.position.copy(this.wumpusMesh.position);
            points.visible = false;
            this.markersGroup.add(points);
            this._fireworksPoints = points;
            anim.fireworks = { points, velocities, mat };
        }

        // For shot_self in orbital view, create a small arrow that lands in the player's knee!
        if (type === 'shot_self' && this.playerMesh && this.playerMesh.userData && this.playerMesh.userData.figure) {
            this._removeKneeArrow();
            const arrowG = new THREE.Group();
            const shaft = new THREE.Mesh(
                new THREE.CylinderGeometry(0.45, 0.45, 10, 6),
                new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.6 })
            );
            shaft.rotation.x = Math.PI / 2;
            const tip = new THREE.Mesh(
                new THREE.ConeGeometry(1.1, 3.0, 6),
                new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.78, roughness: 0.3 })
            );
            tip.rotation.x = -Math.PI / 2;
            tip.position.z = -6.0;
            arrowG.add(shaft, tip);
            // Position near knee height on the player figure
            arrowG.position.set(2.5, 4.5, 22);
            this.playerMesh.userData.figure.add(arrowG);
            this._kneeArrow = arrowG;
            anim.kneeArrow = arrowG;
        }

        this.activeEventAnimation = anim;
    }

    _removeKneeArrow() {
        if (this._kneeArrow && this._kneeArrow.parent) {
            this._kneeArrow.parent.remove(this._kneeArrow);
        }
        this._kneeArrow = null;
    }

    _removeFireworks() {
        if (this._fireworksPoints) {
            this.markersGroup.remove(this._fireworksPoints);
            this._fireworksPoints.geometry.dispose();
            this._fireworksPoints.material.dispose();
            this._fireworksPoints = null;
        }
    }

    resetEventTransforms() {
        this.activeEventAnimation = null;
        this._removeFireworks();
        this._removeKneeArrow();
        if (this.playerMesh && this.playerMesh.userData && this.playerMesh.userData.figure) {
            const fig = this.playerMesh.userData.figure;
            fig.scale.setScalar(1);
            fig.rotation.set(Math.PI / 2, 0, 0);
            fig.position.z = 0;
        }
        if (this.wumpusMesh && this.wumpusMesh.children[0]) {
            const inner = this.wumpusMesh.children[0];
            inner.visible = true;
            inner.scale.setScalar(1);
            inner.rotation.set(Math.PI / 2, 0, 0);
            inner.position.set(0, 0, 0);
        }
    }

    _createPlayerMesh() {
        const group = new THREE.Group();

        // Little explorer/hunter figure standing upright along +Z (orientOutward aims +Z radially away from cave)
        const figure = new THREE.Group();
        // Rotate local +Y (head-to-feet) to +Z so hunter stands outward on the node
        figure.rotation.x = Math.PI / 2;

        // Glowing base halo pad
        const ringGeom = new THREE.TorusGeometry(11, 1.3, 8, 24);
        const ringMat = new THREE.MeshBasicMaterial({ color: 0x33ffff });
        const ring = new THREE.Mesh(ringGeom, ringMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 1;
        figure.add(ring);

        // Boots / Legs
        const bootMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 });
        const legGeom = new THREE.CylinderGeometry(2.2, 2.0, 7, 8);
        const legL = new THREE.Mesh(legGeom, bootMat);
        legL.position.set(-2.8, 4.5, 0);
        const legR = new THREE.Mesh(legGeom, bootMat);
        legR.position.set(2.8, 4.5, 0);
        figure.add(legL, legR);

        // Tunic / Torso
        const tunicMat = new THREE.MeshStandardMaterial({
            color: 0x00c8e6,
            emissive: 0x004466,
            roughness: 0.35,
            metalness: 0.3
        });
        const torso = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 6.2, 12, 10), tunicMat);
        torso.position.y = 12.5;
        figure.add(torso);

        // Arms reaching forward along +Z (facing same way as eyes)
        const armGeom = new THREE.CylinderGeometry(1.5, 1.5, 8.5, 8);
        const handMat = new THREE.MeshStandardMaterial({ color: 0xfbd38d, roughness: 0.6 });
        const handGeom = new THREE.SphereGeometry(1.7, 8, 8);

        // Left arm extended forward holding the bow handle
        const armL = new THREE.Mesh(armGeom, tunicMat);
        armL.position.set(-3.8, 13.8, 4.6);
        armL.rotation.x = Math.PI / 2;
        armL.rotation.z = -0.32;
        figure.add(armL);

        const handL = new THREE.Mesh(handGeom, handMat);
        handL.position.set(-2.2, 13.8, 8.6);
        figure.add(handL);

        // Right arm slightly tucked forward drawing the bowstring
        const armR = new THREE.Mesh(armGeom, tunicMat);
        armR.position.set(4.6, 13.8, 3.2);
        armR.rotation.x = Math.PI / 2;
        armR.rotation.z = 0.42;
        figure.add(armR);

        const handR = new THREE.Mesh(handGeom, handMat);
        handR.position.set(2.5, 13.8, 6.2);
        figure.add(handR);

        // Vertical wooden bow held directly in front, curving forward toward +Z
        const bowGroup = new THREE.Group();
        bowGroup.position.set(0, 14.0, 8.6);

        const bowGeom = new THREE.TorusGeometry(6.8, 0.75, 6, 16, Math.PI);
        const bowMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.55 });
        const bow = new THREE.Mesh(bowGeom, bowMat);
        // Orient arc in YZ plane with belly pointing forward (+Z) and tips curving back (-Z)
        bow.rotation.y = Math.PI / 2;
        bow.rotation.z = -Math.PI / 2;
        bowGroup.add(bow);

        // Crisp bowstring connecting the two bow tips
        const stringGeom = new THREE.CylinderGeometry(0.22, 0.22, 13.4, 4);
        const stringMat = new THREE.MeshBasicMaterial({ color: 0xf1f5f9 });
        const bowString = new THREE.Mesh(stringGeom, stringMat);
        bowString.position.set(0, 0, -0.4);
        bowGroup.add(bowString);

        // Tiny nocked arrow pointing straight forward (+Z)
        const shaftGeom = new THREE.CylinderGeometry(0.32, 0.32, 9.0, 6);
        const shaft = new THREE.Mesh(shaftGeom, new THREE.MeshBasicMaterial({ color: 0xfef08a }));
        shaft.rotation.x = Math.PI / 2;
        shaft.position.set(0, 0, 3.2);
        bowGroup.add(shaft);

        const tipGeom = new THREE.ConeGeometry(1.1, 2.8, 6);
        const tip = new THREE.Mesh(tipGeom, new THREE.MeshBasicMaterial({ color: 0xe2e8f0 }));
        tip.rotation.x = Math.PI / 2;
        tip.position.set(0, 0, 8.4);
        bowGroup.add(tip);

        figure.add(bowGroup);

        // Head
        const skinMat = new THREE.MeshStandardMaterial({ color: 0xfbd38d, roughness: 0.6 });
        const head = new THREE.Mesh(new THREE.SphereGeometry(5.0, 14, 14), skinMat);
        head.position.y = 22.0;
        figure.add(head);

        // Eyes
        const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
        const eyeGeom = new THREE.SphereGeometry(0.9, 6, 6);
        const eyeL = new THREE.Mesh(eyeGeom, eyeMat);
        eyeL.position.set(-1.8, 22.5, 4.3);
        const eyeR = new THREE.Mesh(eyeGeom, eyeMat);
        eyeR.position.set(1.8, 22.5, 4.3);
        figure.add(eyeL, eyeR);

        // Pointed explorer cap with bright brim
        const capMat = new THREE.MeshStandardMaterial({
            color: 0x0ea5e9,
            emissive: 0x0369a1,
            roughness: 0.4
        });
        const brim = new THREE.Mesh(new THREE.TorusGeometry(4.8, 1.0, 8, 16), new THREE.MeshBasicMaterial({ color: 0xe0f2fe }));
        brim.position.y = 25.0;
        brim.rotation.x = Math.PI / 2;
        figure.add(brim);

        const hat = new THREE.Mesh(new THREE.ConeGeometry(4.6, 10, 10), capMat);
        hat.position.set(0, 29.8, -0.8);
        hat.rotation.x = -0.18;
        figure.add(hat);

        group.add(figure);
        group.userData = { figure };
        group.name = 'player';
        return group;
    }

    _createWumpusMesh() {
        const outer = new THREE.Group();
        const group = new THREE.Group();
        // Rotate local +Y (feet->head) to +Z (outward normal) so Wumpus stands upright facing forward
        group.rotation.x = Math.PI / 2;
        outer.add(group);

        // 1. Hunched Muscular Demon Body
        const torsoGeom = new THREE.DodecahedronGeometry(20, 1);
        const hideMat = new THREE.MeshStandardMaterial({
            color: 0x1a0606,
            emissive: 0x330005,
            roughness: 0.9,
            metalness: 0.3,
            flatShading: true
        });
        const torso = new THREE.Mesh(torsoGeom, hideMat);
        torso.scale.set(1.1, 1.25, 0.95);
        group.add(torso);

        // Dorsal Spines along spine
        const spineMat = new THREE.MeshStandardMaterial({ color: 0x0d0303, roughness: 0.7 });
        for (let i = 0; i < 4; i++) {
            const spineGeom = new THREE.ConeGeometry(3.5 - i * 0.5, 14 - i * 2, 5);
            const spine = new THREE.Mesh(spineGeom, spineMat);
            spine.position.set(0, 10 - i * 7, -12 - i * 2);
            spine.rotation.x = -0.5 - i * 0.15;
            group.add(spine);
        }

        // 2. Menacing Head with Heavy Brow
        const headGroup = new THREE.Group();
        headGroup.position.set(0, 6, 12);

        const skullGeom = new THREE.BoxGeometry(18, 14, 18);
        const skull = new THREE.Mesh(skullGeom, hideMat);
        headGroup.add(skull);

        // Heavy Brow Ridge
        const browGeom = new THREE.BoxGeometry(20, 4, 8);
        const browMat = new THREE.MeshStandardMaterial({ color: 0x0f0202, roughness: 0.95 });
        const brow = new THREE.Mesh(browGeom, browMat);
        brow.position.set(0, 5, 8);
        headGroup.add(brow);

        // 3. Piercing Predatory Eyes (4 eyes)
        const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff1a00 });
        const eyeGeom = new THREE.SphereGeometry(2.8, 10, 10);
        
        // Primary glowing eyes
        const eyeL = new THREE.Mesh(eyeGeom, eyeMat);
        eyeL.position.set(-6, 2, 9.5);
        const eyeR = new THREE.Mesh(eyeGeom, eyeMat);
        eyeR.position.set(6, 2, 9.5);
        headGroup.add(eyeL);
        headGroup.add(eyeR);

        // Secondary smaller sinister eyes
        const subEyeMat = new THREE.MeshBasicMaterial({ color: 0xffaa00 });
        const subEyeGeom = new THREE.SphereGeometry(1.6, 8, 8);
        const subEyeL = new THREE.Mesh(subEyeGeom, subEyeMat);
        subEyeL.position.set(-8.5, 4.5, 8.5);
        const subEyeR = new THREE.Mesh(subEyeGeom, subEyeMat);
        subEyeR.position.set(8.5, 4.5, 8.5);
        headGroup.add(subEyeL);
        headGroup.add(subEyeR);

        // Menacing crimson eye glow light
        const eyeGlow = new THREE.PointLight(0xff1100, 2.0, 90);
        eyeGlow.position.set(0, 2, 16);
        headGroup.add(eyeGlow);

        // 4. Gaping Maw & Lethal Fangs
        const mouthCavityGeom = new THREE.BoxGeometry(13, 8, 8);
        const mouthCavityMat = new THREE.MeshBasicMaterial({ color: 0x050000 });
        const mouthCavity = new THREE.Mesh(mouthCavityGeom, mouthCavityMat);
        mouthCavity.position.set(0, -3, 8);
        headGroup.add(mouthCavity);

        // Upper Sabre Fangs
        const fangMat = new THREE.MeshStandardMaterial({
            color: 0xfffff2,
            roughness: 0.2,
            metalness: 0.1
        });
        const mainFangGeom = new THREE.ConeGeometry(2.2, 11, 6);
        const uFangL = new THREE.Mesh(mainFangGeom, fangMat);
        uFangL.position.set(-5, -3, 11);
        uFangL.rotation.x = Math.PI;
        uFangL.rotation.z = -0.15;
        headGroup.add(uFangL);

        const uFangR = new THREE.Mesh(mainFangGeom, fangMat);
        uFangR.position.set(5, -3, 11);
        uFangR.rotation.x = Math.PI;
        uFangR.rotation.z = 0.15;
        headGroup.add(uFangR);

        // Serrated upper teeth
        for (let x = -3; x <= 3; x += 2) {
            const tooth = new THREE.Mesh(new THREE.ConeGeometry(1.1, 5, 4), fangMat);
            tooth.position.set(x, -2, 11);
            tooth.rotation.x = Math.PI;
            headGroup.add(tooth);
        }

        // Hinged Aggressive Lower Jaw
        const jawGroup = new THREE.Group();
        jawGroup.position.set(0, -6, 4);
        jawGroup.rotation.x = 0.35; // opened wide

        const jawMesh = new THREE.Mesh(new THREE.BoxGeometry(15, 5, 14), hideMat);
        jawMesh.position.set(0, 0, 6);
        jawGroup.add(jawMesh);

        // Lower Tusks pointing up
        const lTuskL = new THREE.Mesh(mainFangGeom, fangMat);
        lTuskL.position.set(-5, 3, 11);
        lTuskL.rotation.z = 0.2;
        jawGroup.add(lTuskL);

        const lTuskR = new THREE.Mesh(mainFangGeom, fangMat);
        lTuskR.position.set(5, 3, 11);
        lTuskR.rotation.z = -0.2;
        jawGroup.add(lTuskR);

        headGroup.add(jawGroup);
        group.add(headGroup);

        // 5. Massive Curved Demon Horns
        const hornMat = new THREE.MeshStandardMaterial({
            color: 0x0c0c0e,
            roughness: 0.4,
            metalness: 0.6
        });
        
        const createCurvedHorn = (isLeft) => {
            const horn = new THREE.Group();
            const segments = 5;
            for (let i = 0; i < segments; i++) {
                const rBase = 4.5 * (1 - i / segments);
                const rTop = 4.5 * (1 - (i + 1) / segments);
                const segGeom = new THREE.CylinderGeometry(rTop, rBase, 8, 8);
                const seg = new THREE.Mesh(segGeom, hornMat);
                seg.position.set(0, i * 6.5, 0);
                seg.rotation.z = (isLeft ? -0.18 : 0.18) * (i + 1);
                seg.rotation.x = -0.08 * (i + 1);
                horn.add(seg);
            }
            horn.position.set(isLeft ? -10 : 10, 12, 6);
            horn.rotation.z = isLeft ? -0.4 : 0.4;
            horn.rotation.y = isLeft ? -0.2 : 0.2;
            return horn;
        };

        group.add(createCurvedHorn(true));
        group.add(createCurvedHorn(false));

        // 6. Demonic Claws Reaching Outward
        const createClawHand = (isLeft) => {
            const arm = new THREE.Group();
            const armMesh = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 3.5, 16, 8), hideMat);
            armMesh.position.set(0, -6, 6);
            armMesh.rotation.x = 0.8;
            arm.add(armMesh);

            const talonMat = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.3 });
            for (let t = -1; t <= 1; t++) {
                const talon = new THREE.Mesh(new THREE.ConeGeometry(1.6, 9, 5), talonMat);
                talon.position.set(t * 3, -12, 14);
                talon.rotation.x = 1.3;
                talon.rotation.z = t * 0.2;
                arm.add(talon);
            }

            arm.position.set(isLeft ? -16 : 16, 0, 4);
            arm.rotation.y = isLeft ? 0.3 : -0.3;
            return arm;
        };

        const leftArm = createClawHand(true);
        const rightArm = createClawHand(false);
        group.add(leftArm);
        group.add(rightArm);

        // Store animated parts in userData on outer root
        outer.userData = { jawGroup, headGroup, eyeGlow, leftArm, rightArm };
        outer.name = 'wumpus';
        return outer;
    }

    _createPitMesh() {
        const group = new THREE.Group();

        // 1. Deep dark tapered vortex/twister funnel sucking downward into the node (-Z)
        const funnelGeom = new THREE.CylinderGeometry(13.0, 1.6, 22, 20, 1, true);
        const funnelMat = new THREE.MeshBasicMaterial({
            color: 0x050200,
            side: THREE.DoubleSide
        });
        const funnel = new THREE.Mesh(funnelGeom, funnelMat);
        funnel.rotation.x = Math.PI / 2;
        funnel.position.z = -9.0; // mouth at z=+2, tip plunges down to z=-20
        group.add(funnel);

        // Inner dark bottom cap so you never see through the tip
        const cap = new THREE.Mesh(
            new THREE.CircleGeometry(2.2, 12),
            new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide })
        );
        cap.position.z = -19.8;
        group.add(cap);

        // 2. Tight bright white-yellow-orange glowing Event Horizon vortex rings (mouth + deep swirl)
        const horizonRing = new THREE.Mesh(
            new THREE.TorusGeometry(13.0, 1.0, 10, 32),
            new THREE.MeshBasicMaterial({
                color: 0xfff3c4,
                transparent: true,
                opacity: 0.96
            })
        );
        horizonRing.position.z = 2.0;
        group.add(horizonRing);

        const midSwirlRing = new THREE.Mesh(
            new THREE.TorusGeometry(8.2, 0.7, 8, 24),
            new THREE.MeshBasicMaterial({
                color: 0xffa726,
                transparent: true,
                opacity: 0.75
            })
        );
        midSwirlRing.position.z = -5.5;
        group.add(midSwirlRing);

        const horizonGlow = new THREE.Mesh(
            new THREE.RingGeometry(11.8, 17.5, 28),
            new THREE.MeshBasicMaterial({
                color: 0xff8c1a,
                transparent: true,
                opacity: 0.36,
                side: THREE.DoubleSide,
                depthWrite: false
            })
        );
        horizonGlow.position.z = 2.2;
        group.add(horizonGlow);

        // 3. Infalling stars / dust particles spiraling downward into the twister funnel
        const particleCount = 52;
        const positions = new Float32Array(particleCount * 3);
        const particleMeta = [];
        for (let i = 0; i < particleCount; i++) {
            const angle = Math.random() * Math.PI * 2;
            const radius = 3.5 + Math.random() * 17;
            const z = (radius - 11) * 0.5 + (Math.random() - 0.5) * 4;
            const speed = 5.0 + Math.random() * 5.0;
            const swirl = 2.8 + Math.random() * 2.8;
            particleMeta.push({ angle, radius, z, speed, swirl });
            positions[i * 3] = Math.cos(angle) * radius;
            positions[i * 3 + 1] = Math.sin(angle) * radius;
            positions[i * 3 + 2] = z;
        }
        const pGeom = new THREE.BufferGeometry();
        pGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const pMat = new THREE.PointsMaterial({
            color: 0xffe8a3,
            size: 1.9,
            transparent: true,
            opacity: 0.95,
            depthWrite: false
        });
        const particles = new THREE.Points(pGeom, pMat);
        group.add(particles);

        group.userData = { horizonRing, midSwirlRing, horizonGlow, particles, particleMeta };
        group.scale.setScalar(1.3);
        group.name = 'pit';
        return group;
    }

    _createBatMesh() {
        const outer = new THREE.Group();
        const group = new THREE.Group();
        // Rotate local +Y (bottom->ears) to +Z (outward normal) so Bat faces forward instead of up
        group.rotation.x = Math.PI / 2;
        outer.add(group);

        // Central purple bat body
        const bodyGeom = new THREE.SphereGeometry(7, 10, 10);
        const bodyMat = new THREE.MeshStandardMaterial({
            color: 0x5b21b6,
            emissive: 0x2e1065,
            roughness: 0.7
        });
        const body = new THREE.Mesh(bodyGeom, bodyMat);
        group.add(body);

        // Pointed purple bat ears
        const earGeom = new THREE.ConeGeometry(2.2, 5.5, 5);
        const earL = new THREE.Mesh(earGeom, bodyMat);
        earL.position.set(-3.2, 6.8, 0.5);
        earL.rotation.z = 0.25;
        const earR = new THREE.Mesh(earGeom, bodyMat);
        earR.position.set(3.2, 6.8, 0.5);
        earR.rotation.z = -0.25;
        group.add(earL, earR);

        // Glowing orange-yellow eyes
        const eyeGeom = new THREE.SphereGeometry(1.5, 8, 8);
        const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffb300 });
        const eyeL = new THREE.Mesh(eyeGeom, eyeMat);
        eyeL.position.set(-2.5, 1.8, 6.1);
        const eyeR = new THREE.Mesh(eyeGeom, eyeMat);
        eyeR.position.set(2.5, 1.8, 6.1);
        group.add(eyeL, eyeR);

        // Stylized purple wings
        const wingShape = new THREE.Shape();
        wingShape.moveTo(0, 0);
        wingShape.lineTo(16, 12);
        wingShape.lineTo(12, 0);
        wingShape.lineTo(16, -6);
        wingShape.lineTo(0, 0);

        const wingGeom = new THREE.ShapeGeometry(wingShape);
        const wingMat = new THREE.MeshStandardMaterial({
            color: 0x7e22ce,
            emissive: 0x3b0764,
            roughness: 0.65,
            side: THREE.DoubleSide
        });

        const leftWing = new THREE.Mesh(wingGeom, wingMat);
        leftWing.position.set(4, 0, 0);
        const rightWing = new THREE.Mesh(wingGeom, wingMat);
        rightWing.position.set(-4, 0, 0);
        rightWing.scale.set(-1, 1, 1);

        group.add(leftWing);
        group.add(rightWing);
        outer.userData = { leftWing, rightWing };
        outer.scale.setScalar(1.3);
        outer.name = 'bat';
        return outer;
    }

    _createArrowMesh() {
        const group = new THREE.Group();
        
        // Glowing energy projectile
        const sphereGeom = new THREE.SphereGeometry(6, 12, 12);
        const sphereMat = new THREE.MeshBasicMaterial({ color: 0xffea00 });
        const sphere = new THREE.Mesh(sphereGeom, sphereMat);
        group.add(sphere);

        // Trail glow
        const glowGeom = new THREE.SphereGeometry(10, 8, 8);
        const glowMat = new THREE.MeshBasicMaterial({
            color: 0xffaa00,
            transparent: true,
            opacity: 0.5
        });
        const glow = new THREE.Mesh(glowGeom, glowMat);
        group.add(glow);

        group.name = 'arrow';
        return group;
    }

    /**
     * Align a mesh in parent-local space so its +Z axis points along the surface normal.
     * Uses pure quaternion math instead of world-space lookAt() so icons stay upright even
     * when worldGroup is rotated!
     */
    orientOutward(mesh, position, offsetDist = 14, customNormal = null) {
        const normal = customNormal
            ? customNormal.clone().normalize()
            : position.clone().normalize();
        const posWithOffset = position.clone().addScaledVector(normal, offsetDist);
        mesh.position.copy(posWithOffset);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    }

    /**
     * Start smooth movement animation for player along a path of room positions
     */
    animatePlayerMove(roomPositions, onComplete) {
        if (!roomPositions || roomPositions.length < 2) {
            if (onComplete) onComplete();
            return;
        }

        const durationPerSegment = 350; // ms per hop
        const totalDuration = (roomPositions.length - 1) * durationPerSegment;
        const startTime = performance.now();

        this.activeMoveAnimation = {
            roomPositions,
            startTime,
            totalDuration,
            durationPerSegment,
            onComplete
        };
    }

    /**
     * Start arrow flight trajectory animation
     */
    animateArrowShoot(roomPositions, onComplete) {
        if (!roomPositions || roomPositions.length < 2) {
            if (onComplete) onComplete();
            return;
        }

        const durationPerSegment = 480; // ms per room hop (paced so orbital camera can follow clearly)
        const totalDuration = (roomPositions.length - 1) * durationPerSegment;
        const startTime = performance.now();

        this.arrowMesh.visible = true;
        this.activeArrowAnimation = {
            roomPositions,
            startTime,
            totalDuration,
            durationPerSegment,
            onComplete
        };
    }

    /**
     * Per-frame animation tick
     */
    update(time) {
        const now = performance.now();

        // Idle animations: Wumpus menacing presence
        if (this.wumpusMesh.visible) {
            const scale = 1 + 0.04 * Math.sin(time * 2.5);
            this.wumpusMesh.scale.set(scale, scale * 1.02, scale);

            const { jawGroup, headGroup, eyeGlow, leftArm, rightArm } = this.wumpusMesh.userData;
            if (jawGroup) {
                // Jaw breathing & menacing snap
                jawGroup.rotation.x = 0.35 + 0.08 * Math.sin(time * 3);
            }
            if (headGroup) {
                // Subtle head predatory sway
                headGroup.rotation.y = 0.08 * Math.sin(time * 1.5);
                headGroup.rotation.x = 0.04 * Math.cos(time * 2);
            }
            if (leftArm && rightArm) {
                // Claws flex/tense
                leftArm.rotation.z = 0.06 * Math.sin(time * 2.5);
                rightArm.rotation.z = -0.06 * Math.sin(time * 2.5);
            }
            if (eyeGlow) {
                // Pulsing ominous eye light
                eyeGlow.intensity = 1.8 + 0.8 * Math.sin(time * 4);
            }
        }

        // Idle animations: Bat wing flaps
        this.batMeshes.forEach(bat => {
            if (bat.visible && bat.userData.leftWing) {
                const angle = 0.4 * Math.sin(time * 8);
                bat.userData.leftWing.rotation.y = angle;
                bat.userData.rightWing.rotation.y = -angle;
            }
        });

        // Idle animations: Black hole pits pulling in spiraling star/dust particles + pulsing event horizon
        const dt = this._lastUpdateTime ? Math.min(0.05, Math.max(0.001, time - this._lastUpdateTime)) : 0.016;
        this._lastUpdateTime = time;

        this.pitMeshes.forEach((pit, idx) => {
            if (!pit.visible) return;
            const { horizonRing, midSwirlRing, horizonGlow, particles, particleMeta } = pit.userData || {};
            if (horizonRing) {
                const pScale = 1 + 0.05 * Math.sin(time * 4.5 + idx);
                horizonRing.scale.set(pScale, pScale, 1);
            }
            if (midSwirlRing) {
                const mScale = 1 + 0.08 * Math.cos(time * 5.2 + idx);
                midSwirlRing.scale.set(mScale, mScale, 1);
            }
            if (horizonGlow) {
                horizonGlow.material.opacity = 0.28 + 0.1 * Math.sin(time * 3.8 + idx);
            }
            if (particles && particleMeta) {
                const posAttr = particles.geometry.attributes.position;
                for (let i = 0; i < particleMeta.length; i++) {
                    const p = particleMeta[i];
                    // Spiral inward AND downward into the twister funnel (-Z)
                    const pull = 1 + Math.max(0, 20 - p.radius) * 0.1;
                    p.radius -= p.speed * pull * dt;
                    p.angle += p.swirl * pull * dt;
                    p.z = (p.radius - 13) * 1.15;
                    if (p.radius <= 1.8) {
                        p.radius = 15 + Math.random() * 6;
                        p.angle = Math.random() * Math.PI * 2;
                        p.z = (p.radius - 13) * 1.15;
                    }
                    posAttr.setXYZ(i, Math.cos(p.angle) * p.radius, Math.sin(p.angle) * p.radius, p.z);
                }
                posAttr.needsUpdate = true;
            }
        });

        // Player idle gentle bob
        if (!this.activeMoveAnimation && this.playerMesh.visible) {
            const { figure } = this.playerMesh.userData || {};
            if (figure) {
                figure.position.z = Math.sin(time * 3.2) * 1.6;
            }
        }

        // Player move animation along path
        if (this.activeMoveAnimation) {
            const anim = this.activeMoveAnimation;
            const elapsed = now - anim.startTime;
            const t = Math.min(1, elapsed / anim.totalDuration);

            const segmentCount = anim.roomPositions.length - 1;
            const currentSegmentFloat = t * segmentCount;
            const segIndex = Math.min(segmentCount - 1, Math.floor(currentSegmentFloat));
            const segFraction = currentSegmentFloat - segIndex;

            const p0 = anim.roomPositions[segIndex];
            const p1 = anim.roomPositions[segIndex + 1];

            // Spherical slerp or curved lerp outward from center
            const currentPos = new THREE.Vector3().lerpVectors(p0, p1, segFraction);
            // Push slightly outward on arc
            const midArcBump = Math.sin(segFraction * Math.PI) * 15;
            const normal = currentPos.clone().normalize();
            currentPos.add(normal.multiplyScalar(midArcBump));

            this.orientOutward(this.playerMesh, currentPos, 14);

            if (t >= 1) {
                const finalPos = anim.roomPositions[anim.roomPositions.length - 1];
                this.orientOutward(this.playerMesh, finalPos, 14);
                const cb = anim.onComplete;
                this.activeMoveAnimation = null;
                if (cb) cb();
            }
        }

        // Arrow flight animation
        if (this.activeArrowAnimation) {
            const anim = this.activeArrowAnimation;
            const elapsed = now - anim.startTime;
            const t = Math.min(1, elapsed / anim.totalDuration);

            const segmentCount = anim.roomPositions.length - 1;
            const currentSegmentFloat = t * segmentCount;
            const segIndex = Math.min(segmentCount - 1, Math.floor(currentSegmentFloat));
            const segFraction = currentSegmentFloat - segIndex;

            const p0 = anim.roomPositions[segIndex];
            const p1 = anim.roomPositions[segIndex + 1];

            const currentPos = new THREE.Vector3().lerpVectors(p0, p1, segFraction);
            const normal = currentPos.clone().normalize();
            currentPos.add(normal.multiplyScalar(10));
            this.arrowMesh.position.copy(currentPos);

            if (t >= 1) {
                this.arrowMesh.visible = false;
                const cb = anim.onComplete;
                this.activeArrowAnimation = null;
                if (cb) cb();
            }
        }

        // Dramatic 3D board event animations (pit fall, bat pickup, wumpus jump-smash, wumpus killed)
        if (this.activeEventAnimation) {
            const ev = this.activeEventAnimation;
            const t = Math.min(1, (now - ev.startTime) / ev.duration);
            const fig = this.playerMesh && this.playerMesh.userData ? this.playerMesh.userData.figure : null;
            const wInner = this.wumpusMesh ? this.wumpusMesh.children[0] : null;

            if (ev.type === 'pit_fall' && fig) {
                // Slow 4x spiral down into the pit black hole and shrink away
                fig.rotation.z = t * Math.PI * 10;
                fig.position.z = -t * 28;
                fig.scale.setScalar(Math.max(0.015, 1 - t * 0.96));
            } else if (ev.type === 'bat_snatch' && fig) {
                // Exact bat from batRoom carries player in a high arc to dropRoom, sets them down, and flies back home!
                const bat = ev.bat;
                const batPos = ev.batPos;
                const dropPos = ev.dropPos;
                if (t < 0.6) {
                    // Phase 1: Bat lifts player from batPos -> dropPos along a high curved arc
                    const ct = t / 0.6;
                    const ease = ct < 0.5 ? 2 * ct * ct : 1 - Math.pow(-2 * ct + 2, 2) / 2;
                    const arcPos = new THREE.Vector3().lerpVectors(batPos, dropPos, ease);
                    const arcNorm = arcPos.clone().normalize();
                    const lift = Math.sin(ct * Math.PI) * 58;
                    const playerCarryPos = arcPos.clone().addScaledVector(arcNorm, lift);
                    this.orientOutward(this.playerMesh, playerCarryPos, 14);
                    fig.position.z = 0;
                    fig.rotation.z = Math.sin(ct * Math.PI * 5) * 0.3;
                    if (bat) {
                        const batCarryPos = arcPos.clone().addScaledVector(arcNorm, lift + 18);
                        this.orientOutward(bat, batCarryPos, 14);
                    }
                } else {
                    // Phase 2: Player stands cleanly at dropPos; bat flies back in an arc to its original batPos perch!
                    if (!ev.dropped) {
                        ev.dropped = true;
                        this.orientOutward(this.playerMesh, dropPos, 14);
                        fig.position.z = 0;
                        fig.rotation.z = 0;
                        if (ev.onComplete) ev.onComplete();
                    }
                    const rt = (t - 0.6) / 0.4;
                    const easeR = rt < 0.5 ? 2 * rt * rt : 1 - Math.pow(-2 * rt + 2, 2) / 2;
                    if (bat) {
                        const retPos = new THREE.Vector3().lerpVectors(dropPos, batPos, easeR);
                        const retNorm = retPos.clone().normalize();
                        const retLift = Math.sin(rt * Math.PI) * 44;
                        this.orientOutward(bat, retPos.clone().addScaledVector(retNorm, retLift), 14);
                    }
                }
                if (t >= 1) {
                    fig.position.z = 0;
                    fig.rotation.z = 0;
                    if (bat) {
                        bat.position.copy(ev.batOrigPos);
                        bat.quaternion.copy(ev.batOrigQuat);
                        bat.visible = ev.batWasVisible;
                    }
                    this.activeEventAnimation = null;
                }
            } else if (ev.type === 'wumpus_eat') {
                // Wumpus leaps high into the air and slams down, smashing the player pancake-flat!
                if (wInner) {
                    if (t < 0.45) {
                        // Wind up & leap high above player
                        const lt = t / 0.45;
                        wInner.position.z = Math.sin(lt * Math.PI * 0.5) * 34;
                        wInner.scale.setScalar(1 + lt * 0.25);
                    } else if (t < 0.65) {
                        // Slam straight down onto the player!
                        const st = (t - 0.45) / 0.2;
                        wInner.position.z = 34 * (1 - st);
                        wInner.scale.set(1.25 + st * 0.2, 1.25 - st * 0.2, 1.25 + st * 0.2);
                    } else {
                        // Triumphant bounce settle
                        const bt = (t - 0.65) / 0.35;
                        wInner.position.z = Math.sin(bt * Math.PI) * 8;
                        wInner.scale.setScalar(1.1);
                    }
                }
                if (fig && t >= 0.58) {
                    // Pancake-smash player completely flat along the node surface!
                    const pt = Math.min(1, (t - 0.58) / 0.14);
                    fig.scale.set(1 + pt * 0.9, Math.max(0.08, 1 - pt * 0.92), 1 + pt * 0.9);
                    fig.position.z = -pt * 5;
                }
            } else if (ev.type === 'wumpus_killed' && wInner) {
                if (t < 0.5) {
                    const dt = t / 0.5;
                    wInner.rotation.y = dt * Math.PI * 4;
                    wInner.scale.setScalar(Math.max(0.3, 1 - dt * 0.6));
                    wInner.position.z = -dt * 10;
                } else {
                    wInner.visible = false;
                    if (ev.fireworks) {
                        const fw = ev.fireworks;
                        fw.points.visible = true;
                        fw.points.position.copy(this.wumpusMesh.position);
                        const bt = (t - 0.5) / 0.5;
                        const posAttr = fw.points.geometry.attributes.position;
                        for (let i = 0; i < fw.velocities.length; i++) {
                            const v = fw.velocities[i];
                            posAttr.setXYZ(i, v.x * bt, v.y * bt, v.z * bt);
                        }
                        posAttr.needsUpdate = true;
                        fw.mat.opacity = Math.max(0, 1 - Math.pow(bt, 1.7));
                        fw.mat.size = 6.2 - bt * 2.5;
                    }
                }
            } else if (ev.type === 'shot_self' && fig) {
                // Phase 1 (0..0.25): Arrow zips into player's knee
                // Phase 2 (0.25..0.6): Player crouches down holding the knee
                // Phase 3 (0.6..1.0): Player falls over flat onto the node!
                if (t < 0.25) {
                    const ft = t / 0.25;
                    if (ev.kneeArrow) {
                        ev.kneeArrow.position.set(2.5, 4.5, 22 - ft * 16.5);
                    }
                } else if (t < 0.6) {
                    if (ev.kneeArrow) ev.kneeArrow.position.set(2.5, 4.5, 5.5);
                    const ct = (t - 0.25) / 0.35;
                    const easeC = ct < 0.5 ? 2 * ct * ct : 1 - Math.pow(-2 * ct + 2, 2) / 2;
                    fig.scale.set(1 + easeC * 0.14, 1 - easeC * 0.38, 1 + easeC * 0.14);
                    fig.position.z = -easeC * 4.5;
                    fig.rotation.z = Math.sin(ct * Math.PI * 5) * 0.16;
                } else {
                    if (ev.kneeArrow) ev.kneeArrow.position.set(2.5, 4.5, 5.5);
                    const fallT = (t - 0.6) / 0.4;
                    const easeF = fallT * fallT;
                    fig.scale.set(1.14, 0.68, 1.14);
                    fig.rotation.z = easeF * (Math.PI * 0.5);
                    fig.position.z = -4.5 - easeF * 3.0;
                }
            }
        }
    }
}
