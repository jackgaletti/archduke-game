import { describe, expect, it } from 'vitest';
import { Rooms } from '../src/server/rooms';
import { MemoryStore, type RecordData } from '../src/server/store';
import { config } from '../src/server/config';
import { project } from '../src/engine/engine';
import { assertCards, deck, type Dependencies } from '../src/engine/model';

async function fixture(){
 let now=10000;
 const d:Dependencies={now:()=>now,randomInt:n=>n-1,motion:500,delay:1000,peek:3000,grace:60000,restart:1000};
 class Saved extends MemoryStore{data?:RecordData;override save(data:RecordData){this.data=structuredClone(data);}override load(){return this.data?[structuredClone(this.data)]:[];}}
 const store=new Saved(),rooms=new Rooms(store,config({}),d),host=await rooms.create('Ada',crypto.randomUUID()),room=host.room;
 const guest=await rooms.join(room,'Bea',crypto.randomUUID()),ids=[host.seat,guest.seat];for(const id of ids)await rooms.connect(room,id,id);
 const s=()=>room.data.state,v=(i=0)=>project(s(),d,ids[i]);
 const command=(action:object)=>({id:crypto.randomUUID(),game:s().game,round:s().round,...action});
 const send=(i:number,action:object)=>rooms.command(room,ids[i],ids[i],command(action));
 const advance=async(ms:number)=>{now+=ms;await rooms.timers();};
 const waiting=async(round:number)=>rooms.transaction(room,({state:s})=>{s.game=1;s.round=round;s.betweenRounds=true;s.deck=deck();s.players.forEach(p=>{p.ready=false;p.slots=[];});s.history=Array.from({length:round},()=>ids.map((player,i)=>({player,sum:i+10,count:4,lowest:i+1,place:i+1,tie:''})));s.seq++;});
 const playing=async(top=7)=>rooms.transaction(room,({state:s})=>{const cards=deck(),take=(value:number)=>cards.splice(cards.findIndex(c=>c.value===value),1)[0];s.players.forEach((p,i)=>{p.slots=(i===0?[top,top,2]:[3,4]).map((value,index)=>({rev:1,card:take(value),row:index%2,column:Math.floor(index/2)}));});s.discard=[take(top)];s.deck=cards;s.game=1;s.round=1;s.phase='INTER_TURN';s.window='window';s.open=true;s.next=ids[1];s.seq++;});
 const target=(i:number,index=0)=>({player:ids[i],slot:index,rev:s().players[i].slots[index].rev});
 const draw=(source='draw')=>({type:'draw',source,turn:s().turn,window:s().window});
 return {rooms,room,store,d,ids,s,v,send,command,advance,waiting,playing,target,draw};
}

