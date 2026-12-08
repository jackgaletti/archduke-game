import { useLayoutEffect, useReducer, useRef, type RefObject } from 'react';
import { travelEnd } from '../shared/card-travel';
import { previousFlights } from './card-destinations';
import type { InvalidMatch, Movement } from '../shared/protocol';
import artwork from '../shared/artwork.json';
const art=(value:number|'back')=>artwork[String(value) as keyof typeof artwork].url;
export function CardFace({value}:{value?:number}){
 return <span className={`card-face ${value===undefined?'':'face-up'}`} aria-hidden="true"><span className="card-back"><img draggable="false" src={art('back')} alt="Face-down card"/></span><span className="card-front">{value!==undefined&&<img draggable="false" src={art(value)} alt={`Card ${value}`}/>}</span></span>;
}
type Flight={node?:HTMLElement;animations:Animation[];movement:Movement;paused:boolean;destination?:HTMLElement;from?:DOMRect;to?:DOMRect};

type TravelHistory = {
 scope: string;
 recent: Map<string, Movement>;
 settled: Set<string>;
 waiting: Set<string>;
 delays: Map<string, number>;
};

function unfinished(animation: Animation) {
 if (animation.playState === 'running') return true;
 return animation.playState === 'paused'
  && Number(animation.currentTime) < Number(animation.effect?.getComputedTiming().endTime);
}

