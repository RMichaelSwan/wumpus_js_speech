import * as THREE from 'three';

export const THEMES = {
    christmas: {
        id: 'christmas',
        name: 'Christmas (Red & Green)',
        bodyVisible: true,
        bodyType: 'phong',
        bodyProps: {
            color: 0x1b6e28,
            specular: 0xfff0cc,
            shininess: 40,
            flatShading: true,
            transparent: false,
            opacity: 1.0
        },
        nodeColor: 0xb71c1c,
        tunnelColor: 0xc62828,
        tunnelEmissive: 0x3b0a0a,
        activeTunnelColor: 0xffd700,
        activeTunnelEmissive: 0x554400,
        edgeColor: 0xd4af37,
        background: 0x0b1911,
        ambientLight: 0xfff5e6,
        ambientIntensity: 0.9
    },
    solid_green: {
        id: 'solid_green',
        name: 'Classic Green (Solid)',
        bodyVisible: true,
        bodyType: 'phong',
        bodyProps: {
            color: 0x35F555,
            specular: 0xffffff,
            shininess: 35,
            flatShading: true,
            transparent: false,
            opacity: 1.0
        },
        nodeColor: 0x145a27,
        tunnelColor: 0x1e6f35,
        tunnelEmissive: 0x072810,
        background: 0x0c1a12,
        ambientLight: 0xddffdd,
        ambientIntensity: 0.8
    },
    obsidian: {
        id: 'obsidian',
        name: 'Obsidian Basalt (Solid)',
        bodyVisible: true,
        bodyType: 'standard',
        bodyProps: {
            color: 0x141a22,
            roughness: 0.35,
            metalness: 0.8,
            flatShading: true,
            transparent: false,
            opacity: 1.0
        },
        nodeColor: 0x223344,
        tunnelColor: 0x2d3f52,
        tunnelEmissive: 0x081522,
        background: 0x0a0e14,
        ambientLight: 0xddeeff,
        ambientIntensity: 0.7
    },
    cave_rock: {
        id: 'cave_rock',
        name: 'Cavern Rock (Solid)',
        bodyVisible: true,
        bodyType: 'standard',
        bodyProps: {
            color: 0x483627,
            roughness: 0.9,
            metalness: 0.1,
            flatShading: true,
            transparent: false,
            opacity: 1.0
        },
        nodeColor: 0x3d2b1f,
        tunnelColor: 0x5a4130,
        tunnelEmissive: 0x1a0f08,
        background: 0x100a06,
        ambientLight: 0xffeedd,
        ambientIntensity: 0.85
    },
    wireframe_crystal: {
        id: 'wireframe_crystal',
        name: 'Neon Crystal (Translucent)',
        bodyVisible: true,
        bodyType: 'standard',
        bodyProps: {
            color: 0x00f0ff,
            roughness: 0.1,
            metalness: 0.9,
            flatShading: true,
            transparent: true,
            opacity: 0.22
        },
        nodeColor: 0x004466,
        tunnelColor: 0x0088aa,
        tunnelEmissive: 0x002e3b,
        background: 0x060d14,
        ambientLight: 0xccffff,
        ambientIntensity: 0.65
    },
    deep_space: {
        id: 'deep_space',
        name: 'Deep Space (Open / No Body)',
        bodyVisible: false,
        bodyType: null,
        bodyProps: null,
        nodeColor: 0x223344,
        tunnelColor: 0x334455,
        tunnelEmissive: 0x0a1420,
        background: 0x05070a,
        ambientLight: 0xddeeff,
        ambientIntensity: 0.7
    }
};

/**
 * Creates and manages the 3D cave graph (dodecahedron nodes and connecting tunnels)
 */
export class CaveGraph {
    constructor(scene, mapData, initialTheme = 'christmas') {
        this.scene = scene;
        this.mapData = mapData;
        this.currentThemeKey = initialTheme;
        this.graphGroup = new THREE.Group();
        this.scene.add(this.graphGroup);

        this.nodeMeshes = new Map(); // roomId -> { sphere, sprite, ring, position, data }
        this.tunnelMeshes = [];      // array of cylinder meshes connecting rooms
        this.tunnelMap = new Map();  // 'min-max' -> cylinder mesh
        this.bodyMesh = null;
        this.edgeLines = null;

        this._buildGraph();
    }

