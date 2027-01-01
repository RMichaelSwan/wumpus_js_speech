import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CaveGraph } from './dodecahedron.js';
import { MarkerManager } from './markers.js';
import { DifficultyManager } from './difficulty.js';
import { FirstPersonCave } from './first_person.js';
import { FlatlandView } from './flatland.js';

export class WumpusViz {
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.onNodeSelected = options.onNodeSelected || (() => {});
        this.mapData = options.mapData;

        // Scene, Camera, Renderer
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x0e141b);

        this.camera = new THREE.PerspectiveCamera(60, 1, 1, 2000);
        this.camera.position.set(0, 75, 495);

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
            // Disable OrbitControls middle-button action so our custom view-axis yaw/roll handler runs
            this.controls.mouseButtons.MIDDLE = null;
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

        // Subsystems mounted inside worldGroup so room focusing rotates the world
        // via pure shortest-arc quaternions (zero polar singularities / zero 180° flips)
        this.worldGroup = new THREE.Group();
        this.scene.add(this.worldGroup);

        this.caveGraph = new CaveGraph(this.worldGroup, this.mapData, 'desert');
        this.caveGraph.setTheme('desert', this.scene, this.ambientLight);
        this.caveGraph.setNodeScale(1.5);
        this.markers = new MarkerManager(this.worldGroup);
        this.difficulty = new DifficultyManager();

        // Secret First-Person Cave mode (activated by selecting the "cave" theme)
        this.firstPerson = new FirstPersonCave(this.scene, this.camera);
        this.isFirstPerson = false;

        // 2D Top-Down Flatland mode (activated by selecting the "flatland" theme)
        this.flatland = new FlatlandView(this.scene);
        this.flatland.buildMap(this.mapData);
        this.isFlatland = false;
        this._flatPanAnim = null;
        this._flatCamX = 0;
        this._flatCamY = 0;
        this._flatCamZ = 185;
        this._flatPointerDown = false;
        this._flatDragStartCamX = 0;
        this._flatDragStartCamY = 0;
        this._flatPinchStartDist = null;
        this._flatPinchStartZ = 185;

        this._savedOrbitCamPos = this.camera.position.clone();

        // Subtle festive snowfall particles (visible on Christmas theme only)
        this.snowParticles = this._createSnowParticles();
        this.snowParticles.visible = false;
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
        this._tutorialHighlightRoomId = null;
        this._disposed = false;
        this._rafId = null;
        this._cleanupFns = [];

        if (this.isSupported && this.renderer) {
            this._setupInteraction();
            this._setupResizeObserver();
            // Animation loop
            this._lastTime = 0;
            this._animate = this._animate.bind(this);
            this._rafId = requestAnimationFrame(this._animate);
        }
    }

    /**
     * Cleanly tear down RAF loop, DOM/window listeners, ResizeObserver, and controls
     * before recreating WumpusViz on map switch (prevents ghost rendering & stale hover/hints!).
     */
    dispose() {
        this._disposed = true;
        if (this._rafId !== null) {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
        this._onOffscreenUpdate = null;
        for (const fn of this._cleanupFns) {
            try { fn(); } catch (_) {}
        }
        this._cleanupFns = [];
        if (this.controls) {
            this.controls.dispose();
            this.controls = null;
        }
        if (this.renderer) {
            this.renderer.dispose();
            this.renderer = null;
        }
    }

    _setupLighting() {
        this.ambientLight = new THREE.AmbientLight(0xddffdd, 0.8);
        this.scene.add(this.ambientLight);

        this.dirLight1 = new THREE.DirectionalLight(0xffffff, 1.2);
        this.dirLight1.position.set(200, 300, 250);
        this.scene.add(this.dirLight1);

        this.dirLight2 = new THREE.DirectionalLight(0x4466aa, 0.8);
        this.dirLight2.position.set(-200, -200, -200);
        this.scene.add(this.dirLight2);

        // Subtle camera light for unlit angles
        this.camLight = new THREE.PointLight(0xfff4dd, 0.55, 650);
        this.camera.add(this.camLight);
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

            if (this.isFlatland) {
                this._flatPanAnim = null;
                this._flatPointerDown = true;
                this._flatDragStartCamX = this._flatCamX;
                this._flatDragStartCamY = this._flatCamY;
                return;
            }

            if (!this.isFirstPerson && e.button === 0 && this.controls) {
                // Ensure left-click in 3D Orbital mode always orbits around cave center (0, 0, 0)
                this.controls.target.set(0, 0, 0);
            }
        };

        const pickVisibleNode = (pointer) => {
            this.raycaster.setFromCamera(pointer, this.camera);
            const clickables = this.caveGraph.getClickableMeshes();
            const nodeHits = this.raycaster.intersectObjects(clickables, false);
            if (nodeHits.length === 0) return null;

            const body = this.caveGraph.bodyMesh;
            const isOpenTheme = !body || !body.visible; // e.g. deep_space allows picking any node

            for (const hit of nodeHits) {
                const roomId = hit.object.userData.roomId;
                const node = this.caveGraph.nodeMeshes.get(roomId);
                if (!node || !node.group.visible) continue;

                if (!isOpenTheme) {
                    // Reject any node occluded by the 3D cave body (even slightly behind the silhouette)
                    const bodyHits = this.raycaster.intersectObject(body, false);
                    if (bodyHits.length > 0 && bodyHits[0].distance < hit.distance - 1.5) {
                        continue;
                    }
                    // Also reject nodes facing clearly away on the far hemisphere
                    const worldNormal = node.normal.clone().applyQuaternion(this.worldGroup.quaternion).normalize();
                    const worldNodePos = new THREE.Vector3();
                    node.group.getWorldPosition(worldNodePos);
                    const toCam = this.camera.position.clone().sub(worldNodePos).normalize();
                    if (worldNormal.dot(toCam) < 0.05) {
                        continue;
                    }
                }
                return roomId;
            }
            return null;
        };

        const pickFirstPersonArrow = (pointer) => {
            this.raycaster.setFromCamera(pointer, this.camera);
            const hits = this.raycaster.intersectObjects(this.firstPerson.getClickableObjects(), false);
            for (const hit of hits) {
                if (this.firstPerson.isHitBoxInFront(hit.object)) {
                    return hit.object;
                }
            }
            return null;
        };

        const pickFlatlandNode = (pointer) => {
            this.raycaster.setFromCamera(pointer, this.camera);
            const hits = this.raycaster.intersectObjects(this.flatland.getClickableObjects(), false);
            for (const hit of hits) {
                const roomId = hit.object.userData.roomId;
                if (hit.object.userData.isSignpost) return roomId;
                const node = this.flatland.nodeMap.get(roomId);
                if (node && node.group.visible) return roomId;
            }
            return null;
        };

        const applyFlatlandRelativePan = (rawX, rawY) => {
            const rect = dom.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;
            const dx = rawX - this._dragStartPos.x;
            const dy = rawY - this._dragStartPos.y;
            const worldH = 2 * this._flatCamZ * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
            const worldW = worldH * (rect.width / rect.height);
            this._flatCamX = THREE.MathUtils.clamp(this._flatDragStartCamX - (dx / rect.width) * worldW, -320, 320);
            this._flatCamY = THREE.MathUtils.clamp(this._flatDragStartCamY + (dy / rect.height) * worldH, -260, 260);
        };

        const onPointerMove = (e) => {
            const p = getPointerPos(e);
            const dist = Math.hypot(p.rawX - this._dragStartPos.x, p.rawY - this._dragStartPos.y);
            if (dist > 6) {
                this._isDragging = true;
            }

            if (this.isFlatland) {
                const activePress = this._flatPointerDown && (e.buttons !== 0 || e.pointerType === 'touch');
                if (activePress && this._isDragging && this._flatPinchStartDist === null) {
                    applyFlatlandRelativePan(p.rawX, p.rawY);
                    this.flatland.setHoveredRoom(null);
                    dom.style.cursor = 'grabbing';
                    return;
                }
                if (!activePress) {
                    this._flatPointerDown = false;
                }
                if (!e.touches && e.pointerType !== 'touch') {
                    this.pointer.x = p.x;
                    this.pointer.y = p.y;
                    const hitRoomId = pickFlatlandNode(this.pointer);
                    this.flatland.setHoveredRoom(hitRoomId);
                    dom.style.cursor = hitRoomId !== null ? 'pointer' : 'default';
                }
                return;
            }

            if (this.isFirstPerson) {
                if (e.buttons === 1 && this._isDragging && this._lastFpX !== undefined) {
                    const dx = p.rawX - this._lastFpX;
                    this.firstPerson.rotateYaw(-dx * 0.006);
                    // Never highlight arrows while actively rotating the camera
                    this.firstPerson.setHoveredHitBox(null);
                    dom.style.cursor = 'grabbing';
                } else if (!e.touches) {
                    this.pointer.x = p.x;
                    this.pointer.y = p.y;
                    const arrowHit = pickFirstPersonArrow(this.pointer);
                    this.firstPerson.setHoveredHitBox(arrowHit);
                    dom.style.cursor = arrowHit && !arrowHit.userData.isViewOnly ? 'pointer' : 'default';
                }
                this._lastFpX = p.rawX;
                return;
            }

            // Raycast for hover highlights (mouse only)
            if (!e.touches) {
                this.pointer.x = p.x;
                this.pointer.y = p.y;
                const hitRoomId = pickVisibleNode(this.pointer);

                if (hitRoomId !== null) {
                    if (this._hoveredNodeId !== hitRoomId) {
                        if (this._hoveredNodeId && this._hoveredNodeId !== this._tutorialHighlightRoomId) {
                            this.caveGraph.highlightNode(this._hoveredNodeId, false);
                        }
                        this._hoveredNodeId = hitRoomId;
                        this.caveGraph.highlightNode(
                            hitRoomId,
                            true,
                            hitRoomId === this._tutorialHighlightRoomId ? 0x00ffaa : 0x00f0ff
                        );
                        dom.style.cursor = 'pointer';
                    }
                } else if (this._hoveredNodeId) {
                    if (this._hoveredNodeId !== this._tutorialHighlightRoomId) {
                        this.caveGraph.highlightNode(this._hoveredNodeId, false);
                    }
                    this._hoveredNodeId = null;
                    dom.style.cursor = 'default';
                }
            }
        };

        const onPointerUp = (e) => {
            this._lastFpX = undefined;
            this._flatPointerDown = false;
            if (this.isFlatland && !e.touches) {
                dom.style.cursor = 'default';
            }
            if (!this._isDragging) {
                const clientX = e.changedTouches ? e.changedTouches[0].clientX : e.clientX;
                const clientY = e.changedTouches ? e.changedTouches[0].clientY : e.clientY;
                const rect = dom.getBoundingClientRect();
                this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
                this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;

                if (this.isFlatland) {
                    const hitRoomId = pickFlatlandNode(this.pointer);
                    if (hitRoomId !== null) {
                        this.onNodeSelected(hitRoomId);
                    }
                    this._isDragging = false;
                    return;
                }

                if (this.isFirstPerson) {
                    const isTouch = e.pointerType === 'touch' || Boolean(e.changedTouches);
                    // On mouse, only click an arrow if it is currently highlighted (prevents misclicks!)
                    const arrowHit = isTouch
                        ? pickFirstPersonArrow(this.pointer)
                        : this.firstPerson.getHoveredHitBox();
                    if (arrowHit) {
                        if (arrowHit.userData.isViewOnly) {
                            this.onNodeSelected(arrowHit.userData.roomId, { viewOnly: true });
                        } else {
                            this.onNodeSelected(arrowHit.userData.roomId);
                        }
                    }
                    this._isDragging = false;
                    return;
                }

                const hitRoomId = pickVisibleNode(this.pointer);
                if (hitRoomId !== null) {
                    this.onNodeSelected(hitRoomId);
                }
            }
            this._isDragging = false;
        };

        const addTracked = (target, type, handler, opts) => {
            target.addEventListener(type, handler, opts);
            this._cleanupFns.push(() => target.removeEventListener(type, handler, opts));
        };

        addTracked(dom, 'pointerdown', onPointerDown, { passive: true });
        addTracked(dom, 'pointermove', onPointerMove, { passive: true });
        addTracked(dom, 'pointerup', onPointerUp, { passive: true });
        addTracked(window, 'pointercancel', () => {
            this._flatPointerDown = false;
            this._isDragging = false;
        }, { passive: true });

        // Smooth wheel zoom in Flatland (zooms between close-up woodland clearing & full tabletop map!)
        addTracked(dom, 'wheel', (e) => {
            if (!this.isFlatland) return;
            e.preventDefault();
            const factor = Math.exp(e.deltaY * 0.0012);
            this._flatCamZ = THREE.MathUtils.clamp(this._flatCamZ * factor, 105, 760);
            this.flatland.setCameraZoomHeight(this._flatCamZ);
        }, { passive: false });

        // Keyboard room-snap selector in First-Person mode (Left/Right arrow keys and A/D)
        addTracked(window, 'keydown', (e) => {
            if (!this.isFirstPerson || !this.firstPerson) return;
            const tag = document.activeElement ? document.activeElement.tagName : '';
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
                e.preventDefault();
                this.firstPerson.snapToAdjacentOption(-1);
            } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
                e.preventDefault();
                this.firstPerson.snapToAdjacentOption(1);
            }
        });

        // Middle-mouse drag: locked strictly to rotating around the "Z" axis (outward normal)
        // at the origin of the player's current room. Left-click orbits cave center (0, 0, 0).
        let isRolling = false;
        let prevMouseX = 0;
        let prevTouchAngle = null;

        const applyPlayerZSpin = (dx, speed = 0.008) => {
            if (!dx) return;
            // Player mesh +Z is aligned to its room's local outward normal by orientOutward()
            const playerZAxis = new THREE.Vector3(0, 0, 1)
                .applyQuaternion(this.markers.playerMesh.quaternion)
                .applyQuaternion(this.worldGroup.quaternion)
                .normalize();

            const qSpin = new THREE.Quaternion().setFromAxisAngle(playerZAxis, dx * speed);
            this.worldGroup.quaternion.premultiply(qSpin).normalize();
            if (this.controls) {
                this.controls.target.set(0, 0, 0);
            }
            this.cameraAnimation = null;
        };

        const applyViewRoll = (deltaAngle, sensitivity = 0.6) => {
            if (!Number.isFinite(deltaAngle) || Math.abs(deltaAngle) < 1e-5) return;
            const clamped = Math.max(-0.15, Math.min(0.15, deltaAngle)) * sensitivity;
            const viewAxis = this.camera.position.clone().normalize();
            const qRoll = new THREE.Quaternion().setFromAxisAngle(viewAxis, clamped);
            this.worldGroup.quaternion.premultiply(qRoll).normalize();
            this.cameraAnimation = null;
        };

        addTracked(dom, 'mousedown', (e) => {
            if (this.isFlatland || this.isFirstPerson) return;
            if (e.button === 1) {
                e.preventDefault();
                isRolling = true;
                this.cameraAnimation = null;
                prevMouseX = e.clientX;
                dom.style.cursor = 'grabbing';
            }
        });

        addTracked(window, 'mousemove', (e) => {
            if (!isRolling) return;
            const dx = e.clientX - prevMouseX;
            prevMouseX = e.clientX;
            applyPlayerZSpin(dx, 0.008);
        });

        addTracked(window, 'mouseup', (e) => {
            if (isRolling && e.button === 1) {
                isRolling = false;
                dom.style.cursor = 'default';
            }
        });

        addTracked(dom, 'touchstart', (e) => {
            if (this.isFirstPerson) return;
            if (this.isFlatland) {
                if (e.touches.length === 2) {
                    const dx = e.touches[1].clientX - e.touches[0].clientX;
                    const dy = e.touches[1].clientY - e.touches[0].clientY;
                    this._flatPinchStartDist = Math.max(10, Math.hypot(dx, dy));
                    this._flatPinchStartZ = this._flatCamZ;
                    this._flatPanAnim = null;
                }
                return;
            }
            if (e.touches.length === 2) {
                const dx = e.touches[1].clientX - e.touches[0].clientX;
                const dy = e.touches[1].clientY - e.touches[0].clientY;
                prevTouchAngle = Math.atan2(dy, dx);
                this.cameraAnimation = null;
            }
        }, { passive: true });

        addTracked(dom, 'touchmove', (e) => {
            if (this.isFlatland) {
                if (e.touches.length === 2 && this._flatPinchStartDist !== null) {
                    const dx = e.touches[1].clientX - e.touches[0].clientX;
                    const dy = e.touches[1].clientY - e.touches[0].clientY;
                    const dist = Math.max(10, Math.hypot(dx, dy));
                    const ratio = this._flatPinchStartDist / dist;
                    this._flatCamZ = THREE.MathUtils.clamp(this._flatPinchStartZ * ratio, 105, 760);
                    this.flatland.setCameraZoomHeight(this._flatCamZ);
                }
                return;
            }
            if (e.touches.length === 2 && prevTouchAngle !== null) {
                const dx = e.touches[1].clientX - e.touches[0].clientX;
                const dy = e.touches[1].clientY - e.touches[0].clientY;
                const angle = Math.atan2(dy, dx);
                let delta = angle - prevTouchAngle;
                if (delta > Math.PI) delta -= 2 * Math.PI;
                if (delta < -Math.PI) delta += 2 * Math.PI;
                prevTouchAngle = angle;
                applyViewRoll(-delta, 0.6);
            }
        }, { passive: true });

        addTracked(dom, 'touchend', (e) => {
            if (e.touches.length < 2) {
                prevTouchAngle = null;
                if (this.isFlatland && this._flatPinchStartDist !== null) {
                    this._flatPinchStartDist = null;
                    // Re-anchor 1-finger drag if one finger remains down so there's zero jump after pinching!
                    if (e.touches.length === 1) {
                        this._dragStartPos.set(e.touches[0].clientX, e.touches[0].clientY);
                        this._flatDragStartCamX = this._flatCamX;
                        this._flatDragStartCamY = this._flatCamY;
                    }
                }
            }
        }, { passive: true });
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
        return 425 * this._getAspectZoomScale();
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
        this._cleanupFns.push(() => observer.disconnect());
        setTimeout(() => { if (!this._disposed) resize(); }, 50);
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
        if (gameStatus && gameStatus.status === 'PLAYING' &&
            this.markers.activeEventAnimation && this.markers.activeEventAnimation.type !== 'bat_snatch') {
            this.markers.resetEventTransforms();
        }
        this.difficulty.apply(gameStatus, this.caveGraph, this.markers);
        this.firstPerson.updateState(gameStatus, this.mapData);
        this.flatland.updateState(gameStatus, this.difficulty.getMode());
        this._lastOffscreenSig = '';
    }

    setDifficultyMode(mode) {
        this.difficulty.setMode(mode);
        this.firstPerson.setDifficulty(mode);
    }

    setAutoZoom(enabled) {
        this.autoZoom = Boolean(enabled);
        if (!this.autoZoom) {
            this.cameraAnimation = null;
        }
    }

    setTheme(themeKey) {
        if (!this.caveGraph) return;
        const enteringFP = (themeKey === 'cave');
        const enteringFlat = (themeKey === 'flatland');
        const wasSpecial = this.isFirstPerson || this.isFlatland;

        this.caveGraph.setTheme(themeKey, this.scene, this.ambientLight);
        this.isFirstPerson = enteringFP;
        this.isFlatland = enteringFlat;
        this._lastOffscreenSig = '';
        this._flatPanAnim = null;

        if (!wasSpecial && (enteringFP || enteringFlat)) {
            this._savedOrbitCamPos.copy(this.camera.position);
        }

        if (enteringFP) {
            this.flatland.setActive(false);
            this.cameraAnimation = null;
            this.worldGroup.visible = false;
            if (this.snowParticles) this.snowParticles.visible = false;
            if (this.controls) this.controls.enabled = false;
            const isMobile = window.innerWidth <= 860;
            if (this.ambientLight) this.ambientLight.intensity = isMobile ? 0.36 : 0.16;
            if (this.dirLight1) this.dirLight1.intensity = isMobile ? 0.18 : 0.08;
            if (this.dirLight2) this.dirLight2.intensity = isMobile ? 0.1 : 0.04;
            if (this.camLight) this.camLight.intensity = isMobile ? 0.28 : 0.12;
            this.scene.background = new THREE.Color(0x050608);
            this.camera.near = 0.25;
            this.camera.up.set(0, 1, 0);
            this.camera.updateProjectionMatrix();
            this.firstPerson.setActive(true);
        } else if (enteringFlat) {
            this.firstPerson.setActive(false);
            this.cameraAnimation = null;
            this.worldGroup.visible = false;
            if (this.snowParticles) this.snowParticles.visible = false;
            // Disable OrbitControls in Flatland so our direct 1:1 relative 2D pan never jumps or fights damping!
            if (this.controls) this.controls.enabled = false;
            if (this.dirLight1) this.dirLight1.intensity = 1.0;
            if (this.dirLight2) this.dirLight2.intensity = 0.5;
            if (this.camLight) this.camLight.intensity = 0.0;
            this.scene.background = new THREE.Color(0x1e1812);
            this.camera.near = 1;
            this.camera.up.set(0, 1, 0);
            this.camera.updateProjectionMatrix();

            // Default Flatland view: zoomed in close on the hunter's woodland clearing + outgoing paths!
            // (Zooming out via wheel/pinch seamlessly reveals the full tabletop map / Risk world board.)
            this._flatCamZ = 185 * this._getAspectZoomScale();
            this.flatland.setCameraZoomHeight(this._flatCamZ);
            const pPos = this.flatland.playerToken ? this.flatland.playerToken.position : { x: 0, y: 0 };
            this._flatCamX = pPos.x || 0;
            this._flatCamY = pPos.y || 0;
            this.camera.position.set(this._flatCamX, this._flatCamY, this._flatCamZ);
            this.camera.lookAt(this._flatCamX, this._flatCamY, 0);
            this.flatland.setActive(true);
        } else {
            this.firstPerson.setActive(false);
            this.flatland.setActive(false);
            this.worldGroup.visible = true;
            if (this.snowParticles) this.snowParticles.visible = (themeKey === 'christmas');
            if (this.dirLight1) this.dirLight1.intensity = 1.2;
            if (this.dirLight2) this.dirLight2.intensity = 0.8;
            if (this.camLight) this.camLight.intensity = 0.55;
            this.camera.near = 1;
            this.camera.up.set(0, 1, 0);
            this.camera.updateProjectionMatrix();
            if (wasSpecial) {
                this.camera.position.copy(this._savedOrbitCamPos);
                this.camera.lookAt(0, 0, 0);
                if (this.controls) {
                    this.controls.enableRotate = true;
                    this.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
                    this.controls.mouseButtons.MIDDLE = null;
                    this.controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
                    this.controls.touches.ONE = THREE.TOUCH.ROTATE;
                    this.controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
                    this.controls.target.set(0, 0, 0);
                    this.controls.enabled = true;
                    this.controls.update();
                }
            }
        }
    }

    setFirstPersonShootPath(mode, shootTargets = []) {
        if (this.firstPerson) {
            this.firstPerson.setMode(mode, shootTargets);
        }
    }

    rotateFirstPerson(deltaRadians) {
        if (this.isFirstPerson && this.firstPerson) {
            this.firstPerson.rotateYaw(deltaRadians);
        }
    }

    snapFirstPersonOption(direction) {
        if (this.isFirstPerson && this.firstPerson) {
            this.firstPerson.snapToAdjacentOption(direction);
        }
    }

    faceFirstPersonAngle(angle) {
        if (this.isFirstPerson && this.firstPerson) {
            this.firstPerson.faceAngle(angle);
        }
    }

    setOffscreenIndicatorCallback(cb) {
        this._onOffscreenUpdate = cb;
        this._lastOffscreenSig = '';
    }

    setTutorialHighlightRoom(roomId) {
        if (this.flatland) {
            this.flatland.setTutorialHighlightRoom(roomId);
        }
        if (this._tutorialHighlightRoomId && this._tutorialHighlightRoomId !== roomId) {
            const prevNode = this.caveGraph.nodeMeshes.get(this._tutorialHighlightRoomId);
            if (prevNode && prevNode.group) prevNode.group.scale.setScalar(1.0);
            this.caveGraph.highlightNode(this._tutorialHighlightRoomId, false);
        }
        this._tutorialHighlightRoomId = roomId || null;
        if (this._tutorialHighlightRoomId) {
            // Bright neon emerald/cyan so it contrasts sharply against the yellow-orange Pit!
            this.caveGraph.highlightNode(this._tutorialHighlightRoomId, true, 0x00ffaa);
        }
    }

    setNodeScale(scale) {
        if (this.caveGraph) this.caveGraph.setNodeScale(scale);
        if (this.flatland) this.flatland.setNodeScale(scale);
    }

    /**
     * Smoothly bring the player's current room toward the camera using
     * pure shortest-arc quaternion slerp on the world group (or 2D pan in Flatland).
     */
    focusOnRoom(roomId, smooth = true) {
        if (this.isFirstPerson) return;
        if (!this.autoZoom || !this.isSupported) return;

        if (this.isFlatland) {
            const pos2d = this.flatland.getRoomPosition(roomId);
            if (!pos2d) return;
            // When zoomed in (< 280), center 100% on the hunter's room clearing;
            // as user zooms out toward full-board view (> 460), blend gently toward board center (0, 0)!
            const centerFollow = 1.0 - THREE.MathUtils.clamp((this._flatCamZ - 280) / 240, 0, 0.75);
            const tx = pos2d.x * centerFollow;
            const ty = pos2d.y * centerFollow;
            if (!smooth) {
                this._flatCamX = tx;
                this._flatCamY = ty;
                this.camera.position.set(tx, ty, this._flatCamZ);
                this.camera.lookAt(tx, ty, 0);
                return;
            }
            this._flatPanAnim = {
                startX: this._flatCamX,
                startY: this._flatCamY,
                targetX: tx,
                targetY: ty,
                startTime: performance.now(),
                duration: 480
            };
            return;
        }

        if (!this.caveGraph.nodeMeshes.has(roomId)) return;

        const node = this.caveGraph.nodeMeshes.get(roomId);
        const targetRadius = this._getTargetRadius(); // gentle zoom, scaled for portrait screens

        const camDir = this.camera.position.clone().normalize();
        const startWorldQuat = this.worldGroup.quaternion.clone();
        const roomWorldDir = node.position.clone().normalize().applyQuaternion(startWorldQuat);

        // Aim slightly above the camera line (tilting the node's front face ~22° toward camera)
        // so you look toward the front of the hunter's face/bow instead of straight down on his hat.
        const viewRight = new THREE.Vector3().crossVectors(this.camera.up, camDir).normalize();
        const viewUp = new THREE.Vector3().crossVectors(camDir, viewRight).normalize();
        const desiredRoomDir = camDir.clone().addScaledVector(viewUp, 0.36).normalize();

        // Shortest-arc quaternion that rotates the room toward desiredRoomDir
        const qDelta = new THREE.Quaternion();
        const dot = roomWorldDir.dot(desiredRoomDir);
        if (dot < -0.9999) {
            const axis = new THREE.Vector3().crossVectors(roomWorldDir, this.camera.up);
            if (axis.lengthSq() < 1e-4) axis.set(1, 0, 0);
            axis.normalize();
            qDelta.setFromAxisAngle(axis, Math.PI);
        } else {
            qDelta.setFromUnitVectors(roomWorldDir, desiredRoomDir);
        }

        const targetWorldQuat = qDelta.multiply(startWorldQuat);

        if (!smooth) {
            this.worldGroup.quaternion.copy(targetWorldQuat);
            this.camera.position.copy(camDir.multiplyScalar(targetRadius));
            if (this.controls) {
                this.controls.target.set(0, 0, 0);
                this.controls.update();
            }
            return;
        }

        this.cameraAnimation = {
            startWorldQuat,
            targetWorldQuat,
            startDist: this.camera.position.length(),
            targetDist: targetRadius,
            camDir,
            startTime: performance.now(),
            duration: 600 // ms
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
        if (this.isFirstPerson && this.firstPerson) {
            this.firstPerson.animateWalk(path, onComplete);
            return;
        }
        if (this.isFlatland && this.flatland) {
            this.flatland.animatePlayerMove(path, onComplete);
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
        if (this.isFirstPerson && this.firstPerson) {
            this.firstPerson.animateArrowFlight(flightPath, onComplete);
            return;
        }
        if (this.isFlatland && this.flatland) {
            this.flatland.animateArrowShoot(flightPath, onComplete);
            return;
        }
        const positions = flightPath.map(id => this.caveGraph.nodeMeshes.get(id).position);
        this.markers.animateArrowShoot(positions, onComplete);
    }

    /**
     * Immediately cancel any in-flight move, arrow, camera, or event animations
     * (used when scrubbing/stepping between specific turns in Replay mode).
     */
    cancelAnimations() {
        this.cameraAnimation = null;
        this._flatPanAnim = null;
        if (this.markers) {
            this.markers.activeMoveAnimation = null;
            this.markers.activeArrowAnimation = null;
            if (this.markers.arrowMesh) this.markers.arrowMesh.visible = false;
            this.markers.resetEventTransforms();
        }
        if (this.flatland) {
            this.flatland.cancelAnimations();
        }
        if (this.firstPerson) {
            this.firstPerson._walkAnim = null;
            this.firstPerson._arrowFlightAnim = null;
            this.firstPerson._pendingModeAfterFlight = null;
            this.firstPerson._clearEventAnim();
            if (this.isFirstPerson) {
                this.firstPerson.setMode('move', []);
            }
        }
    }

    /**
     * Play dramatic event animation in either First-Person or Normal 3D view.
     * type: 'pit_fall' | 'bat_snatch' | 'wumpus_eat' | 'wumpus_killed'
     */
    playEventAnimation(type, opts = {}) {
        if (!this.isSupported) {
            if (opts.onComplete) opts.onComplete();
            return;
        }
        if (this.isFirstPerson && this.firstPerson) {
            this.firstPerson.playEventAnimation(type, opts);
            if (opts.onComplete) opts.onComplete();
        } else if (this.isFlatland && this.flatland) {
            this.flatland.playEventAnimation(type, opts);
        } else if (this.markers) {
            const resolved = { ...opts };
            if (opts.batRoom && this.caveGraph.nodeMeshes.has(opts.batRoom)) {
                resolved.batPos = this.caveGraph.nodeMeshes.get(opts.batRoom).position.clone();
            }
            if (opts.dropRoom && this.caveGraph.nodeMeshes.has(opts.dropRoom)) {
                resolved.dropPos = this.caveGraph.nodeMeshes.get(opts.dropRoom).position.clone();
            }
            this.markers.playEventAnimation(type, resolved);
        }
    }

    _animate(time) {
        if (this._disposed || !this.isSupported || !this.renderer) return;
        this._rafId = requestAnimationFrame(this._animate);

        const delta = (time - this._lastTime) * 0.001;
        this._lastTime = time;

        if (this.isFirstPerson) {
            this.firstPerson.update(time * 0.001);
            if (this._onOffscreenUpdate) {
                const inds = this.firstPerson.getOffscreenIndicators();
                const sig = inds.map(i => `${i.side}:${i.roomId}:${i.isViewOnly ? 1 : 0}`).join('|');
                if (sig !== this._lastOffscreenSig) {
                    this._lastOffscreenSig = sig;
                    this._onOffscreenUpdate(inds);
                }
            }
            this.renderer.render(this.scene, this.camera);
            return;
        }

        if (this.isFlatland) {
            this.flatland.setCameraZoomHeight(this._flatCamZ);
            this.flatland.update(time * 0.001);

            if (this.flatland.activeArrowAnim && this.flatland.arrowToken.visible) {
                const follow = 1.0 - THREE.MathUtils.clamp((this._flatCamZ - 320) / 260, 0, 0.7);
                const ax = this.flatland.arrowToken.position.x * follow;
                const ay = this.flatland.arrowToken.position.y * follow;
                this._flatCamX += (ax - this._flatCamX) * 0.14;
                this._flatCamY += (ay - this._flatCamY) * 0.14;
                this._flatPanAnim = null;
            } else if (this._flatPanAnim) {
                const anim = this._flatPanAnim;
                const t = Math.min(1, (performance.now() - anim.startTime) / anim.duration);
                const ease = 0.5 - 0.5 * Math.cos(Math.PI * t);
                this._flatCamX = THREE.MathUtils.lerp(anim.startX, anim.targetX, ease);
                this._flatCamY = THREE.MathUtils.lerp(anim.startY, anim.targetY, ease);
                if (t >= 1) this._flatPanAnim = null;
            }

            // Strictly perpendicular flat top-down camera (zero rotation, zero sudden jumps)
            this.camera.up.set(0, 1, 0);
            this.camera.position.set(this._flatCamX, this._flatCamY, this._flatCamZ);
            this.camera.lookAt(this._flatCamX, this._flatCamY, 0);

            this.renderer.render(this.scene, this.camera);
            return;
        }

        // Pure shortest-arc quaternion rotation on the world group (zero poles / zero spin)
        if (this.cameraAnimation) {
            const anim = this.cameraAnimation;
            const now = performance.now();
            const elapsed = now - anim.startTime;
            const t = Math.min(1, elapsed / anim.duration);
            const ease = 0.5 - 0.5 * Math.cos(Math.PI * t); // smooth in-out

            this.worldGroup.quaternion.slerpQuaternions(anim.startWorldQuat, anim.targetWorldQuat, ease);

            const currDist = THREE.MathUtils.lerp(anim.startDist, anim.targetDist, ease);
            this.camera.position.copy(anim.camDir).multiplyScalar(currDist);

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

        // Pulse the required tutorial target room so it's unmistakably clear even next to a Pit
        if (this._tutorialHighlightRoomId && this.caveGraph) {
            const tNode = this.caveGraph.nodeMeshes.get(this._tutorialHighlightRoomId);
            if (tNode && tNode.group) {
                const pulse = 1.08 + 0.16 * Math.sin(time * 0.007);
                tNode.group.scale.setScalar(pulse);
            }
        }

        this.markers.update(time * 0.001);

        // In Orbital mode, smoothly rotate the cave to follow the arrow during flight so the action isn't missed!
        if (this.markers.activeArrowAnimation && this.markers.arrowMesh.visible) {
            const arrowLocal = this.markers.arrowMesh.position;
            if (arrowLocal.lengthSq() > 1e-4) {
                const camDir = this.camera.position.clone().normalize();
                const arrowWorldDir = arrowLocal.clone().normalize().applyQuaternion(this.worldGroup.quaternion);
                const qDelta = new THREE.Quaternion().setFromUnitVectors(arrowWorldDir, camDir);
                const targetQuat = qDelta.multiply(this.worldGroup.quaternion.clone());
                this.worldGroup.quaternion.slerp(targetQuat, 0.12);
                this.cameraAnimation = null;
            }
        }

        this.renderer.render(this.scene, this.camera);
    }
}