export function useCardTravel(movements: Movement[], now: number, scope: string) {
 const flights = useRef(new Map<string, Flight>());
 const [, onLanding] = useReducer((n: number) => n + 1, 0);
 const history = useRef<TravelHistory>(undefined);
 // Settle reconnect snapshots. A round beginning on the mounted table plays its fresh deal.
 if (!history.current || history.current.scope !== scope) {
  const settled = new Set(history.current ? [] : movements.map(m => m.id));
  history.current = { scope, recent: new Map(), settled, waiting: new Set(), delays: new Map() };
 }
 const { recent, settled, waiting, delays } = history.current;
 const received = new Set(movements.map(m => m.id));
 for (const m of movements) recent.set(m.id, m);

 const playing = new Set<string>();
 for (const flight of flights.current.values()) {
  if (flight.animations.some(unfinished)) playing.add(flight.movement.id);
 }
 const previous = previousFlights(recent.values());
 const pending = new Set<string>();
 const traveling: Movement[] = [], ready: Movement[] = [];
 for (const [id, m] of recent) {
  const blocked = previous.get(id)?.some(prior => prior !== undefined && pending.has(prior));
  const start = m.travelAt ?? m.start;
  if (blocked) waiting.add(id);
  // A card that landed late starts its next leg from the landing point.
  else if (waiting.delete(id)) delays.set(id, Math.max(0, now - start));

  const delay = delays.get(id) ?? 0;
  const end = travelEnd(m);
  // A delayed leg gets a chance to mount. Once mounted, its own animation
  // determines landing even if the server clock is paused at the last update.
  if (!blocked && end <= now && !playing.has(id) && (flights.current.has(id) || end + delay <= now)) {
   settled.add(id);
  }
  if (!settled.has(id)) {
   pending.add(id);
   traveling.push(m);
   if (!blocked) ready.push(delay ? { ...m, travelAt: start + delay } : m);
  } else if (!received.has(id) && !pending.size) {
   // Later pile operations are needed until the earliest local flight lands,
   // even if the server has retired those events from its latest snapshot.
   recent.delete(id);
   settled.delete(id);
   delays.delete(id);
  }
 }
 return { flights, onLanding, traveling, ready, movements: [...recent.values()] };
}
function path(from:DOMRect,to:DOMRect){
 return [{transform:'translate(0px,0px) scale(1,1)'},{transform:`translate(${to.x-from.x}px,${to.y-from.y}px) scale(${to.width/from.width},${to.height/from.height})`}];
}
export function CardMotion({flights,onLanding,movements,invalidEvents,clockNow,paused,reduced,scope}:{flights:RefObject<Map<string,Flight>>;onLanding:()=>void;movements:Movement[];invalidEvents:InvalidMatch[];reduced:boolean;clockNow:number;paused:boolean;scope:string}){
 const layer=useRef<HTMLDivElement>(null);const currentScope=useRef(scope),wasReduced=useRef(reduced);
 useLayoutEffect(()=>{
  const release=(id:string)=>{const flight=flights.current.get(id);if(!flight)return;for(const animation of flight.animations)animation.cancel();flight.node?.remove();flights.current.delete(id);};
  if(currentScope.current!==scope||wasReduced.current!==reduced){wasReduced.current=reduced;for(const id of flights.current.keys())release(id);currentScope.current=scope;}
  const live=new Map(movements.map(m=>[m.id,m]));
  for(const [id,flight] of flights.current){
   const m=live.get(flight.movement.id);
   if(!m){release(id);continue;}
   // Reflow or resize can move a destination during transit. Retarget the same
   // transform animation, retaining its original easing, clock and finish time.
   if(flight.destination&&flight.from&&flight.to){
    const b=flight.destination.getBoundingClientRect(),old=flight.to;
    if(b.x!==old.x||b.y!==old.y||b.width!==old.width||b.height!==old.height){
     (flight.animations[0].effect as KeyframeEffect).setKeyframes(path(flight.from,b));flight.to=b;
    }
   }
   if(flight.paused!==paused||flight.movement.start!==m.start){
    for(const animation of flight.animations){animation.currentTime=clockNow-(m.travelAt??m.start);if(paused)animation.pause();else animation.play();}
    flight.paused=paused;flight.movement=m;
   }
  }
  for(const m of movements){
   const start=m.travelAt??m.start;

   const from=document.querySelector<HTMLElement>(`[data-endpoint="${m.from}"]`),to=document.querySelector<HTMLElement>(`[data-endpoint="${m.to}"]`);if(!from||!to)continue;
   const duration=m.end-m.start+(m.kind==='discard'?120:0);const options:KeyframeAnimationOptions={duration,easing:'cubic-bezier(.25,.1,.25,1)',fill:'both'};
   function register(id:string,flight:Flight){flights.current.set(id,flight);for(const a of flight.animations){a.onfinish=onLanding;a.currentTime=clockNow-start;if(paused)a.pause();}}
   if(reduced||m.from===m.to){
    if(flights.current.has(m.id)||start>clockNow)continue;
    // A static endpoint cue retains the same server timeline without spatial motion.
    const animation=to.animate([{outlineColor:'#1b1e4366',outlineStyle:'solid',outlineWidth:'2px',outlineOffset:'-2px'},{outlineColor:'#1b1e4366',outlineStyle:'solid',outlineWidth:'2px',outlineOffset:'-2px'}],options);
    register(m.id,{animations:[animation],movement:m,paused});continue;
   }
   function fly(source:HTMLElement,destination:HTMLElement,id:string,cardId?:string){
    if(start>clockNow&&cardId){
     const showingPenalty=invalidEvents.some(e=>e.penalty.cardId===cardId&&clockNow<e.end||
      e.attempted.cardId===cardId&&e.start<=clockNow&&clockNow<e.flightAt);
     // A queued reveal takes over the waiting source card for its own interval.
     if(showingPenalty){release(id);return;}
    }
    if(flights.current.has(id))return;
    const a=source.getBoundingClientRect(),b=destination.getBoundingClientRect();const node=document.createElement('span');node.className='flying-card';node.dataset.motion=m.kind;node.dataset.motionId=m.id;if(cardId)node.dataset.movingCard=cardId;node.dataset.from=source.dataset.endpoint;node.dataset.to=destination.dataset.endpoint;
    node.style.cssText=`left:${a.x}px;top:${a.y}px;width:${a.width}px;height:${a.height}px`;
    const flip=document.createElement('span');flip.className='card-face';const back=document.createElement('span');back.className='card-back';const front=document.createElement('span');front.className='card-front';
    for(const [el,value] of [[back,'back'],[front,m.value??'back']] as const){const img=document.createElement('img');img.src=art(value);img.alt='';el.append(img);}flip.append(back,front);node.append(flip);layer.current?.append(node);
    const publicFace=m.value!==undefined;const fromFace=publicFace&&(m.kind==='replace'||m.kind==='draw'&&m.from==='discard'||m.kind==='discard'&&m.from.startsWith('held:'));
    const toFace=publicFace&&m.kind!=='replace';
    const move=node.animate(path(a,b),options);
    const turn=flip.animate([{transform:`rotateY(${fromFace?180:0}deg)`},{transform:`rotateY(${toFace?180:0}deg)`}],options);
    register(id,{node,animations:[move,turn],movement:m,paused,destination,from:a,to:b});
   }
   fly(from,to,m.id,m.cardId);if(m.kind==='swap')fly(to,from,`${m.id}:return`,m.returnCardId);

  }
 },[movements,invalidEvents,clockNow,paused,reduced,scope]);
 useLayoutEffect(()=>{const active=flights.current;return()=>{for(const f of active.values()){f.animations.forEach(a=>a.cancel());f.node?.remove();}active.clear();};},[]);
 return <div ref={layer} className="animation-overlay" aria-hidden="true"/>;
}
