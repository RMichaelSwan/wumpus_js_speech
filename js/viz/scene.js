import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CaveGraph } from './dodecahedron.js';
import { MarkerManager } from './markers.js';
import { DifficultyManager } from './difficulty.js';

export class WumpusViz {
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.onNodeSelected = options.onNodeSelected || (() => {});
        this.mapData = options.mapData;

        // Scene, Camera, Renderer
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x0e141b);

        this.camera = new THREE.PerspectiveCamera(60, 1, 1, 2000);
        this.camera.position.set(0, 60, 460);

        this.isSupported = true;
        try {
            this.renderer = new THREE.WebGLRenderer({
                canvas: this.canvas,
                antialias: true,
                powerPreference: 'high-performance'
            });
            this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

            // OrbitControls (with full mobile touch support)
            this.controls = new OrbitControls(this.camera, this.renderer.domElement);
            this.controls.enableDamping = true;
            this.controls.dampingFactor = 0.05;
            this.controls.minDistance = 150;
            this.controls.maxDistance = 650;
            this.controls.rotateSpeed = 0.8;
        } catch (err) {
            console.warn('WebGL initialization failed:', err);
            this.isSupported = false;
            this.renderer = null;
            this.controls = null;
            this._showWebGLFallback();
        }

        // Lighting
        this.ambientLight = null;
        this._setupLighting();

        // Subsystems
        this.caveGraph = new CaveGraph(this.scene, this.mapData, 'christmas');
        this.caveGraph.setTheme('christmas', this.scene, this.ambientLight);
        this.markers = new MarkerManager(this.scene);
        this.difficulty = new DifficultyManager();

        // Subtle festive snowfall particles (visible on Christmas theme)
        this.snowParticles = this._createSnowParticles();
        this.scene.add(this.snowParticles);

        // Auto-Zoom on move (default ON)
        this.autoZoom = true;
        this.cameraAnimation = null;

        // Raycasting & Tap interaction
        this.raycaster = new THREE.Raycaster();
        this.pointer = new THREE.Vector2();
        this._dragStartPos = new THREE.Vector2();
        this._isDragging = false;
        this._hoveredNodeId = null;

        if (this.isSupported && this.renderer) {
            this._setupInteraction();
            this._setupResizeObserver();
            // Animation loop
            this._lastTime = 0;
            this._animate = this._animate.bind(this);
            requestAnimationFrame(this._animate);
        }
    }

    _setupLighting() {
        this.ambientLight = new THREE.AmbientLight(0xddffdd, 0.8);
        this.scene.add(this.ambientLight);

        const dirLight1 = new THREE.DirectionalLight(0xffffff, 1.2);
        dirLight1.position.set(200, 300, 250);
        this.scene.add(dirLight1);

        const dirLight2 = new THREE.DirectionalLight(0x4466aa, 0.8);
        dirLight2.position.set(-200, -200, -200);
        this.scene.add(dirLight2);

        // Subtle camera light for unlit angles
        const camLight = new THREE.PointLight(0xfff4dd, 0.55, 650);
        this.camera.add(camLight);
        this.scene.add(this.camera);
    }

    _createSnowParticles() {
        const count = 220;
        const positions = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            positions[i * 3] = (Math.random() - 0.5) * 900;
            positions[i * 3 + 1] = (Math.random() - 0.5) * 700;
            positions[i * 3 + 2] = (Math.random() - 0.5) * 900;
        }
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const mat = new THREE.PointsMaterial({
            color: 0xffffff,
            size: 3.5,
            transparent: true,
            opacity: 0.65,
            depthWrite: false
        });
        return new THREE.Points(geom, mat);
    }

    _setupInteraction() {
        const dom = this.renderer.domElement;

        const getPointerPos = (e) => {
            const rect = dom.getBoundingClientRect();
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            const clientY = e.touches ? e.touches[0].clientY : e.clientY;
            return {
                x: ((clientX - rect.left) / rect.width) * 2 - 1,
                y: -((clientY - rect.top) / rect.height) * 2 + 1,
                rawX: clientX,
                rawY: clientY
            };
        };

        const onPointerDown = (e) => {
            this.cameraAnimation = null; // Yield to user manual orbit
            const p = getPointerPos(e);
            this._dragStartPos.set(p.rawX, p.rawY);
            this._isDragging = false;
        };

        const onPointerMove = (e) => {
            const p = getPointerPos(e);
            const dist = Math.hypot(p.rawX - this._dragStartPos.x, p.rawY - this._dragStartPos.y);
            if (dist > 8) {
                this._isDragging = true;
            }

            // Raycast for hover highlights (mouse only)
            if (!e.touches) {
                this.pointer.x = p.x;
                this.pointer.y = p.y;
                this.raycaster.setFromCamera(this.pointer, this.camera);
                const clickables = this.caveGraph.getClickableMeshes();
                const intersects = this.raycaster.intersectObjects(clickables, false);

                if (intersects.length > 0) {
                    const hitRoomId = intersects[0].object.userData.roomId;
                    if (this._hoveredNodeId !== hitRoomId) {
                        if (this._hoveredNodeId) this.caveGraph.highlightNode(this._hoveredNodeId, false);
                        this._hoveredNodeId = hitRoomId;
                        this.caveGraph.highlightNode(hitRoomId, true, 0x00f0ff);
                        dom.style.cursor = 'pointer';
                    }
                } else if (this._hoveredNodeId) {
                    this.caveGraph.highlightNode(this._hoveredNodeId, false);
                    this._hoveredNodeId = null;
                    dom.style.cursor = 'default';
                }
            }
        };

        const onPointerUp = (e) => {
            if (!this._isDragging) {
                const clientX = e.changedTouches ? e.changedTouches[0].clientX : e.clientX;
                const clientY = e.changedTouches ? e.changedTouches[0].clientY : e.clientY;
                const rect = dom.getBoundingClientRect();
                this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
                this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;

                this.raycaster.setFromCamera(this.pointer, this.camera);
                const clickables = this.caveGraph.getClickableMeshes();
                const intersects = this.raycaster.intersectObjects(clickables, false);

                if (intersects.length > 0) {
                    const hitRoomId = intersects[0].object.userData.roomId;
                    this.onNodeSelected(hitRoomId);
                }
            }
            this._isDragging = false;
        };

        dom.addEventListener('pointerdown', onPointerDown, { passive: true });
        dom.addEventListener('pointermove', onPointerMove, { passive: true });
        dom.addEventListener('pointerup', onPointerUp, { passive: true });
    }

    _getAspectZoomScale() {
        let aspect = this.camera ? (this.camera.aspect || 1) : 1;
        if (this.canvas && this.canvas.clientWidth > 0 && this.canvas.clientHeight > 0) {
            aspect = this.canvas.clientWidth / this.canvas.clientHeight;
        }
        // Pull camera back in portrait mode so horizontal field of view fits the full cave
        if (aspect < 1) {
            return Math.min(2.05, 1 / Math.max(aspect, 0.48));
        }
        return 1;
    }

    _getTargetRadius() {
        return 385 * this._getAspectZoomScale();
    }

    _setupResizeObserver() {
        const resize = () => {
            const width = this.canvas.clientWidth;
            const height = this.canvas.clientHeight;
            if (width === 0 || height === 0) return;

            const prevAspect = this.camera.aspect || 1;
            const newAspect = width / height;

            this.renderer.setSize(width, height, false);
            this.camera.aspect = newAspect;
            this.camera.updateProjectionMatrix();

            // Adjust maxDistance so portrait users can zoom out comfortably
            if (this.controls) {
                const scale = this._getAspectZoomScale();
                this.controls.maxDistance = Math.max(650, 650 * scale);
            }

            // Re-frame camera when crossing between landscape and portrait (or on first layout)
            const crossedOrientation = (prevAspect < 1) !== (newAspect < 1);
            if (!this._didInitialFrame || crossedOrientation) {
                this._didInitialFrame = true;
                const dist = this._getTargetRadius();
                const dir = this.camera.position.lengthSq() > 0.01
                    ? this.camera.position.clone().normalize()
                    : new THREE.Vector3(0, 0.13, 0.99).normalize();
                this.camera.position.copy(dir.multiplyScalar(dist));
                if (this.controls) this.controls.update();
            }
        };

        const observer = new ResizeObserver(resize);
        observer.observe(this.canvas);
        setTimeout(resize, 50);
    }

    _showWebGLFallback() {
        if (!this.canvas) return;
        const parent = this.canvas.parentElement;
        if (!parent) return;

        const notice = document.createElement('div');
        notice.style.position = 'absolute';
        notice.style.top = '50%';
        notice.style.left = '50%';
        notice.style.transform = 'translate(-50%, -50%)';
        notice.style.padding = '20px';
        notice.style.background = 'rgba(15, 25, 35, 0.9)';
        notice.style.border = '1px solid #00f0ff';
        notice.style.borderRadius = '8px';
        notice.style.color = '#c9d8e8';
        notice.style.textAlign = 'center';
        notice.style.maxWidth = '80%';
        notice.innerHTML = `
            <h3 style="color:#00f0ff; margin-bottom:8px;">3D WebGL Disabled</h3>
            <p style="font-size:13px; line-height:1.5;">Hardware acceleration / WebGL is disabled in this environment. You can still play the game using the full text terminal on the left!</p>
        `;
        parent.appendChild(notice);
    }

    /**
     * Update entire visualization to match current game status
     */
    updateState(gameStatus) {
        if (!this.isSupported) return;
        this.difficulty.apply(gameStatus, this.caveGraph, this.markers);
    }

    setDifficultyMode(mode) {
        this.difficulty.setMode(mode);
    }

    setAutoZoom(enabled) {
        this.autoZoom = Boolean(enabled);
        if (!this.autoZoom) {
            this.cameraAnimation = null;
        }
    }

    setTheme(themeKey) {
        if (!this.caveGraph) return;
        this.caveGraph.setTheme(themeKey, this.scene, this.ambientLight);
        if (this.snowParticles) {
            this.snowParticles.visible = (themeKey === 'christmas');
        }
    }

    /**
     * Smoothly zoom and orient the camera to face the player's current room
     */
    focusOnRoom(roomId, smooth = true) {
        if (!this.autoZoom || !this.isSupported || !this.caveGraph.nodeMeshes.has(roomId)) return;

        const node = this.caveGraph.nodeMeshes.get(roomId);
        const targetDir = node.position.clone().normalize();
        const targetRadius = this._getTargetRadius(); // gentle zoom, scaled for portrait screens

        // Keep resting angle slightly off exact +/-Y poles to prevent OrbitControls gimbal flip
        const maxAbsY = 0.935;
        if (Math.abs(targetDir.y) > maxAbsY) {
            const horizLen = Math.hypot(targetDir.x, targetDir.z);
            const targetHoriz = Math.sqrt(1 - maxAbsY * maxAbsY);
            if (horizLen < 1e-4) {
                targetDir.x = targetHoriz;
                targetDir.z = 0;
            } else {
                const s = targetHoriz / horizLen;
                targetDir.x *= s;
                targetDir.z *= s;
            }
            targetDir.y = Math.sign(targetDir.y) * maxAbsY;
        }

        const targetPos = targetDir.clone().multiplyScalar(targetRadius);

        if (!smooth) {
            this.camera.position.copy(targetPos);
            this.camera.lookAt(0, 0, 0);
            if (this.controls) {
                this.controls.target.set(0, 0, 0);
                this.controls.update();
            }
            return;
        }

        const startPos = this.camera.position.clone();
        const startDir = startPos.clone().normalize();
        const startDist = startPos.length();

        // For near-polar rooms (like 2/10 at the bottom or 15/16 at the top of the dodecahedron),
        // whipping the camera 180° over the pole is disorienting because world-up flips yaw.
        // Instead, blend the target direction to a gentle polar viewing angle that keeps the
        // player's current side/azimuth mostly intact while clearly framing the new room.
        if (Math.abs(targetDir.y) > 0.85 && Math.sign(startDir.y) === Math.sign(targetDir.y)) {
            const startAzimuth = Math.atan2(startDir.x, startDir.z);
            const targetHoriz = new THREE.Vector2(targetDir.x, targetDir.z);
            if (targetHoriz.length() > 1e-4) {
                const startH = new THREE.Vector2(startDir.x, startDir.z).normalize();
                const dotH = startH.dot(targetHoriz.clone().normalize());
                // If the move crosses right over the pole (opposite azimuth), keep the camera
                // on the current side looking steeply across the pole so both rooms stay visible
                // without a 180° spin.
                if (dotH < -0.25) {
                    const keepY = Math.sign(targetDir.y) * 0.82;
                    const keepHoriz = Math.sqrt(1 - keepY * keepY);
                    targetDir.set(
                        Math.sin(startAzimuth) * keepHoriz,
                        keepY,
                        Math.cos(startAzimuth) * keepHoriz
                    ).normalize();
                }
            }
        }

        // Compute quaternion rotation from startDir -> targetDir
        const qDelta = new THREE.Quaternion();
        const dot = startDir.dot(targetDir);
        if (dot < -0.9999) {
            // Antipodal case: pick an arbitrary horizontal axis orthogonal to startDir
            const axis = new THREE.Vector3().crossVectors(startDir, new THREE.Vector3(0, 1, 0));
            if (axis.lengthSq() < 1e-4) axis.set(1, 0, 0);
            axis.normalize();
            qDelta.setFromAxisAngle(axis, Math.PI);
        } else {
            qDelta.setFromUnitVectors(startDir, targetDir);
        }

        // Check if great-circle midpoint passes dangerously close to +/-Y pole
        const midQ = new THREE.Quaternion().slerpQuaternions(new THREE.Quaternion(), qDelta, 0.5);
        const midDir = startDir.clone().applyQuaternion(midQ);
        const avoidPoleSide = Math.hypot(midDir.x, midDir.z) < 0.24;
        const sideAxis = new THREE.Vector3(midDir.z >= 0 ? 1 : -1, 0, 0);

        this.cameraAnimation = {
            startDir,
            startDist,
            targetDist: targetRadius,
            qDelta,
            qIdentity: new THREE.Quaternion(),
            avoidPoleSide,
            sideAxis,
            startTime: performance.now(),
            duration: 650 // ms
        };
    }

    /**
     * Animate moving player along path
     */
    animatePlayerMove(path, onComplete) {
        if (!this.isSupported) {
            if (onComplete) onComplete();
            return;
        }
        const positions = path.map(id => this.caveGraph.nodeMeshes.get(id).position);
        this.markers.animatePlayerMove(positions, onComplete);
    }

    /**
     * Animate arrow shot
     */
    animateArrowShoot(flightPath, onComplete) {
        if (!this.isSupported) {
            if (onComplete) onComplete();
            return;
        }
        const positions = flightPath.map(id => this.caveGraph.nodeMeshes.get(id).position);
        this.markers.animateArrowShoot(positions, onComplete);
    }

    _animate(time) {
        if (!this.isSupported || !this.renderer) return;
        requestAnimationFrame(this._animate);

        const delta = (time - this._lastTime) * 0.001;
        this._lastTime = time;

        // Smooth quaternion camera animation on move (singularity-free around poles)
        if (this.cameraAnimation) {
            const anim = this.cameraAnimation;
            const now = performance.now();
            const elapsed = now - anim.startTime;
            const t = Math.min(1, elapsed / anim.duration);
            const ease = 0.5 - 0.5 * Math.cos(Math.PI * t); // smooth in-out

            const qStep = new THREE.Quaternion().slerpQuaternions(anim.qIdentity, anim.qDelta, ease);
            const currDir = anim.startDir.clone().applyQuaternion(qStep);

            // If crossing right through +/-Y pole (like Room 2 <-> Room 10), arc smoothly around the pole
            if (anim.avoidPoleSide) {
                const arcBump = Math.sin(Math.PI * ease) * 0.38;
                currDir.addScaledVector(anim.sideAxis, arcBump).normalize();
            }

            const currDist = THREE.MathUtils.lerp(anim.startDist, anim.targetDist, ease);
            this.camera.position.copy(currDir.multiplyScalar(currDist));
            this.camera.up.set(0, 1, 0);
            this.camera.lookAt(0, 0, 0);

            if (this.controls) {
                this.controls.target.set(0, 0, 0);
                this.controls.update();
            }

            if (t >= 1) {
                this.cameraAnimation = null;
            }
        } else {
            if (this.controls) this.controls.update();
        }
        if (this.snowParticles && this.snowParticles.visible) {
            const pos = this.snowParticles.geometry.attributes.position;
            for (let i = 0; i < pos.count; i++) {
                let y = pos.getY(i) - 18 * Math.min(delta, 0.1);
                if (y < -350) y = 350;
                pos.setY(i, y);
            }
            pos.needsUpdate = true;
            this.snowParticles.rotation.y += 0.03 * Math.min(delta, 0.1);
        }

        this.markers.update(time * 0.001);

        this.renderer.render(this.scene, this.camera);
    }
}