describe('dealing from readiness',()=>{
 for(const previous of [1,2,3])it(`deals round ${previous+1} once on the last Ready, with normal deal motion`,async()=>{
  const f=await fixture();await f.waiting(previous);await f.send(0,{type:'ready',ready:true});
  expect(f.s().players.every(p=>p.slots.length===0)).toBe(true);
  const ready=f.command({type:'ready',ready:true});
  const send=()=>f.rooms.command(f.room,f.ids[1],f.ids[1],ready);
  const results=await Promise.all([send(),send()]);expect(results[0].ok).toBe(true);expect(results[1]).toEqual(results[0]);
  expect(f.s().round).toBe(previous+1);expect(f.s().phase).toBe('INITIAL_PEEK');
  const moves=f.s().movements;expect(moves).toHaveLength(8);expect(moves[0].start).toBe(f.d.now());
  expect(moves.every(m=>m.end-m.start===500)).toBe(true);expect(moves.slice(0,4).map(m=>m.start-f.d.now())).toEqual([0,40,80,120]);assertCards(f.s());
 });
 it('deals round one only on host Start, and Exit invalidates old actions',async()=>{
  const f=await fixture();for(const i of [0,1])await f.send(i,{type:'ready',ready:true});
  expect(f.s().phase).toBe('LOBBY');const start=f.command({type:'start'});
  await f.rooms.command(f.room,f.ids[0],f.ids[0],start);expect(f.s().phase).toBe('INITIAL_PEEK');
  const old=f.command({type:'flipInitial'});await f.send(0,{type:'abort'});
  expect((await f.rooms.command(f.room,f.ids[0],f.ids[0],old)).code).toBe('STALE');
  expect(f.s().movements).toEqual([]);
 });
 it('restores an older dealt room with a manual Flip and no expired countdown',async()=>{
  const f=await fixture();for(const i of [0,1])await f.send(i,{type:'ready',ready:true});
  await f.send(0,{type:'start'});await f.advance(3000);
  await f.rooms.transaction(f.room,({state:s})=>{
   s.roundStartsAt=f.d.now();s.initialPeek={revealAt:s.visualUntil,hideAt:s.visualUntil+2360,finishAt:s.visualUntil+2720,stage:0};
  });
  const restored=new Rooms(f.store,config({}),f.d),room=restored.rooms.get(f.s().room)!;
  for(const id of f.ids)await restored.connect(room,id,id);
  const view=project(room.data.state,f.d,f.ids[0]);expect(view.phase).toBe('INITIAL_PEEK');
  expect(view.manualInitialFlip).toBe(true);expect(view.roundStartsAt).toBeUndefined();expect(view.initialPeek).toBeUndefined();
 });
 it('restores an older bottom pair and a partially used hand with their remaining time',async()=>{
  const f=await fixture();for(const i of [0,1])await f.send(i,{type:'ready',ready:true});
  await f.send(0,{type:'start'});await f.advance(700);
  await f.send(0,{type:'flipInitial'});
  await f.advance(900);
  await f.send(1,{type:'peekInitial',target:f.target(1,2)});
  await f.rooms.transaction(f.room,({state:s})=>{
   const host=s.players[0],{revealAt,hideAt,finishAt}=host.openingFlips![0];
   host.initialFlip={revealAt,hideAt,finishAt};delete host.openingFlips;
  });
  const restored=new Rooms(f.store,config({}),f.d),room=restored.rooms.get(f.s().room)!;
  for(const id of f.ids)await restored.connect(room,id,id);
  const view=(i:number)=>project(room.data.state,f.d,f.ids[i]);
  expect(view(0).openingFlips?.map(flip=>flip.slot)).toEqual([1,3]);
  expect(view(1).openingFlips?.map(flip=>flip.slot)).toEqual([2]);
  expect(view(0).openingFlips![0].finishAt-view(0).restartAt).toBe(1820);
  expect(view(1).openingFlips![0].finishAt-view(1).restartAt).toBe(2720);
  await f.advance(f.d.restart+2720);await restored.timers();
  expect(view(1).players[1].initialViewed).toEqual([2]);
  expect(view(1).players[1].peeked).toBe(false);
  expect(view(0).players[0].peeked).toBe(true);
 });
 it('deals an older saved countdown once everyone reconnects, without its former wait',async()=>{
  const f=await fixture();await f.waiting(2);
  await f.rooms.transaction(f.room,({state:s})=>{s.roundStartsAt=f.d.now()+3000;s.players.forEach(p=>p.ready=true);});
  const restored=new Rooms(f.store,config({}),f.d),room=restored.rooms.get(f.s().room)!;
  await restored.connect(room,f.ids[0],f.ids[0]);await restored.timers();expect(room.data.state.movements).toHaveLength(0);
  await restored.connect(room,f.ids[1],f.ids[1]);await f.advance(f.d.restart);await restored.timers();
  expect(room.data.state.round).toBe(3);expect(room.data.state.phase).toBe('INITIAL_PEEK');expect(room.data.state.roundStartsAt).toBeUndefined();
 });
});

