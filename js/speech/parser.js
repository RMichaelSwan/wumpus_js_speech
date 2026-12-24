/**
 * Speech & Text Command Parser for Hunt the Wumpus
 */

const NUMBER_WORDS = {
    'one': 1, 'won': 1,
    'two': 2, 'too': 2, 'tu': 2,
    'three': 3, 'tree': 3, 'free': 3,
    'four': 4, 'fore': 4,
    'five': 5,
    'six': 6,
    'seven': 7,
    'eight': 8, 'ate': 8,
    'nine': 9, 'niner': 9, 'nein': 9,
    'ten': 10, 'tin': 10,
    'eleven': 11,
    'twelve': 12,
    'thirteen': 13,
    'fourteen': 14,
    'fifteen': 15,
    'sixteen': 16,
    'seventeen': 17,
    'eighteen': 18,
    'nineteen': 19,
    'twenty': 20
};

export class CommandParser {
    /**
     * Parse raw speech or typed text into a structured game command
     * @param {string} rawInput
     * @param {object} context - current prompt state (e.g. { waitingFor: 'action' | 'move_room' | 'shoot_rooms' })
     */
    static parse(rawInput, context = {}) {
        if (!rawInput || typeof rawInput !== 'string') return null;

        // Normalize: lowercase, strip all punctuation except spaces
        const cleaned = rawInput
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        if (!cleaned) return null;

        // Direct single-word commands
        if (cleaned === 'm' || cleaned === 'move') {
            return { type: 'SELECT_MOVE' };
        }
        if (cleaned === 's' || cleaned === 'shoot' || cleaned === 'fire') {
            return { type: 'SELECT_SHOOT' };
        }
        if (cleaned === 'y' || cleaned === 'yes') {
            return { type: 'YES' };
        }
        if (cleaned === 'n' || cleaned === 'no') {
            return { type: 'NO' };
        }
        if (cleaned === 'help') {
            return { type: 'HELP' };
        }
        if (cleaned === 'restart' || cleaned === 'new game' || cleaned === 'new') {
            return { type: 'RESTART' };
        }

        // Strip prepositions/filler words so "move to ten" doesn't treat "to" as 2
        const hasMoveIntent = /\b(move|go|walk|travel|head)\b/.test(cleaned);
        const hasShootIntent = /\b(shoot|fire|aim|arrow)\b/.test(cleaned);

        const extractedNumbers = CommandParser.extractNumbers(cleaned);

        // Full move phrase (e.g. "move to ten", "go to room 14", "okay move 10")
        if (hasMoveIntent && !hasShootIntent) {
            if (extractedNumbers.length > 0) {
                return { type: 'MOVE', room: extractedNumbers[0] };
            }
            return { type: 'SELECT_MOVE' };
        }

        // Full shoot phrase (e.g. "shoot 15, 6, 16", "fire into room ten")
        if (hasShootIntent) {
            if (extractedNumbers.length > 0) {
                return { type: 'SHOOT', rooms: extractedNumbers.slice(0, 5) };
            }
            return { type: 'SELECT_SHOOT' };
        }

        // Contextual input when waiting for specific prompt
        if (context.waitingFor === 'move_room' && extractedNumbers.length > 0) {
            return { type: 'MOVE', room: extractedNumbers[0] };
        }
        if (context.waitingFor === 'shoot_rooms' && extractedNumbers.length > 0) {
            return { type: 'SHOOT', rooms: extractedNumbers.slice(0, 5) };
        }

        // Bare number(s) (e.g. "ten", "14", "15 6 16")
        if (extractedNumbers.length === 1) {
            if (context.waitingFor === 'shoot_rooms') {
                return { type: 'SHOOT', rooms: [extractedNumbers[0]] };
            }
            return { type: 'MOVE', room: extractedNumbers[0] };
        }

        if (extractedNumbers.length > 1) {
            return { type: 'SHOOT', rooms: extractedNumbers.slice(0, 5) };
        }

        return { type: 'UNKNOWN', raw: rawInput };
    }

    /**
     * Extract integer room values (1..20) from digits or spoken English words
     */
    static extractNumbers(text) {
        const sanitized = text
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            // Strip common prepositions followed by room/number so "to 10" or "for ten" aren't misread as 2/4
            .replace(/\b(to|into|for|at|from|room|number|the|a|an|and|then)\b/g, ' ');
        const tokens = sanitized.split(/\s+/).filter(Boolean);
        const numbers = [];

        for (let i = 0; i < tokens.length; i++) {
            const token = tokens[i];
            if (/^\d+$/.test(token)) {
                const num = parseInt(token, 10);
                // If user said "one zero" / "1 0" separately and next token is single digit 0..9, keep simple 1..20
                if (num >= 1 && num <= 20) {
                    numbers.push(num);
                }
            } else if (NUMBER_WORDS[token] !== undefined) {
                const num = NUMBER_WORDS[token];
                if (num >= 1 && num <= 20) {
                    numbers.push(num);
                }
            }
        }

        return numbers;
    }
}
