import type { Movement } from './protocol.js';

// Cosmetic chaining never delays a room command. Discards have an existing 120ms landing tail.
export function travelEnd(m:Movement){return (m.travelAt??m.start)+(m.end-m.start)+(m.kind==='discard'?120:0);}
