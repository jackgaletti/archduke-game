import type { Movement, View } from '../shared/protocol';

type Discard = { cardId?: string; value: number };

// A draw consumes the actual top discard. Replacing a hand card sends the
// displaced occupant out in the following discard movement. These relations
// are public even in snapshots that omit physical card IDs.
export function previousFlights(movements: Iterable<Movement>) {
 const previous = new Map<string, (string | undefined)[]>();
 const byCard = new Map<string, string>();
 const at = new Map<string, string>();
 const pile: string[] = [];
 let displaced: { at: string; arrival?: string } | undefined;
 for (const m of movements) {
  if (m.from === m.to || m.kind === 'call') continue;
  const from = m.from === 'discard' ? pile.pop() : at.get(m.from);
  const outgoing = m.kind === 'discard' && displaced?.at === m.from ? displaced.arrival : from;
  const other = at.get(m.to);
  const dependencies = [m.cardId ? byCard.get(m.cardId) ?? outgoing : outgoing];
  if (m.kind === 'swap') {
   dependencies.push(m.returnCardId ? byCard.get(m.returnCardId) ?? other : other);
   at.set(m.from, m.id);
  }
  previous.set(m.id, dependencies);
  displaced = m.kind === 'replace' ? { at: m.to, arrival: other } : undefined;
  if (m.to === 'discard') pile.push(m.id);
  else at.set(m.to, m.id);
  if (m.cardId) byCard.set(m.cardId, m.id);
  if (m.returnCardId) byCard.set(m.returnCardId, m.id);
 }
 return previous;
}

// The discard is a stack. A later draw can take a still-flying card off the top.
// Older snapshots describe what was underneath each arrival, without card IDs.
function discardUnderFlights(movements: Movement[], moving: Set<string>, top?: Discard) {
 let visible = top;
 let drawn = 0;
 for (let i = movements.length - 1; i >= 0; i--) {
  const m = movements[i];
  if (m.from === 'discard') {
   drawn++;
  } else if (m.to === 'discard') {
   if (drawn) {
    drawn--;
   } else if (moving.has(m.id)) {
    visible = m.under === undefined ? undefined : { value: m.under };
   } else {
    break;
   }
  }
 }
 return visible;
}

export function cardDestinations(view: Pick<View, 'discard' | 'discardLayers'>, movements: Movement[], traveling: Movement[]) {
 const moving = new Set(traveling.map(m => m.id));
 const cards = new Set<string>();
 const untagged = new Set<string>();
 function arrival(endpoint: string, movement: Movement, cardId?: string) {
  if (moving.has(movement.id) && cardId) cards.add(cardId);
  // A newer arrival at the same endpoint takes ownership even if an earlier
  // animation is still completing. No card values serve as identities.
  if (moving.has(movement.id) && !cardId) untagged.add(endpoint);
  else untagged.delete(endpoint);
 }
 for (const m of movements) {
  if (m.from === m.to) continue;
  arrival(m.to, m, m.cardId);
  if (m.kind === 'swap') arrival(m.from, m, m.returnCardId);
 }
 const inFlight = (endpoint: string, cardId?: string) =>
  (cardId !== undefined && cards.has(cardId)) || untagged.has(endpoint) || undefined;

 let discard = view.discardLayers?.find(layer => !layer.cardId || !cards.has(layer.cardId));
 if (view.discard === undefined) {
  discard = undefined;
 } else if (!discard || traveling.some(m => m.to === 'discard' && !m.cardId)) {
  discard = discardUnderFlights(movements, moving, view.discardLayers?.[0] ?? { value: view.discard });
 }
 return { inFlight, discard };
}