    _createMobiusGeometry(R = 130, halfWidth = 38, uSegments = 80, vSegments = 8) {
        const positions = [];
        const indices = [];

        for (let i = 0; i <= uSegments; i++) {
            const u = (i / uSegments) * Math.PI * 2;
            const cosU = Math.cos(u);
            const sinU = Math.sin(u);
            const cosHalfU = Math.cos(u / 2);
            const sinHalfU = Math.sin(u / 2);

            for (let j = 0; j <= vSegments; j++) {
                const v = ((j / vSegments) * 2 - 1) * halfWidth;
                const x = (R + v * cosHalfU) * cosU;
                const y = v * sinHalfU;
                const z = (R + v * cosHalfU) * sinU;
                positions.push(x, y, z);
            }
        }

        const stride = vSegments + 1;
        for (let i = 0; i < uSegments; i++) {
            for (let j = 0; j < vSegments; j++) {
                const a = i * stride + j;
                const b = (i + 1) * stride + j;
                const c = (i + 1) * stride + (j + 1);
                const d = i * stride + (j + 1);
                indices.push(a, d, b);
                indices.push(b, d, c);
            }
        }

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geom.setIndex(indices);
        geom.computeVertexNormals();
        return geom;
    }

    _createConvexHullGeometry(rooms, scale = 0.96) {
        const pts = Object.values(rooms).map(r => new THREE.Vector3(r.x3d, r.y3d, r.z3d));
        const n = pts.length;
        const center = new THREE.Vector3();
        for (const p of pts) center.add(p);
        center.divideScalar(n);

        const positions = [];
        const ab = new THREE.Vector3();
        const ac = new THREE.Vector3();
        const normal = new THREE.Vector3();
        const tmp = new THREE.Vector3();

        for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
                for (let k = j + 1; k < n; k++) {
                    const p1 = pts[i];
                    const p2 = pts[j];
                    const p3 = pts[k];
                    ab.subVectors(p2, p1);
                    ac.subVectors(p3, p1);
                    normal.crossVectors(ab, ac);
                    if (normal.lengthSq() < 1e-6) continue;
                    normal.normalize();

                    let hasPos = false;
                    let hasNeg = false;
                    for (let m = 0; m < n; m++) {
                        if (m === i || m === j || m === k) continue;
                        tmp.subVectors(pts[m], p1);
                        const d = tmp.dot(normal);
                        if (d > 1e-3) hasPos = true;
                        else if (d < -1e-3) hasNeg = true;
                        if (hasPos && hasNeg) break;
                    }

                    if (hasPos && hasNeg) continue;

                    // Orient triangle outward relative to centroid
                    tmp.subVectors(p1, center);
                    const flip = normal.dot(tmp) < 0;
                    const a = p1.clone().sub(center).multiplyScalar(scale).add(center);
                    const b = (flip ? p3 : p2).clone().sub(center).multiplyScalar(scale).add(center);
                    const c = (flip ? p2 : p3).clone().sub(center).multiplyScalar(scale).add(center);
                    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
                }
            }
        }

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geom.computeVertexNormals();
        return geom;
    }

    _createPolygonalWaterslideGeometry(R = 122, r = 34, tubularSegments = 7, radialSegments = 5) {
        const positions = [];
        const indices = [];

        // Build a closed polygonal torus aligned exactly with the 7 waterslide tier angles (u = 2*pi*i/7)
        // Outer vertices sit at v = -1.05, 0, +1.05 matching the node positions
        const vAngles = [-1.05, 0, 1.05, 2.35, -2.35];
        const useRadial = vAngles.length;

        for (let i = 0; i <= tubularSegments; i++) {
            const u = (2 * Math.PI * (i % tubularSegments)) / tubularSegments;
            const cosU = Math.cos(u);
            const sinU = Math.sin(u);

            for (let j = 0; j <= useRadial; j++) {
                const v = vAngles[j % useRadial];
                const x = (R + r * Math.cos(v)) * cosU;
                const y = r * Math.sin(v);
                const z = (R + r * Math.cos(v)) * sinU;
                positions.push(x, y, z);
            }
        }

        const stride = useRadial + 1;
        for (let i = 0; i < tubularSegments; i++) {
            for (let j = 0; j < useRadial; j++) {
                const a = i * stride + j;
                const b = (i + 1) * stride + j;
                const c = (i + 1) * stride + (j + 1);
                const d = i * stride + (j + 1);
                indices.push(a, d, b);
                indices.push(b, d, c);
            }
        }

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geom.setIndex(indices);
        geom.computeVertexNormals();
        return geom;
    }

    _buildGraph() {
        const rooms = this.mapData.rooms;

        // 0. Solid / Polygonal 3D Cave Body matching each map topology
        if (this.mapData.name === 'standard') {
            // Inset inside the radius-150 node shell so node spheres & tunnels never clip
            const bodyGeom = new THREE.DodecahedronGeometry(139, 0);
            this.bodyMesh = new THREE.Mesh(bodyGeom);
            this.bodyMesh.rotation.z = Math.PI / 2;
            this.bodyMesh.name = 'dodecahedron_body';
            this.bodyMesh.renderOrder = 0;
            this.graphGroup.add(this.bodyMesh);

            const edgesGeom = new THREE.EdgesGeometry(bodyGeom);
            this.edgeLines = new THREE.LineSegments(edgesGeom, new THREE.LineBasicMaterial({
                color: 0xd4af37,
                transparent: true,
                opacity: 0.45
            }));
            this.edgeLines.rotation.z = Math.PI / 2;
            this.edgeLines.renderOrder = 1;
            this.graphGroup.add(this.edgeLines);
        } else if (this.mapData.name === 'mobius') {
            // Narrower ribbon than the node rails (±42) so the grid wraps cleanly around it
            const bodyGeom = this._createMobiusGeometry(130, 31, 80, 8);
            this.bodyMesh = new THREE.Mesh(bodyGeom);
            this.bodyMesh.name = 'mobius_body';
            this.bodyMesh.renderOrder = 0;
            this.graphGroup.add(this.bodyMesh);
        } else if (this.mapData.name === 'waterslide') {
            const bodyGeom = this._createPolygonalWaterslideGeometry(122, 28, 7, 5);
            this.bodyMesh = new THREE.Mesh(bodyGeom);
            this.bodyMesh.name = 'waterslide_body';
            this.bodyMesh.renderOrder = 0;
            this.graphGroup.add(this.bodyMesh);

            const edgesGeom = new THREE.EdgesGeometry(bodyGeom, 12);
            this.edgeLines = new THREE.LineSegments(edgesGeom, new THREE.LineBasicMaterial({
                color: 0xd4af37,
                transparent: true,
                opacity: 0.45
            }));
            this.edgeLines.renderOrder = 1;
            this.graphGroup.add(this.edgeLines);
        } else if (this.mapData.name === 'risk') {
            const bodyGeom = this._createConvexHullGeometry(rooms, 0.92);
            this.bodyMesh = new THREE.Mesh(bodyGeom);
            this.bodyMesh.name = 'risk_body';
            this.bodyMesh.renderOrder = 0;
            this.graphGroup.add(this.bodyMesh);

            const edgesGeom = new THREE.EdgesGeometry(bodyGeom, 8);
            this.edgeLines = new THREE.LineSegments(edgesGeom, new THREE.LineBasicMaterial({
                color: 0xd4af37,
                transparent: true,
                opacity: 0.45
            }));
            this.edgeLines.renderOrder = 1;
            this.graphGroup.add(this.edgeLines);
        }

        // 1. Create 3D Nodes
        for (const [idStr, room] of Object.entries(rooms)) {
            const id = Number(idStr);
            const pos = new THREE.Vector3(room.x3d, room.y3d, room.z3d);

            const nodeGroup = new THREE.Group();
            nodeGroup.position.copy(pos);
            nodeGroup.name = `node_${id}`;

            // Sphere base
            const sphereGeom = new THREE.SphereGeometry(14, 20, 20);
            const sphereMat = new THREE.MeshStandardMaterial({
                color: 0x223344,
                roughness: 0.3,
                metalness: 0.7,
                emissive: 0x051015
            });
            const sphere = new THREE.Mesh(sphereGeom, sphereMat);
            sphere.userData = { roomId: id };
            sphere.renderOrder = 2;
            nodeGroup.add(sphere);

            // Glowing selection/accent ring (hidden & no depthWrite until hovered)
            const ringGeom = new THREE.TorusGeometry(16, 1.2, 8, 24);
            const ringMat = new THREE.MeshBasicMaterial({
                color: 0x44aaff,
                transparent: true,
                opacity: 0.0,
                depthWrite: false
            });
            const ring = new THREE.Mesh(ringGeom, ringMat);
            ring.visible = false;
            ring.lookAt(pos.clone().multiplyScalar(2)); // orient ring tangent to surface
            ring.renderOrder = 2;
            nodeGroup.add(ring);

            // Billboard sprite for room number & clues
            const sprite = this._createRoomSprite(id);
            // Push sprite slightly outwards along normal
            const normal = pos.clone().normalize();
            sprite.position.copy(normal.clone().multiplyScalar(18));
            sprite.scale.set(32, 32, 1);
            sprite.renderOrder = 3;
            nodeGroup.add(sprite);

            this.graphGroup.add(nodeGroup);

            this.nodeMeshes.set(id, {
                group: nodeGroup,
                sphere: sphere,
                ring: ring,
                sprite: sprite,
                position: pos,
                normal: normal,
                data: room
            });
        }

        // 2. Create Tunnels (Edges) — distinguishes 2-way roads vs 1-way slides/windows
        const drawnEdges = new Set();
        for (const [idStr, room] of Object.entries(rooms)) {
            const u = Number(idStr);
            const uPos = this.nodeMeshes.get(u).position;

            for (const v of room.outs) {
                const edgeKey = u < v ? `${u}-${v}` : `${v}-${u}`;
                if (!drawnEdges.has(edgeKey)) {
                    drawnEdges.add(edgeKey);
                    const vPos = this.nodeMeshes.get(v).position;
                    const reverseExists = Boolean(rooms[v] && rooms[v].outs.includes(u));
                    const oneWay = !reverseExists;
                    const { mesh: tunnel, arrowMesh } = this._createTunnel(uPos, vPos, oneWay, u, v);
                    tunnel.userData = { u, v, key: edgeKey, oneWay, arrowMesh };
                    this.graphGroup.add(tunnel);
                    if (arrowMesh) this.graphGroup.add(arrowMesh);
                    this.tunnelMeshes.push(tunnel);
                    this.tunnelMap.set(edgeKey, tunnel);
                }
            }
        }
    }

    _createTunnel(p1, p2, oneWay = false, u = 0, v = 0) {
        const distance = p1.distanceTo(p2);
        const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
        const mapName = this.mapData.name;
        const control = mid.clone();

        if (mapName === 'risk') {
            // Arch long chords cleanly OUTSIDE the convex hull.
            // Use explicit bridge stagger on crossing pairs (e.g. 17-19 over 18-20, 3-9 high)
            // so crossing paths have unmistakable 3D overpass clearance instead of intersecting.
            const key = u < v ? `${u}-${v}` : `${v}-${u}`;
            const baseR = 144;
            let extraArch = Math.max(0, (distance - 85) * 0.32);
            if (key === '17-19') {
                extraArch += 36; // bridge clearly OVER 18-20
            } else if (key === '18-20') {
                extraArch = Math.max(4, extraArch - 6); // stay cleanly under 17-19
            } else if (key === '3-9') {
                extraArch += 28; // clear overpass across middle
            } else if (key === '8-16') {
                extraArch += 12;
            }
            const targetR = baseR + extraArch;
            if (control.lengthSq() < 1e-4) {
                control.set(0, targetR, 0);
            } else {
                control.normalize().multiplyScalar(targetR);
            }
        } else if (mapName === 'waterslide') {
            // Long wrap-around jump (e.g. 17 -> 2) arcs cleanly over the top of the torus ring
            if (distance > 165) {
                control.y += 95;
                const hLen = Math.hypot(control.x, control.z);
                if (hLen > 1e-3) {
                    control.x *= 1.15;
                    control.z *= 1.15;
                }
            } else if (distance > 110) {
                // Push tier-jump diagonals slightly outward away from torus centerline
                const radial = new THREE.Vector3(mid.x, 0, mid.z);
                if (radial.lengthSq() > 1e-3) {
                    radial.normalize();
                    control.addScaledVector(radial, 24);
                }
                control.y += mid.y >= 0 ? 12 : -12;
            }
        }

        let geom;
        let curve = null;
        if (control.distanceTo(mid) > 1.5) {
            curve = new THREE.QuadraticBezierCurve3(p1, control, p2);
            geom = new THREE.TubeGeometry(curve, 18, 3.2, 8, false);
        } else {
            geom = new THREE.CylinderGeometry(3.2, 3.2, distance, 10);
        }

        const mat = new THREE.MeshStandardMaterial({
            color: 0x334455,
            roughness: 0.5,
            metalness: 0.6,
            emissive: 0x0a1420
        });
        const mesh = new THREE.Mesh(geom, mat);

        if (!curve) {
            mesh.position.copy(mid);
            const direction = new THREE.Vector3().subVectors(p2, p1).normalize();
            const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
            mesh.setRotationFromQuaternion(quaternion);
        }
        mesh.renderOrder = 2;

        // Directional cone arrow for one-way tunnels / windows
        // Wide collar + sharp forward tip shifted slightly outward so the tip is always clearly visible
        let arrowMesh = null;
        if (oneWay) {
            const arrowGeom = new THREE.ConeGeometry(8.5, 19, 10);
            const arrowMat = new THREE.MeshBasicMaterial({
                color: 0xffffff,
                transparent: true,
                opacity: 0.95
            });
            arrowMesh = new THREE.Mesh(arrowGeom, arrowMat);
            const pt = curve ? curve.getPointAt(0.55) : mid.clone();
            const tangent = curve
                ? curve.getTangentAt(0.55).normalize()
                : new THREE.Vector3().subVectors(p2, p1).normalize();
            // Advance along tangent so the sharp tip projects prominently out from the tube
            arrowMesh.position.copy(pt).addScaledVector(tangent, 3);
            arrowMesh.setRotationFromQuaternion(
                new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent)
            );
            arrowMesh.renderOrder = 3;
        }

        return { mesh, arrowMesh };
    }

    _createRoomSprite(roomId, clues = {}) {
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');

        this._renderSpriteCanvas(ctx, roomId, clues);

        const texture = new THREE.CanvasTexture(canvas);
        texture.minFilter = THREE.LinearFilter;
        const material = new THREE.SpriteMaterial({
            map: texture,
            transparent: true,
            depthTest: false
        });
        const sprite = new THREE.Sprite(material);
        sprite.userData = { canvas, ctx, texture, roomId };
        return sprite;
    }

    _renderSpriteCanvas(ctx, roomId, clues = {}) {
        ctx.clearRect(0, 0, 128, 128);

        // Circular background
        ctx.beginPath();
        ctx.arc(64, 64, 46, 0, Math.PI * 2);
        ctx.fillStyle = clues.isCurrent ? '#00e5ff' : (clues.isExit ? '#ffd600' : 'rgba(25, 35, 45, 0.9)');
        ctx.fill();

        // Border
        ctx.lineWidth = 6;
        ctx.strokeStyle = clues.isCurrent ? '#ffffff' : (clues.isExit ? '#ffffff' : '#455a64');
        ctx.stroke();

        // Room Number Text
        ctx.fillStyle = (clues.isCurrent || clues.isExit) ? '#000000' : '#ffffff';
        ctx.font = 'bold 44px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(roomId.toString(), 64, 64);

        // Sensory Badge Dots (if known clues exist on this room)
        if (clues.nearWumpus) {
            ctx.beginPath();
            ctx.arc(32, 28, 12, 0, Math.PI * 2);
            ctx.fillStyle = '#ff1744'; // Red for smell
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#fff';
            ctx.stroke();
        }
        if (clues.nearPit) {
            ctx.beginPath();
            ctx.arc(64, 20, 12, 0, Math.PI * 2);
            ctx.fillStyle = '#2979ff'; // Blue for draft
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#fff';
            ctx.stroke();
        }
        if (clues.nearBats) {
            ctx.beginPath();
            ctx.arc(96, 28, 12, 0, Math.PI * 2);
            ctx.fillStyle = '#ff9100'; // Orange for bats
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#fff';
            ctx.stroke();
        }
    }

    /**
     * Update room visual appearance and badges based on game state
     */
    updateRoomBadge(roomId, options = {}) {
        const node = this.nodeMeshes.get(roomId);
        if (!node) return;

        const sprite = node.sprite;
        const { ctx, texture } = sprite.userData;
        this._renderSpriteCanvas(ctx, roomId, options);
        texture.needsUpdate = true;
    }

    /**
     * Get raycastable sphere meshes for interaction
     */
    getClickableMeshes() {
        return Array.from(this.nodeMeshes.values()).map(n => n.sphere);
    }

    /**
     * Set highlight on hover or selection
     */
    highlightNode(roomId, active = true, color = 0x00f0ff) {
        const node = this.nodeMeshes.get(roomId);
        if (!node) return;
        node.ring.visible = Boolean(active);
        node.ring.material.opacity = active ? 0.9 : 0.0;
        node.ring.material.color.setHex(color);
        const scale = active ? 1.15 : 1.0;
        node.group.scale.set(scale, scale, scale);
    }

    /**
     * Apply a visual theme across cave body, nodes, tunnels, and atmosphere
     */
    setTheme(themeKey, scene = null, ambientLight = null) {
        const theme = THEMES[themeKey] || THEMES.christmas;
        this.currentThemeKey = theme.id;

        // Update body mesh
        if (this.bodyMesh) {
            this.bodyMesh.visible = theme.bodyVisible;
            this.bodyMesh.renderOrder = 0;
            if (theme.bodyVisible && theme.bodyProps) {
                const matProps = {
                    ...theme.bodyProps,
                    // Push body slightly back in depth buffer so grid (nodes/tunnels) always wins draw priority
                    polygonOffset: true,
                    polygonOffsetFactor: 4,
                    polygonOffsetUnits: 4
                };
                if (this.mapData.name === 'mobius') {
                    matProps.side = THREE.DoubleSide;
                    matProps.flatShading = false;
                } else {
                    // Use crisp flat shading for polygonal shapes (dodecahedron, risk hull, pentagonal waterslide torus)
                    matProps.flatShading = true;
                }
                if (theme.bodyType === 'phong') {
                    this.bodyMesh.material = new THREE.MeshPhongMaterial(matProps);
                } else {
                    this.bodyMesh.material = new THREE.MeshStandardMaterial(matProps);
                }
            }
        }

        if (this.edgeLines) {
            this.edgeLines.visible = theme.bodyVisible;
            if (theme.edgeColor !== undefined) {
                this.edgeLines.material.color.setHex(theme.edgeColor);
                this.edgeLines.material.opacity = 0.55;
            } else {
                this.edgeLines.material.color.setHex(theme.tunnelColor);
                this.edgeLines.material.opacity = 0.3;
            }
        }

        // Update default node spheres
        for (const node of this.nodeMeshes.values()) {
            node.sphere.material.color.setHex(theme.nodeColor);
        }

        // Update default tunnels
        for (const tunnel of this.tunnelMeshes) {
            tunnel.material.color.setHex(theme.tunnelColor);
            tunnel.material.emissive.setHex(theme.tunnelEmissive);
        }

        // Update scene background & lighting
        if (scene) {
            scene.background = new THREE.Color(theme.background);
        }
        if (ambientLight) {
            ambientLight.color = new THREE.Color(theme.ambientLight);
            ambientLight.intensity = theme.ambientIntensity;
        }
    }
}
