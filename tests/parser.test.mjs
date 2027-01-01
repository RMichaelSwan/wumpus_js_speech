import test from 'node:test';
import assert from 'node:assert/strict';
import { CommandParser } from '../js/speech/parser.js';

test('Classic short & keyword commands parse accurately', () => {
    assert.deepEqual(CommandParser.parse('m'), { type: 'SELECT_MOVE' });
    assert.deepEqual(CommandParser.parse('move'), { type: 'SELECT_MOVE' });
    assert.deepEqual(CommandParser.parse('s'), { type: 'SELECT_SHOOT' });
    assert.deepEqual(CommandParser.parse('shoot'), { type: 'SELECT_SHOOT' });
    assert.deepEqual(CommandParser.parse('help'), { type: 'HELP' });
    assert.deepEqual(CommandParser.parse('new game'), { type: 'RESTART' });
    assert.equal(CommandParser.parse('   '), null);
});

test('Permissive speech phrases, homophones ("move to" -> 2, "move tan" -> 10), and digit pairs', () => {
    assert.deepEqual(CommandParser.parse('move to six'), { type: 'MOVE', room: 6 });
    assert.deepEqual(CommandParser.parse('can you go over to room fourteen please'), { type: 'MOVE', room: 14 });
    assert.deepEqual(CommandParser.parse('move to'), { type: 'MOVE', room: 2 });
    assert.deepEqual(CommandParser.parse('go to'), { type: 'MOVE', room: 2 });
    assert.deepEqual(CommandParser.parse('move tan'), { type: 'MOVE', room: 10 });
    assert.deepEqual(CommandParser.parse('walk to won'), { type: 'MOVE', room: 1 });
    assert.deepEqual(CommandParser.parse('move ate'), { type: 'MOVE', room: 8 });
    assert.deepEqual(CommandParser.parse('move one zero'), { type: 'MOVE', room: 10 });
    assert.deepEqual(CommandParser.parse('move two zero'), { type: 'MOVE', room: 20 });
});

test('Multi-room shoot commands, comma-separated rooms, bare numbers with context, and 5-room cap', () => {
    assert.deepEqual(CommandParser.parse('shoot 1, 2'), { type: 'SHOOT', rooms: [1, 2] });
    assert.deepEqual(CommandParser.parse('shoot 15, 6, 16'), { type: 'SHOOT', rooms: [15, 6, 16] });
    assert.deepEqual(
        CommandParser.parse('fire arrow into one five then six then one six'),
        { type: 'SHOOT', rooms: [15, 6, 16] }
    );
    // Caps at 5 rooms
    assert.deepEqual(
        CommandParser.parse('shoot 1 2 3 4 5 6 7'),
        { type: 'SHOOT', rooms: [1, 2, 3, 4, 5] }
    );

    // Context-aware bare numbers
    assert.deepEqual(CommandParser.parse('12', { waitingFor: 'move_room' }), { type: 'MOVE', room: 12 });
    assert.deepEqual(CommandParser.parse('12', { waitingFor: 'shoot_rooms' }), { type: 'SHOOT', rooms: [12] });
    assert.deepEqual(CommandParser.parse('12 13', { waitingFor: 'action' }), { type: 'SHOOT', rooms: [12, 13] });
});