describe('serialized draw-versus-match race',()=>{
 for(const source of ['draw','discard'])for(const first of ['match','draw'])it(`${first} first against ${source}: one atomic result per action, all clients converge`,async()=>{
  const f=await fixture();await f.playing();const frames:ReturnType<typeof f.v>[][]=[];f.room.publish=make=>frames.push(f.ids.map(make));
  const match=f.command({type:'match',window:f.s().window,slots:[f.target(0,0),f.target(0,1)]}),draw=f.command(f.draw(source));const a=()=>f.rooms.command(f.room,f.ids[0],f.ids[0],match),b=()=>f.rooms.command(f.room,f.ids[1],f.ids[1],draw);
  const replies=await Promise.all(first==='match'?[a(),b()]:[b(),a()]);expect(replies.every(r=>r.ok)).toBe(true);expect(replies[1].seq).toBe(replies[0].seq+1);expect(f.s().open).toBe(false);expect(f.s().phase).toBe('HOLDING_DRAWN_CARD');
  const matchReply=first==='match'?replies[0]:replies[1];expect(matchReply.results).toEqual(first==='match'?['matched','matched']:['late','late']);expect(f.s().players[0].slots.filter(s=>s.card)).toHaveLength(first==='match'?1:5);
  const before=structuredClone(f.s());expect(await a()).toEqual(matchReply);expect(await b()).toEqual(first==='match'?replies[1]:replies[0]);expect(f.s()).toEqual(before);
  expect(frames.every(frame=>frame.every(v=>v.seq===frame[0].seq&&v.window===frame[0].window&&v.turn===frame[0].turn&&v.game===frame[0].game&&v.room===frame[0].room))).toBe(true);expect(frames.slice(0,2).map(frame=>frame[0].seq)).toEqual(replies.map(r=>r.seq));assertCards(f.s());
 });
 for(const mobile of [false,true])for(const source of ['draw','discard'])it(`enforces the next ${mobile?'mobile':'desktop'} player's post-landing wait for the ${source} pile`,async()=>{
  const f=await fixture();await f.playing();
  await f.rooms.connect(f.room,f.ids[0],f.ids[0],{mobileDevice:mobile,reportsDiscardLanding:false});
  await f.rooms.connect(f.room,f.ids[1],f.ids[1],{mobileDevice:!mobile,reportsDiscardLanding:false});
  await f.send(1,f.draw());await f.advance(f.s().visualUntil-f.d.now());
  await f.send(1,{type:'resolveDraw',turn:f.s().turn});
  const landedAt=f.d.now()+f.d.motion+120,wait=mobile?1500:1000;
  expect(f.v().unlockAt).toBe(landedAt+wait);
  expect((await f.send(1,{type:'call',window:f.s().window,turn:f.s().turn})).ok).toBe(true);
  expect((await f.send(0,{type:'match',window:f.s().window,slots:[f.target(0,2)]})).code).toBe('PENALTY');
  await f.advance(landedAt+wait-1-f.d.now());
  expect((await f.send(0,f.draw(source))).code).toBe('EARLY');expect(f.s().open).toBe(true);
  await f.advance(1);expect((await f.send(0,f.draw(source))).ok).toBe(true);assertCards(f.s());
 });
 for(const mobile of [false,true])it(`requires the incoming player's landing confirmation even after the scheduled ${mobile?'mobile':'desktop'} wait expires`,async()=>{
  const f=await fixture();await f.playing();
  await f.rooms.connect(f.room,f.ids[0],f.ids[0],{mobileDevice:mobile,reportsDiscardLanding:true});
  await f.send(1,f.draw());await f.advance(f.d.motion);await f.send(1,{type:'resolveDraw',turn:f.s().turn});
  const movement=f.v(0).pendingDiscardLanding!;
  expect(movement).toBe(f.s().movements.at(-1)!.id);expect(f.v(1).pendingDiscardLanding).toBeUndefined();
  await f.advance(3000);
  for(const source of ['draw','discard'])expect((await f.send(0,f.draw(source))).code).toBe('EARLY');
  expect((await f.send(1,{type:'discardLanded',movement})).ok).toBe(false);
  expect((await f.send(0,{type:'discardLanded',movement:'old-flight'})).ok).toBe(false);
  expect((await f.send(0,{type:'discardLanded',movement})).ok).toBe(true);
  const deadline=f.d.now()+(mobile?1500:1000);expect(f.v().unlockAt).toBe(deadline);
  await f.advance(deadline-f.d.now()-1);
  expect((await f.send(0,{type:'discardLanded',movement})).ok).toBe(false);
  for(const source of ['draw','discard'])expect((await f.send(0,f.draw(source))).code).toBe('EARLY');
  await f.advance(1);expect((await f.send(0,f.draw('discard'))).ok).toBe(true);
 });
 it('keeps the scheduled minimum for an early landing confirmation',async()=>{
  const f=await fixture();await f.playing();await f.rooms.connect(f.room,f.ids[0],f.ids[0],{mobileDevice:true,reportsDiscardLanding:true});
  await f.send(1,f.draw());await f.advance(f.d.motion);await f.send(1,{type:'resolveDraw',turn:f.s().turn});
  const earliest=f.d.now()+f.d.motion+120+1500;
  expect((await f.send(0,{type:'discardLanded',movement:f.v().pendingDiscardLanding})).ok).toBe(true);
  expect(f.v().unlockAt).toBe(earliest);
  await f.advance(earliest-f.d.now()-1);expect((await f.send(0,f.draw())).code).toBe('EARLY');
  await f.advance(1);expect((await f.send(0,f.draw())).ok).toBe(true);
 });
 it('times a replacement from the outgoing card’s queued landing and rebases it on reconnect',async()=>{
  const f=await fixture();await f.playing();await f.send(1,f.draw('discard'));
  const target=f.target(1);await f.send(1,{type:'match',window:f.s().window,slots:[target]});
  await f.advance(f.d.motion);expect((await f.send(1,{type:'resolveDraw',turn:f.s().turn,target})).ok).toBe(true);
  const discard=f.s().movements.at(-1)!;
  expect(discard.travelAt).toBeGreaterThan(discard.start);
  const landedAt=discard.travelAt!+f.d.motion+120;
  expect(f.v().unlockAt).toBe(landedAt+1000);
  await f.rooms.disconnect(f.room,f.ids[0],f.ids[0]);await f.advance(3000);
  await f.rooms.connect(f.room,f.ids[0],f.ids[0],{mobileDevice:true,reportsDiscardLanding:false});
  expect(f.v().unlockAt).toBe(landedAt+1500+3000+f.d.restart);
 });
 it('restores the call during the remaining draw delay after a reconnect countdown',async()=>{
  const f=await fixture();await f.playing();
  await f.send(1,f.draw());await f.advance(f.s().visualUntil-f.d.now());
  await f.send(1,{type:'resolveDraw',turn:f.s().turn});await f.advance(100);
  await f.rooms.disconnect(f.room,f.ids[0],f.ids[0]);await f.advance(5000);
  let canCall=false;f.room.publish=view=>{canCall=view(f.ids[1]).canCallArchduke;};
  await f.rooms.connect(f.room,f.ids[0],f.ids[0]);expect(canCall).toBe(false);
  await f.advance(f.s().restartAt-f.d.now());expect(canCall).toBe(true);
  expect((await f.send(0,f.draw())).code).toBe('EARLY');
  expect((await f.send(1,{type:'call',window:f.s().window,turn:f.s().turn})).ok).toBe(true);
 });
 it('a rejected draw leaves the match opportunity open and retrying it keeps its original outcome',async()=>{
  const f=await fixture();await f.playing();
  await f.rooms.transaction(f.room,({state:s})=>{s.effects=[{id:'required',kind:1,actor:f.ids[0]}];});
  const cmd=f.command(f.draw('discard'));
  const draw=()=>f.rooms.command(f.room,f.ids[1],f.ids[1],cmd);
  const refused=await draw();expect(refused.code).toBe('WAIT');expect(f.s().open).toBe(true);
  await f.send(0,{type:'effect',effect:'required',skip:true});
  expect(await draw()).toEqual(refused);expect(f.s().held).toBeUndefined();
  expect((await f.send(0,{type:'match',window:f.s().window,slots:[f.target(0)]})).results).toEqual(['matched']);
 });
 it('obsolete windows and stale slots cannot act on a newer discard or multiply penalties',async()=>{
  const f=await fixture();await f.playing();const old=f.s().window,target=f.target(0);await f.send(1,f.draw());await f.advance(f.s().visualUntil-f.d.now());await f.send(1,{type:'resolveDraw',turn:f.s().turn});const before=structuredClone(f.s());expect((await f.send(0,{type:'match',window:old,slots:[target]})).code).toBe('STALE');expect({...f.s(),acks:before.acks}).toEqual(before);
  expect((await f.send(0,{type:'match',window:f.s().window,slots:[target,target]})).ok).toBe(false);expect((await f.send(0,{type:'match',window:f.s().window,slots:[{...target,rev:0}]})).code).toBe('STALE');expect({...f.s(),acks:before.acks}).toEqual(before);
 });
 for(const kind of [1,11,12])it(`keeps the ${kind} effect barrier, then permits drawing immediately after resolution`,async()=>{
  const f=await fixture();await f.playing(kind);await f.send(0,{type:'match',window:f.s().window,slots:[f.target(0)]});expect((await f.send(1,f.draw())).code).toBe('WAIT');await f.advance(f.s().visualUntil-f.d.now());expect((await f.send(0,{type:'effect',effect:f.s().effects[0].id,skip:true})).ok).toBe(true);expect((await f.send(1,f.draw())).ok).toBe(true);assertCards(f.s());
 });
});
