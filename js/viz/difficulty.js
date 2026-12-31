import { THEMES } from './dodecahedron.js';

/**
 * Manages Fog of War and entity visibility across the three difficulty tiers:
 * - 'hardest': Classic mode. Strict fog of war. Only current room and immediate exits visible.
 * - 'normal': Standard mode. Visited trail and sensory deduction clues visible.
 * - 'tutorial': God mode. Full reveal. Wumpus and all hazards visible at all times.
 */
export class DifficultyManager {
    constructor() {
        this.mode = 'normal'; // default mode
    }

    setMode(mode) {
        if (['hardest', 'normal', 'tutorial'].includes(mode)) {
            this.mode = mode;
        }
    }

    getMode() {
        return this.mode;
    }

    /**
     * Updates visibility and materials of graph nodes, tunnels, and markers
     */
    apply(status, caveGraph, markerManager) {
        const {
            hunter,
            wumpus,
            pits,
            bats,
            exits,
            entrances = [],
            visited,
            sensedClues,
            status: gameStatus
        } = status;

        const isGameOver = gameStatus !== 'PLAYING';
        const isWon = gameStatus === 'WON';

        // 1. Position Markers slightly further outward along each node's true surface normal
        if (hunter && caveGraph.nodeMeshes.has(hunter)) {
            const hNode = caveGraph.nodeMeshes.get(hunter);
            if (!markerManager.activeMoveAnimation) {
                markerManager.orientOutward(markerManager.playerMesh, hNode.position, 17, hNode.normal);
            }
            markerManager.playerMesh.visible = true;
        }

        // Position Wumpus
        if (wumpus && caveGraph.nodeMeshes.has(wumpus)) {
            const wNode = caveGraph.nodeMeshes.get(wumpus);
            markerManager.orientOutward(markerManager.wumpusMesh, wNode.position, 24, wNode.normal);
        }

        // Position Pits
        pits.forEach((pitRoom, idx) => {
            if (markerManager.pitMeshes[idx] && caveGraph.nodeMeshes.has(pitRoom)) {
                const pNode = caveGraph.nodeMeshes.get(pitRoom);
                markerManager.orientOutward(markerManager.pitMeshes[idx], pNode.position, 16, pNode.normal);
            }
        });

        // Position Bats
        bats.forEach((batRoom, idx) => {
            if (markerManager.batMeshes[idx] && caveGraph.nodeMeshes.has(batRoom)) {
                const bNode = caveGraph.nodeMeshes.get(batRoom);
                markerManager.orientOutward(markerManager.batMeshes[idx], bNode.position, 21, bNode.normal);
            }
        });

        // 2. Control Marker Visibility based on Difficulty
        if (this.mode === 'tutorial' || isGameOver) {
            // God Mode: show everything
            markerManager.wumpusMesh.visible = true;
            markerManager.pitMeshes.forEach(m => m.visible = true);
            markerManager.batMeshes.forEach(m => m.visible = true);
        } else if (this.mode === 'normal') {
            // Normal: Wumpus hidden until game over. Hazards shown only if visited/triggered.
            markerManager.wumpusMesh.visible = isGameOver;
            markerManager.pitMeshes.forEach((m, idx) => {
                m.visible = visited.includes(pits[idx]) || isGameOver;
            });
            markerManager.batMeshes.forEach((m, idx) => {
                m.visible = visited.includes(bats[idx]) || isGameOver;
            });
        } else { // 'hardest'
            // Hardest: Everything hidden until game over
            markerManager.wumpusMesh.visible = isGameOver;
            markerManager.pitMeshes.forEach(m => m.visible = isGameOver);
            markerManager.batMeshes.forEach(m => m.visible = isGameOver);
        }

        // 3. Update Nodes & Tunnels (Fog of War)
        const visitedSet = new Set(visited);
        const exitSet = new Set(exits);
        const visibleEntranceSet = new Set(entrances);

        for (const [id, node] of caveGraph.nodeMeshes.entries()) {
            const isCurrent = id === hunter;
            const isExit = exitSet.has(id);
            const isVisibleEntrance = visibleEntranceSet.has(id);
            const isExplored = visitedSet.has(id);

            let nodeVisible = true;
            let nodeOpacity = 1.0;

            if (this.mode === 'hardest') {
                // Strict fog of war: only current room and rooms directly visible from it are shown (numbers too)
                if (isCurrent || isExit || isVisibleEntrance || isGameOver) {
                    nodeVisible = true;
                    nodeOpacity = 1.0;
                } else {
                    nodeVisible = false;
                    nodeOpacity = 0.0;
                }
            } else if (this.mode === 'normal') {
                if (isCurrent || isExit || isExplored || isGameOver) {
                    nodeVisible = true;
                    nodeOpacity = 1.0;
                } else {
                    nodeVisible = true;
                    nodeOpacity = 0.25;
                }
            } else { // tutorial
                nodeVisible = true;
                nodeOpacity = 1.0;
            }

            node.group.visible = nodeVisible;
            node.sphere.material.opacity = nodeOpacity;
            const sphereTransparent = nodeOpacity < 1.0;
            if (node.sphere.material.transparent !== sphereTransparent) {
                node.sphere.material.transparent = sphereTransparent;
                node.sphere.material.needsUpdate = true;
            }
            // Subtly dim the room number badge when a visible 3D entity occupies this room
            // (restores to full opacity on hover so both the model and number are easy to read)
            const hasVisibleEntity =
                (id === hunter && markerManager.playerMesh.visible) ||
                (id === wumpus && markerManager.wumpusMesh.visible) ||
                pits.some((p, i) => p === id && markerManager.pitMeshes[i] && markerManager.pitMeshes[i].visible) ||
                bats.some((b, i) => b === id && markerManager.batMeshes[i] && markerManager.batMeshes[i].visible);
            const spriteOpacity = hasVisibleEntity ? Math.min(nodeOpacity, 0.38) : nodeOpacity;
            node.sprite.userData.baseOpacity = spriteOpacity;
            node.sprite.material.opacity = spriteOpacity;

            // Update badge content
            const clues = sensedClues[id] || {};
            // Only show sensory dots on visited rooms in normal/tutorial, or current room in hardest
            const showClues = (this.mode === 'tutorial') ||
                              (this.mode === 'normal' && isExplored) ||
                              (this.mode === 'hardest' && isCurrent);

            caveGraph.updateRoomBadge(id, {
                isCurrent,
                isExit,
                nearWumpus: showClues && clues.nearWumpus,
                nearPit: showClues && clues.nearPit,
                nearBats: showClues && clues.nearBats
            });
        }

        // 4. Update Tunnels (theme-aware colors)
        const theme = THEMES[caveGraph.currentThemeKey] || THEMES.christmas;
        const activeColor = theme.activeTunnelColor !== undefined ? theme.activeTunnelColor : 0x00f0ff;
        const activeEmissive = theme.activeTunnelEmissive !== undefined ? theme.activeTunnelEmissive : 0x003344;
        const baseColor = theme.tunnelColor;
        const baseEmissive = theme.tunnelEmissive;

        for (const tunnel of caveGraph.tunnelMeshes) {
            const { u, v, oneWay } = tunnel.userData;
            // Can travel out from hunter along u -> v (or v -> u if two-way)
            const isActiveExit = (u === hunter && exitSet.has(v)) || (!oneWay && v === hunter && exitSet.has(u));
            // One-way "window": can see/smell/shoot into u, but CANNOT move from hunter to u
            const isViewOnlyWindow = oneWay && v === hunter && !exitSet.has(u);

            const setTunnelAlpha = (opacity, transparent) => {
                tunnel.material.opacity = opacity;
                if (tunnel.material.transparent !== transparent) {
                    tunnel.material.transparent = transparent;
                    tunnel.material.needsUpdate = true;
                }
            };

            if (isActiveExit) {
                tunnel.visible = true;
                tunnel.material.color.setHex(activeColor);
                tunnel.material.emissive.setHex(activeEmissive);
                setTunnelAlpha(1.0, false);
            } else if (isViewOnlyWindow) {
                tunnel.visible = true;
                // Distinct cool translucent "window" tint showing view-only (no travel)
                tunnel.material.color.setHex(0x7dd3fc);
                tunnel.material.emissive.setHex(0x0c4a6e);
                setTunnelAlpha(0.55, true);
            } else if (this.mode === 'hardest' && !isGameOver) {
                tunnel.visible = false;
            } else if (this.mode === 'normal' && !isGameOver) {
                tunnel.visible = true;
                const isBothExplored = visitedSet.has(u) && visitedSet.has(v);
                tunnel.material.color.setHex(baseColor);
                tunnel.material.emissive.setHex(isBothExplored ? baseEmissive : 0x000000);
                setTunnelAlpha(isBothExplored ? 0.92 : 0.3, !isBothExplored);
            } else { // tutorial or game over
                tunnel.visible = true;
                tunnel.material.color.setHex(baseColor);
                tunnel.material.emissive.setHex(baseEmissive);
                setTunnelAlpha(0.85, false);
            }
        }
    }
}
