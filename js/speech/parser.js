/**
 * Permissive Speech & Text Command Parser for Hunt the Wumpus
 */

const NUMBER_WORDS = {
    'zero': 0, 'oh': 0,
    'one': 1, 'won': 1,
    'two': 2, 'too': 2, 'tu': 2,
    'three': 3, 'tree': 3, 'free': 3,
    'four': 4, 'fore': 4, 'floor': 4,
    'five': 5, 'hive': 5,
    'six': 6, 'sex': 6, 'sicks': 6, 'sick': 6, 'fix': 6,
    'seven': 7,
    'eight': 8, 'ate': 8, 'aid': 8,
    'nine': 9, 'niner': 9, 'nein': 9, 'mine': 9,
    'ten': 10, 'tin': 10, 'then': 10, 'tan': 10,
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

        // Direct short commands
        if (cleaned === 'm' || cleaned === 'move') {
            return { type: 'SELECT_MOVE' };
        }
        if (cleaned === 's' || cleaned === 'shoot' || cleaned === 'fire') {
            return { type: 'SELECT_SHOOT' };
        }
        if (cleaned === 'y' || cleaned === 'yes' || cleaned === 'yeah' || cleaned === 'yep') {
            return { type: 'YES' };
        }
        if (cleaned === 'n' || cleaned === 'no' || cleaned === 'nope') {
            return { type: 'NO' };
        }
        if (/\b(help|instructions|rules)\b/.test(cleaned)) {
            return { type: 'HELP' };
        }
        if (/\b(restart|reset|new game|start over|play again)\b/.test(cleaned) || cleaned === 'new') {
            return { type: 'RESTART' };
        }

        // Permissive intent matching (allows filler phrases like "can you move over to room six please")
        const hasMoveIntent = /\b(move|moving|go|going|walk|walking|head|travel|step|enter|visit|goto)\b/.test(cleaned);
        const hasShootIntent = /\b(shoot|shooting|fire|firing|aim|aiming|arrow|arrows|launch|hit|attack|kill)\b/.test(cleaned);

        const extractedNumbers = CommandParser.extractNumbers(cleaned);

        // Move phrase (e.g. "move to six", "go over to room 10", "move tan", "move to" -> 2)
        if (hasMoveIntent && !hasShootIntent) {
            if (extractedNumbers.length > 0) {
                return { type: 'MOVE', room: extractedNumbers[0] };
            }
            // If user said just "move to" / "go to" (homophone for "two") with no following number, move to room 2
            if (/\b(move|moving|go|going|walk|head|travel|step|enter|visit)\s+to$/.test(cleaned)) {
                return { type: 'MOVE', room: 2 };
            }
            return { type: 'SELECT_MOVE' };
        }

        // Shoot phrase (e.g. "shoot 15, 6, 16", "fire at six", "aim arrow at ten")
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

        // Bare number(s) (e.g. "six", "ten", "14", "15 6 16")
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
     * Extract integer room values (1..20) from digits, spoken words, or digit pairs like "one zero" -> 10
     */
    static extractNumbers(text) {
        const sanitized = text
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            // Remove common prepositions and filler words so "move to six" / "shoot at ten" / "go for 5" work cleanly
            .replace(/\b(to|into|toward|towards|over|for|at|from|in|on|of|by|room|rooms|number|num|the|a|an|and|then|please|let|s|we|can|you|i|want|would|like|just|now|okay|ok|um|uh)\b/g, ' ');
        const tokens = sanitized.split(/\s+/).filter(Boolean);

        // First convert each token to a raw numeric value (0..20) if recognized
        const rawNums = [];
        for (const token of tokens) {
            if (/^\d+$/.test(token)) {
                rawNums.push(parseInt(token, 10));
            } else if (NUMBER_WORDS[token] !== undefined) {
                rawNums.push(NUMBER_WORDS[token]);
            }
        }

        // Combine spoken two-digit pairs like "one zero" -> 10, "one six" -> 16, "two zero" -> 20
        // Only when the first digit is 1 or 2 and combined value is in [10, 20]
        const numbers = [];
        for (let i = 0; i < rawNums.length; i++) {
            const cur = rawNums[i];
            const next = i + 1 < rawNums.length ? rawNums[i + 1] : null;
            if ((cur === 1 || cur === 2) && next !== null && next >= 0 && next <= 9) {
                const combined = cur * 10 + next;
                if (combined >= 10 && combined <= 20) {
                    numbers.push(combined);
                    i++;
                    continue;
                }
            }
            if (cur >= 1 && cur <= 20) {
                numbers.push(cur);
            }
        }

        return numbers;
    }
}
