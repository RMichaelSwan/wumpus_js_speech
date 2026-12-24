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
        this._arrowTexture = null;

        this._buildGraph();
    }

    _getArrowDecalTexture(distance = 90) {
        // Build a compact, high-contrast chevron texture with repeat scaled to tunnel length
        // so arrowheads stay crisp & unstretched on both short and long tubes.
        if (!this._arrowBaseCanvas) {
            const canvas = document.createElement('canvas');
            canvas.width = 64;
            canvas.height = 64;
            const ctx = canvas.getContext('2d');

            // Neutral bright-ish base so material color tints the tube itself
            ctx.fillStyle = '#e5e7eb';
            ctx.fillRect(0, 0, 64, 64);

            // Bold high-contrast dark chevron with crisp white outline (distinct from tube color)
            ctx.fillStyle = '#090d16';
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 4;
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(32, 12);
            ctx.lineTo(54, 44);
            ctx.lineTo(42, 44);
            ctx.lineTo(32, 29);
            ctx.lineTo(22, 44);
            ctx.lineTo(10, 44);
            ctx.closePath();
            ctx.stroke();
            ctx.fill();

            this._arrowBaseCanvas = canvas;
        }

        const tex = new THREE.CanvasTexture(this._arrowBaseCanvas);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        const repeatsY = Math.max(3, Math.round(distance / 22));
        // 4 repeats around circumference puts a full centered chevron on every 90° face
        tex.repeat.set(4, repeatsY);
        tex.minFilter = THREE.LinearFilter;
        return tex;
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

        // 0. Solid / Polygonal 3D Cave Body matching each map topology (snug fit with polygonOffset)
        if (this.mapData.name === 'standard') {
            const bodyGeom = new THREE.DodecahedronGeometry(147.5, 0);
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
            const bodyGeom = this._createMobiusGeometry(130, 39, 80, 8);
            this.bodyMesh = new THREE.Mesh(bodyGeom);
            this.bodyMesh.name = 'mobius_body';
            this.bodyMesh.renderOrder = 0;
            this.graphGroup.add(this.bodyMesh);
        } else if (this.mapData.name === 'waterslide') {
            const bodyGeom = this._createPolygonalWaterslideGeometry(122, 37, 7, 5);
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
            const bodyGeom = this._createConvexHullGeometry(rooms, 0.98);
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

            // Sphere base (compact size so nodes sit cleanly on the shape)
            const sphereGeom = new THREE.SphereGeometry(9.5, 20, 20);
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
            const ringGeom = new THREE.TorusGeometry(11.5, 1.1, 8, 24);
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
            // Compute true surface normal:
            // On the twisted Mobius strip, the ribbon surface normal rotates with u/2
            // (so pos.normalize() would point sideways/into the ribbon!).
            let normal;
            if (this.mapData.name === 'mobius') {
                const R_mob = 130;
                const uIdx = (id - 1) % 10;
                const uAng = (2 * Math.PI * uIdx) / 10;
                const vVal = id <= 10 ? -42 : 42;
                const cu = Math.cos(uAng), su = Math.sin(uAng);
                const ch = Math.cos(uAng / 2), sh = Math.sin(uAng / 2);
                const rTerm = R_mob + vVal * ch;
                const dPdu = new THREE.Vector3(
                    -0.5 * vVal * sh * cu - rTerm * su,
                    0.5 * vVal * ch,
                    -0.5 * vVal * sh * su + rTerm * cu
                );
                const dPdv = new THREE.Vector3(ch * cu, sh, ch * su);
                normal = new THREE.Vector3().crossVectors(dPdu, dPdv).normalize();
            } else {
                normal = pos.clone().normalize();
            }
            sprite.position.copy(normal.clone().multiplyScalar(11.5));
            sprite.scale.set(22, 22, 1);
            sprite.renderOrder = 1;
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
                    const tunnel = this._createTunnel(uPos, vPos, oneWay, u, v);
                    tunnel.userData = { u, v, key: edgeKey, oneWay };
                    this.graphGroup.add(tunnel);
                    this.tunnelMeshes.push(tunnel);
                    this.tunnelMap.set(edgeKey, tunnel);
                }
            }
        }
    }

    _createTunnel(p1, p2, oneWay = false, u = 0, v = 0) {
        const distance = p1.distanceTo(p2);
        const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
        const direction = new THREE.Vector3().subVectors(p2, p1).normalize();

        let geom;
        let isCurved = false;

        // Mobius strip has no straight lines: curve tunnels smoothly along the Mobius surface
        if (this.mapData.name === 'mobius') {
            const R_mob = 130;
            const W_mob = 42;
            const uIdx = (u - 1) % 10;
            const vIdx = (v - 1) % 10;
            const uA = (2 * Math.PI * uIdx) / 10;
            const uB = (2 * Math.PI * vIdx) / 10;
            const isRail = Math.abs(uIdx - vIdx) === 1 || Math.abs(uIdx - vIdx) === 9;

            if (isRail) {
                let dU = uB - uA;
                if (dU > Math.PI) dU -= 2 * Math.PI;
                if (dU < -Math.PI) dU += 2 * Math.PI;
                const vRail = u <= 10 ? -W_mob : W_mob;
                const pts = [];
                const steps = 10;
                for (let i = 0; i <= steps; i++) {
                    const ang = uA + dU * (i / steps);
                    // Handle seam flip cleanly when crossing 2*PI (rooms 10-11, 1-20)
                    const vInterp = (i === steps && (u <= 10) !== (v <= 10)) ? -vRail : vRail;
                    const x = (R_mob + vInterp * Math.cos(ang / 2)) * Math.cos(ang);
                    const y = vInterp * Math.sin(ang / 2);
                    const z = (R_mob + vInterp * Math.cos(ang / 2)) * Math.sin(ang);
                    pts.push(new THREE.Vector3(x, y, z));
                }
                // Force exact endpoints so tunnel attaches seamlessly to node centers
                pts[0].copy(p1);
                pts[pts.length - 1].copy(p2);
                const curve = new THREE.CatmullRomCurve3(pts);
                geom = new THREE.TubeGeometry(curve, 14, 3.0, 8, false);
                isCurved = true;
            }
        }

        // Waterslide diagonals 16->20 and 18->19 span bottom-to-top across the outer polygon face:
        // build a sharp 2-segment polygonal path over the outer rim (v=0) so it hugs the shape instead of cutting through.
        if (this.mapData.name === 'waterslide') {
            const key = u < v ? `${u}-${v}` : `${v}-${u}`;
            if (key === '16-20' || key === '18-19') {
                const mat = new THREE.MeshStandardMaterial({
                    color: 0x334455,
                    roughness: 0.5,
                    metalness: 0.6,
                    emissive: 0x0a1420,
                    map: oneWay ? this._getArrowDecalTexture(distance * 0.55) : null
                });

                const midAngle = Math.atan2(mid.z, mid.x);
                const outerRimR = 165; // just outside the pentagonal torus outer spine (R=122 + r=37 -> 159)
                const elbow = new THREE.Vector3(
                    Math.cos(midAngle) * outerRimR,
                    0,
                    Math.sin(midAngle) * outerRimR
                );

                // Root mesh holds the shared material so difficulty.js updates color/opacity automatically
                const makeSeg = (a, b) => {
                    const len = a.distanceTo(b);
                    const seg = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, len, 10), mat);
                    seg.position.copy(a).add(b).multiplyScalar(0.5);
                    seg.setRotationFromQuaternion(
                        new THREE.Quaternion().setFromUnitVectors(
                            new THREE.Vector3(0, 1, 0),
                            b.clone().sub(a).normalize()
                        )
                    );
                    seg.renderOrder = 2;
                    return seg;
                };

                const seg1 = makeSeg(p1, elbow);
                const seg2 = makeSeg(elbow, p2);
                const joint = new THREE.Mesh(new THREE.SphereGeometry(3.4, 10, 10), mat);
                joint.position.copy(elbow);
                joint.renderOrder = 2;

                // Attach seg2 and joint directly as children of seg1 (in seg1 local space)
                // so difficulty.js updates all segments automatically via shared seg1.material
                seg1.updateMatrix();
                seg2.updateMatrix();
                joint.updateMatrix();
                const inv = new THREE.Matrix4().copy(seg1.matrix).invert();
                seg2.applyMatrix4(inv);
                joint.applyMatrix4(inv);
                seg1.add(seg2);
                seg1.add(joint);
                return seg1;
            }
        }

        if (!isCurved) {
            geom = new THREE.CylinderGeometry(3.2, 3.2, distance, 10);
        }

        const mat = new THREE.MeshStandardMaterial({
            color: 0x334455,
            roughness: 0.5,
            metalness: 0.6,
            emissive: 0x0a1420,
            // Paint crisp compact repeating chevron arrow decals scaled to tube length
            map: oneWay ? this._getArrowDecalTexture(distance) : null
        });
        const mesh = new THREE.Mesh(geom, mat);
        if (!isCurved) {
            mesh.position.copy(mid);
            const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
            mesh.setRotationFromQuaternion(quaternion);
        }
        mesh.renderOrder = 2;

        return mesh;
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
            depthTest: true,
            depthWrite: false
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
        sprite.userData.isCurrent = Boolean(options.isCurrent);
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

        const isCurrent = Boolean(node.sprite.userData.isCurrent);
        if (active && !isCurrent) {
            // Bring room number cleanly on top of Wumpus/pit/bat models while hovered
            node.sprite.material.depthTest = false;
            node.sprite.renderOrder = 10;
            node.sprite.material.opacity = 1.0;
        } else {
            node.sprite.material.depthTest = true;
            node.sprite.renderOrder = 1;
            if (node.sprite.userData.baseOpacity !== undefined) {
                node.sprite.material.opacity = node.sprite.userData.baseOpacity;
            }
        }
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
