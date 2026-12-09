import type { Movement } from './protocol.js';

// The turn-ending discard lands after its full flight, including its 120 ms landing tail.
export function travelEnd(m:Movement){return (m.travelAt??m.start)+(m.end-m.start)+(m.kind==='discard'?120:0);}
