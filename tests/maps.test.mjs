import test from 'node:test';
import assert from 'node:assert/strict';
import { MAP_DATA } from '../js/engine/map_data.js';

const EXPECTED_MAPS = ['standard', 'waterslide', 'mobius', 'risk'];

test('All 4 maps exist with 20 rooms and valid metadata', () => {
    for (const name of EXPECTED_MAPS) {
        const map = MAP_DATA[name];
        assert.ok(map, `Missing map: ${name}`);
        assert.equal(map.name, name);
        assert.equal(map.roomCount, 20);
        assert.equal(Object.keys(map.rooms).length, 20);
        assert.ok(map.smellDistance >= 1);
    }
});

test('Every map has reciprocal outs/ins edges, valid 3D coordinates, and no self-loops', () => {
    for (const name of EXPECTED_MAPS) {
        const rooms = MAP_DATA[name].rooms;
        const coords = [];

        for (let u = 1; u <= 20; u++) {
            const room = rooms[u];
            assert.ok(room, `${name}: missing room ${u}`);
            assert.ok(room.outs.length >= 1, `${name}: room ${u} has no exits`);
            assert.ok(room.ins.length >= 1, `${name}: room ${u} has no entrances`);
            assert.ok(Number.isFinite(room.x3d) && Number.isFinite(room.y3d) && Number.isFinite(room.z3d));

            for (const prev of coords) {
                const dist = Math.hypot(room.x3d - prev.x3d, room.y3d - prev.y3d, room.z3d - prev.z3d);
                assert.ok(dist > 5, `${name}: overlapping 3D room coordinates near room ${u}`);
            }
            coords.push(room);

            for (const v of room.outs) {
                assert.notEqual(u, v, `${name}: self-loop on room ${u}`);
                assert.ok(rooms[v], `${name}: room ${u} points to non-existent room ${v}`);
                assert.ok(
                    rooms[v].ins.includes(u),
                    `${name}: room ${u} -> ${v} in outs, but ${u} missing from room ${v}.ins`
                );
            }
            for (const v of room.ins) {
                assert.ok(
                    rooms[v].outs.includes(u),
                    `${name}: room ${v} in room ${u}.ins, but ${u} missing from room ${v}.outs`
                );
            }
        }
    }
});

test('Every map is strongly connected (every room can reach every other room via outs)', () => {
    for (const name of EXPECTED_MAPS) {
        const rooms = MAP_DATA[name].rooms;
        for (let start = 1; start <= 20; start++) {
            const visited = new Set([start]);
            const queue = [start];
            while (queue.length > 0) {
                const curr = queue.shift();
                for (const nxt of rooms[curr].outs) {
                    if (!visited.has(nxt)) {
                        visited.add(nxt);
                        queue.push(nxt);
                    }
                }
            }
            assert.equal(visited.size, 20, `${name}: room ${start} can only reach ${visited.size}/20 rooms`);
        }
    }
});
