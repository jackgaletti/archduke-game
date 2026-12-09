import { afterEach, describe, expect, it } from 'vitest';
import { io, type Socket } from 'socket.io-client';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server/app.js';
import { config } from '../src/server/config.js';
import { MemoryStore, SQLiteStore } from '../src/server/store.js';
import type { View, Reply } from '../src/shared/protocol.js';
import { assertCards, deck } from '../src/engine/model.js';
const origin='http://localhost:3000';
const cfg=()=>config({PUBLIC_ORIGIN:origin,PORT:'0'});
const running:ReturnType<typeof createApp>[]=[];const sockets:Socket[]=[];const dirs:string[]=[];
afterEach(async()=>{sockets.splice(0).forEach(s=>s.disconnect());for(const s of running.splice(0))await s.close();for(const d of dirs.splice(0))rmSync(d,{recursive:true,force:true});});
async function server(store?:MemoryStore|SQLiteStore){const s=createApp(cfg(),store);running.push(s);await new Promise<void>((r,j)=>{s.http.once('error',j);s.http.listen(0,'127.0.0.1',r);});return {...s,url:`http://127.0.0.1:${(s.http.address() as AddressInfo).port}`};}
async function post(url:string,path:string,body:unknown,cookie=''){const response=await fetch(url+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({...body as object,id:crypto.randomUUID()})});const json=await response.json();return {status:response.status,json,cookie:response.headers.get('set-cookie')?.split(';')[0]??cookie};}
async function seat(url:string,room:string,cookie:string,headers:Record<string,string>={}){const socket=io(url,{transports:['websocket'],auth:{room},extraHeaders:{Origin:origin,Cookie:cookie,...headers},autoConnect:false,reconnection:false});sockets.push(socket);let view:View;socket.on('state',v=>view=v);await new Promise<void>((resolve,reject)=>{socket.once('state',()=>resolve());socket.once('connect_error',reject);socket.connect();});return {socket,get v(){return view!;},send:async(action:object,id=crypto.randomUUID()):Promise<Reply>=>await socket.timeout(4000).emitWithAck('command',{id,game:view!.game,round:view!.round,...action})};}
async function waitFor(predicate:()=>boolean){const until=Date.now()+5000;while(!predicate()){if(Date.now()>until)throw new Error('Condition timed out');await new Promise(r=>setTimeout(r,10));}}
async function game(s:Awaited<ReturnType<typeof server>>,count=2){const creator=await post(s.url,'/api/create',{name:'Host'});const room=creator.json.room as string;const a=await seat(s.url,room,creator.cookie);const seats=[a];const cookies=[creator.cookie];for(let i=1;i<count;i++){const joined=await post(s.url,'/api/join',{name:`Guest ${i}`,invite:a.v.invite});cookies.push(joined.cookie);seats.push(await seat(s.url,room,joined.cookie));}await waitFor(()=>a.v.players.length===count);return {room,seats,cookies};}
async function start(g:Awaited<ReturnType<typeof game>>){for(const p of g.seats)expect((await p.send({type:'ready',ready:true})).ok).toBe(true);if(g.seats[0].v.phase==='LOBBY')expect((await g.seats[0].send({type:'start'})).ok).toBe(true);await waitFor(()=>g.seats.every(p=>p.v.phase==='INITIAL_PEEK'&&Date.now()>=p.v.visualUntil));for(const p of g.seats)expect((await p.send({type:'flipInitial'})).ok).toBe(true);await waitFor(()=>g.seats.every(p=>p.v.open));}

describe('real HTTP and websocket boundary',()=>{
 it('requires origin, rejects invalid invites, isolates rooms and caps at six',async()=>{const s=await server();expect((await post(s.url,'/api/join',{name:'Guest',invite:'unknown'})).status).toBe(404);expect((await fetch(s.url+'/api/create',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status).toBe(403);const g=await game(s,6);expect((await post(s.url,'/api/join',{name:'Extra',invite:g.seats[0].v.invite})).status).toBe(400);const again=await post(s.url,'/api/join',{name:'Host',invite:g.seats[0].v.invite},g.cookies[0]);expect(again.status).toBe(200);expect(s.rooms.rooms.get(g.room)!.data.state.players).toHaveLength(6);const other=await game(s,2);expect(other.seats[0].v.room).not.toBe(g.room);expect((await fetch(s.url+`/api/room/${other.room}`,{headers:{Cookie:g.cookies[0]}})).status).toBe(403);expect((await fetch(s.url+`/api/room/${other.room}`,{headers:{Cookie:g.cookies[0].replace(`ad_${g.room}=`,`ad_${other.room}=`)}})).status).toBe(403);await start(g);expect(g.seats).toHaveLength(6);for(const p of g.seats)expect(p.v.players.flatMap(q=>q.slots).every(x=>x.value===undefined)).toBe(true);const samples=s.rooms.metrics.slice().sort((a,b)=>a-b);mkdirSync('artifacts',{recursive:true});writeFileSync('artifacts/transport-metrics.json',JSON.stringify({clients:6,samples:samples.length,p95ms:samples[Math.floor(samples.length*.95)],maxMs:samples.at(-1),runtime:process.version,platform:process.platform,arch:process.arch},null,2));console.log(`6-client queue + commit + fan-out p95: ${samples[Math.floor(samples.length*.95)].toFixed(2)} ms (${samples.length} transitions)`);});
 it('rejects actor forgery and obsolete scopes, deduplicates sent actions and reports status',async()=>{const s=await server();const g=await game(s);await start(g);const a=g.seats[0];const target={player:a.v.you,slot:0,rev:1};const id=crypto.randomUUID();const response=await a.send({type:'match',window:a.v.window,slots:[target]},id);expect(response.ok).toBe(true);const seq=a.v.seq;expect(await a.send({type:'match',window:a.v.window,slots:[target]},id)).toEqual(response);expect(a.v.seq).toBe(seq);expect(await a.socket.emitWithAck('actionStatus',id)).toEqual(response);expect((await a.send({type:'match',window:a.v.window,slots:[target],actor:g.seats[1].v.you})).code).toBe('MALFORMED');expect((await a.send({type:'match',round:99,window:a.v.window,slots:[target]})).code).toBe('STALE');assertCards(s.rooms.rooms.get(g.room)!.data.state);});
 it('recognizes phones and tablets when the controlling browser connects',async()=>{
  const s=await server(),g=await game(s),room=s.rooms.rooms.get(g.room)!;
  for(const [ua,mobile] of [['iPhone; CPU iPhone OS',true],['Linux; Android 14; Tablet',true],['Macintosh; Intel Mac OS X',false]] as const){
   await seat(s.url,g.room,g.cookies[0],{'User-Agent':ua});
   expect(room.data.state.players[0].client?.mobileDevice).toBe(mobile);
  }
  const response=await fetch(s.url+'/api/room/'+g.room,{headers:{Cookie:g.cookies[0],'Sec-CH-UA-Form-Factors':'"Tablet"'}});
  const hint=response.headers.get('set-cookie')!.split(';')[0];
  await seat(s.url,g.room,g.cookies[0]+'; '+hint);
  expect(room.data.state.players[0].client?.mobileDevice).toBe(true);
 });
 it('takes over a seat without duplicating it or pausing, then refresh resumes automatically',async()=>{const s=await server();const g=await game(s);await start(g);const old=g.seats[0];const replacement=await seat(s.url,g.room,g.cookies[0]);await waitFor(()=>!old.socket.connected);expect(replacement.v.players).toHaveLength(2);expect(replacement.v.you).toBe(old.v.you);expect(replacement.v.paused).toBeUndefined();replacement.socket.disconnect();await waitFor(()=>!!g.seats[1].v.paused);const reconnect=await seat(s.url,g.room,g.cookies[0]);await waitFor(()=>reconnect.v.paused===undefined&&g.seats[1].v.paused===undefined);expect(reconnect.v.players.flatMap(p=>p.slots).every(x=>x.value===undefined)).toBe(true);expect(reconnect.v.restartAt).toBeGreaterThan(reconnect.v.serverNow);});
 it('persists state and deduplication before ack and restores paused state in SQLite',async()=>{const dir=mkdtempSync(join(tmpdir(),'archduke-sqlite-'));dirs.push(dir);const s=await server(new SQLiteStore(dir));const g=await game(s);await start(g);const a=g.seats[0];const id=crypto.randomUUID();const action={type:'match',window:a.v.window,slots:[{player:a.v.you,slot:0,rev:1}]};const reply=await a.send(action,id);const saved=structuredClone(s.rooms.rooms.get(g.room)!.data.state);await s.close();// Remove underlying server by HTTP identity.
 const ix=running.findIndex(x=>x.http===s.http);if(ix>=0)running.splice(ix,1);
 const restarted=await server(new SQLiteStore(dir));const room=restarted.rooms.rooms.get(g.room)!;expect(room.data.state.paused).toBeDefined();expect(room.data.state.players.map(p=>p.slots)).toEqual(saved.players.map(p=>p.slots));expect(room.data.state.effects).toMatchObject(saved.effects.map(e=>({id:e.id,actor:e.actor,kind:e.kind})));const rejoined=await seat(restarted.url,g.room,g.cookies[0]);expect(await rejoined.send(action,id)).toEqual(reply);expect(rejoined.v.you).toBe(a.v.you);assertCards(room.data.state);});
 it('does not acknowledge or publish a failed persistence commit',async()=>{class FailingStore extends MemoryStore{fail=false;override save(){if(this.fail)throw new Error('disk failed');}}const store=new FailingStore();const s=await server(store);const g=await game(s);await start(g);const a=g.seats[0];const before=structuredClone(s.rooms.rooms.get(g.room)!.data.state);store.fail=true;const reply=await a.send({type:'match',window:a.v.window,slots:[{player:a.v.you,slot:0,rev:1}]});expect(reply.code).toBe('PERSISTENCE');expect(s.rooms.rooms.get(g.room)!.data.state).toEqual(before);store.fail=false;});
 it('shows memory room loss after process replacement',async()=>{const s=await server();const g=await game(s);const replacement=await server();const r=await fetch(replacement.url+`/api/room/${g.room}`,{headers:{Cookie:g.cookies[0]}});expect(r.status).toBe(404);expect((await r.json()).message).toBe('This game is no longer available');});
 it('jittered concurrent actions converge without replaying offline commands',async()=>{const s=await server();const g=await game(s,6);await start(g);const started=Date.now();const timings:{seat:number;injectedDelayMs:number;ackElapsedMs:number;seq:number}[]=[];const replies=await Promise.all(g.seats.map(async(p,i)=>{const injectedDelayMs=[35,0,22,9,48,16][i];await new Promise(r=>setTimeout(r,injectedDelayMs));const reply=await p.send({type:'match',window:p.v.window,slots:[{player:p.v.you,slot:0,rev:1}]});timings.push({seat:i,injectedDelayMs,ackElapsedMs:Date.now()-started,seq:reply.seq});return reply;}));mkdirSync('artifacts',{recursive:true});writeFileSync('artifacts/jitter-metrics.json',JSON.stringify(timings.sort((a,b)=>a.seq-b.seq),null,2));expect(replies.every(r=>r.ok)).toBe(true);const seq=s.rooms.rooms.get(g.room)!.data.state.seq;await waitFor(()=>g.seats.every(p=>p.v.seq===seq));const publicStates=g.seats.map(p=>({...p.v,you:'',acks:{}}));expect(publicStates.every(p=>JSON.stringify(p.players)===JSON.stringify(publicStates[0].players))).toBe(true);assertCards(s.rooms.rooms.get(g.room)!.data.state);});
});

describe('configuration',()=>{it('accepts name-only creation configuration and rejects unsafe timing/origin',()=>{expect(config({}).origin).toBe('http://localhost:5173');expect(config({NODE_ENV:'production',PUBLIC_ORIGIN:'https://archduke.example'}).production).toBe(true);for(const delay of ['0','-1','NaN',''])expect(()=>config({MATCH_DELAY_MS:delay})).toThrow(/MATCH_DELAY/);expect(()=>config({NODE_ENV:'production',PUBLIC_ORIGIN:origin})).toThrow(/HTTPS/);});});

describe('admission retries, expiration, and fail-closed lifecycle',()=>{
 it('deduplicates create and join even when the initial HTTP response/cookie was lost',async()=>{const s=await server();const createId=crypto.randomUUID();const request=async(path:string,body:object)=>{const r=await fetch(s.url+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});expect(r.status).toBe(200);return {body:await r.json(),cookie:r.headers.get('set-cookie')!.split(';')[0]};};const first=await request('/api/create',{id:createId,name:'Host'});const retry=await request('/api/create',{id:createId,name:'Host'});expect(retry.body.room).toBe(first.body.room);expect(s.rooms.rooms.size).toBe(1);const host=await seat(s.url,retry.body.room,retry.cookie);const joinId=crypto.randomUUID();await request('/api/join',{id:joinId,name:'Guest',invite:host.v.invite});const joined=await request('/api/join',{id:joinId,name:'Guest',invite:host.v.invite});await seat(s.url,joined.body.room,joined.cookie);expect(s.rooms.rooms.get(joined.body.room)!.data.state.players).toHaveLength(2);});
 it('expires abandoned and completed rooms and rejects zombie connections',async()=>{const s=await server();const g=await game(s);const room=s.rooms.rooms.get(g.room)!;room.data.state.phase='GAME_RESULTS';room.data.lastActive=s.rooms.deps.now()-1800001;await s.rooms.timers();expect(s.rooms.rooms.has(g.room)).toBe(true);
  for(const p of g.seats)p.socket.disconnect();await waitFor(()=>room.controllers.size===0);
  room.data.lastActive=s.rooms.deps.now()-1800001;await s.rooms.timers();expect(s.rooms.rooms.has(g.room)).toBe(false);await waitFor(()=>g.seats.every(p=>!p.socket.connected));expect((await fetch(s.url+`/api/room/${g.room}`,{headers:{Cookie:g.cookies[0]}})).status).toBe(404);});
 it('retries a failed disconnect commit and blocks new gameplay until it is durable',async()=>{class FailingStore extends MemoryStore{fail=false;override save(){if(this.fail)throw new Error('disk unavailable');}}const store=new FailingStore();const s=await server(store);const g=await game(s);await start(g);store.fail=true;g.seats[1].socket.disconnect();await waitFor(()=>s.rooms.rooms.get(g.room)!.pendingDisconnects.size===1);const reply=await g.seats[0].send({type:'match',window:g.seats[0].v.window,slots:[{player:g.seats[0].v.you,slot:0,rev:1}]});expect(reply.ok).toBe(false);store.fail=false;await s.rooms.timers();expect(s.rooms.rooms.get(g.room)!.pendingDisconnects.size).toBe(0);expect(s.rooms.rooms.get(g.room)!.data.state.paused).toBeDefined();});
});

it('SQLite recovery preserves a depleted-supply pause and its explicit redeal path',async()=>{const dir=mkdtempSync(join(tmpdir(),'archduke-depleted-'));dirs.push(dir);const first=await server(new SQLiteStore(dir));const g=await game(first);await start(g);const room=first.rooms.rooms.get(g.room)!;await first.rooms.transaction(room,data=>{data.state.paused={reason:'No cards available',since:first.rooms.deps.now(),graceUntil:first.rooms.deps.now()+60000};data.state.open=false;});await first.close();running.splice(running.findIndex(s=>s.http===first.http),1);const restored=await server(new SQLiteStore(dir));expect(restored.rooms.rooms.get(g.room)!.data.state.paused?.reason).toBe('No cards available');const a=await seat(restored.url,g.room,g.cookies[0]);await seat(restored.url,g.room,g.cookies[1]);expect((await a.send({type:'resume'})).ok).toBe(false);expect((await a.send({type:'redeal'})).ok).toBe(true);expect(a.v.phase).toBe('INITIAL_PEEK');expect(a.v.round).toBe(1);});

it('resolves private invitations without exposing state and preserves server-issued host identity',async()=>{
 const s=await server();const g=await game(s);const [host,guest]=g.seats;
 expect(host.v.host).toBe(host.v.you);expect(guest.v.you).not.toBe(host.v.you);
 const lookup=await fetch(s.url+`/api/invite/${host.v.invite}`);
 expect(await lookup.json()).toEqual({room:g.room,code:host.v.code,authenticated:false});
 expect(await (await fetch(s.url+`/api/invite/${host.v.code}`,{headers:{Cookie:g.cookies[1]}})).json()).toEqual({room:g.room,code:host.v.code,authenticated:true});
 expect((await fetch(s.url+'/api/invite/unknown')).status).toBe(404);
 expect((await post(s.url,'/api/join',{name:'Host',invite:host.v.invite,host:host.v.you})).status).toBe(400);
 const sameName=await post(s.url,'/api/join',{name:'Host',invite:'  '+host.v.code.toLowerCase()+'  '});expect(sameName.status).toBe(200);
 const third=await seat(s.url,g.room,sameName.cookie);expect(third.v.you).not.toBe(host.v.you);expect(third.v.host).toBe(host.v.you);
 expect((await third.send({type:'start'})).ok).toBe(false);expect((await guest.send({type:'start'})).ok).toBe(false);
 for(const p of [host,guest,third])expect((await p.send({type:'ready',ready:true})).ok).toBe(true);
 expect([host,guest,third].every(p=>p.v.lobby?.canStart)).toBe(true);expect((await host.send({type:'start'})).ok).toBe(true);await waitFor(()=>[host,guest,third].every(p=>p.v.phase==='INITIAL_PEEK'));
 const again=await post(s.url,'/api/join',{name:'Changed name',invite:host.v.invite},g.cookies[1]);expect(again.json.room).toBe(g.room);expect(s.rooms.rooms.get(g.room)!.data.state.players).toHaveLength(3);
 expect((await host.send({type:'start'})).ok).toBe(false);
});

it('limits repeated public admission requests',async()=>{
 const s=await server();for(let i=0;i<80;i++)expect((await post(s.url,'/api/join',{name:'Guest',invite:'unknown'})).status).toBe(404);
 expect((await post(s.url,'/api/create',{name:'Host'})).status).toBe(429);expect(s.rooms.rooms.size).toBe(0);
});

it('preserves every seat of an incompatible saved room while valid rooms continue working',async()=>{
 const {createState,newPlayer}=await import('../src/engine/model.js');const {verifier}=await import('../src/server/rooms.js');
 const old=createState('legacy-room','LEGACY','legacy-invite',newPlayer('old0','Old 0'));for(let i=1;i<7;i++)old.players.push(newPlayer(`old${i}`,`Old ${i}`));
 class LegacyStore extends MemoryStore{override load(){return [{state:old,sessions:{[verifier('legacy-credential')]:'old0'},lastActive:Date.now()}];}}
 const s=await server(new LegacyStore());const existing=await seat(s.url,old.room,'ad_legacy-room=legacy-credential');
 expect(existing.v.players).toHaveLength(7);expect(existing.v.incompatible).toContain('Seats are preserved');expect((await existing.send({type:'ready',ready:true})).code).toBe('INCOMPATIBLE_ROOM');
 expect((await post(s.url,'/api/join',{name:'Extra',invite:old.invite})).status).toBe(400);const valid=await game(s,2);expect(valid.seats[0].v.incompatible).toBeUndefined();await start(valid);expect(valid.seats[0].v.open).toBe(true);
});

it('deduplicates multi-card penalties while new intentional retries incur new penalties',async()=>{
 const s=await server();const g=await game(s);await start(g);const a=g.seats[0];const actual=s.rooms.rooms.get(g.room)!.data.state;const p=actual.players.find(p=>p.id===a.v.you)!;const top=actual.discard.at(-1)!.value;
 const slots=p.slots.map((slot,i)=>({slot,i})).filter(({slot})=>slot.card!.value!==top&&!([0,13].includes(top)&&[0,13].includes(slot.card!.value))).map(({slot,i})=>({player:p.id,slot:i,rev:slot.rev}));expect(slots.length).toBeGreaterThan(0);
 const before=p.slots.length,id=crypto.randomUUID(),action={type:'match',window:a.v.window,slots};const reply=await a.send(action,id);expect(reply.results).toEqual(slots.map(()=> 'wrong'));await waitFor(()=>a.v.players.find(p=>p.id===a.v.you)!.slots.length===before+slots.length);expect(await a.send(action,id)).toEqual(reply);expect(a.v.players.find(p=>p.id===a.v.you)!.slots).toHaveLength(before+slots.length);
 expect((await a.send({...action,slots:[slots[0],slots[0]]})).ok).toBe(false);expect(a.v.players.find(p=>p.id===a.v.you)!.slots).toHaveLength(before+slots.length);
 expect((await a.send({...action,slots:[slots[0]]})).code).toBe('PENALTY');await waitFor(()=>a.v.players.find(p=>p.id===a.v.you)!.slots.length===before+slots.length+1);for(const viewer of g.seats)expect(viewer.v.players.find(p=>p.id===a.v.you)!.slots.slice(before).every(s=>s.value===undefined)).toBe(true);
});


it('orders competing socket draws and matches by server receipt, deduplicates retries and converges on all clients',async()=>{
 const s=await server(),g=await game(s,3),room=s.rooms.rooms.get(g.room)!;
 await s.rooms.transaction(room,({state:v})=>{const cards=deck(),take=(value:number)=>cards.splice(cards.findIndex(c=>c.value===value),1)[0];v.players.forEach((p,i)=>{p.slots=(i===0?[7,7,2]:[3,4]).map((value,index)=>({rev:1,card:take(value),row:index%2,column:Math.floor(index/2)}));});v.deck=cards;v.discard=[take(7)];v.game=1;v.round=1;v.phase='INTER_TURN';v.window='race';v.open=true;v.next=v.players[1].id;v.seq++;});
 await waitFor(()=>g.seats.every(p=>p.v.window==='race'));
 const [matcher,drawer]=g.seats,matchId=crypto.randomUUID(),drawId=crypto.randomUUID();
 const matching={type:'match',window:'race',slots:[0,1].map(slot=>({player:matcher.v.you,slot,rev:1}))},drawing={type:'draw',source:'discard',window:'race',turn:drawer.v.turn};
 const received:string[]=[],command=s.rooms.command.bind(s.rooms);s.rooms.command=async(...args)=>{const input=args[3] as {id:string};if(input.id===matchId||input.id===drawId)received.push(input.id);return command(...args);};
 const [matchReply,drawReply]=await Promise.all([matcher.send(matching,matchId),drawer.send(drawing,drawId)]);expect(matchReply.ok).toBe(true);expect(drawReply.ok).toBe(true);
 const matchFirst=received[0]===matchId;expect(matchReply.results).toEqual(matchFirst?['matched','matched']:['late','late']);expect(matchFirst?drawReply.seq:matchReply.seq).toBe((matchFirst?matchReply.seq:drawReply.seq)+1);
 const accepted=structuredClone(room.data.state);expect(await matcher.send(matching,matchId)).toEqual(matchReply);expect(await drawer.send(drawing,drawId)).toEqual(drawReply);expect(room.data.state).toEqual(accepted);
 await waitFor(()=>g.seats.every(p=>p.v.seq===accepted.seq));for(const p of g.seats){expect(p.v.open).toBe(false);expect(p.v.window).toBe('race');expect(p.v.held?.owner).toBe(drawer.v.you);expect(p.v.players).toEqual(matcher.v.players);expect(p.v.players.flatMap(p=>p.slots).every(slot=>slot.value===undefined)).toBe(true);}assertCards(room.data.state);
});


it('Home leaves through authenticated HTTP, revokes sockets/cookies and broadcasts host transfer',async()=>{
 const s=await server(),g=await game(s,3),room=s.rooms.rooms.get(g.room)!;const [host,guest,third]=g.seats;
 for(const player of g.seats)await player.send({type:'ready',ready:true});
 const path=`/api/room/${g.room}/leave`,invite=host.v.invite;
 expect((await post(s.url,path,{player:third.v.you},g.cookies[0])).status).toBe(400);
 const left=await post(s.url,path,{},g.cookies[0]);expect(left.status).toBe(200);expect(left.cookie).toBe(`ad_${g.room}=`);
 await waitFor(()=>!host.socket.connected&&guest.v.host===guest.v.you&&third.v.players.length===2);
 expect(guest.v.lobby?.canStart).toBe(true);expect(guest.v.players.every(p=>p.ready)).toBe(true);expect(room.data.state.invite).toBe(invite);
 expect((await fetch(s.url+`/api/room/${g.room}`,{headers:{Cookie:g.cookies[0]}})).status).toBe(403);
 expect((await post(s.url,path,{},g.cookies[0])).status).toBe(200);expect(room.data.state.players).toHaveLength(2);
 expect((await guest.send({type:'start'})).ok).toBe(true);expect((await post(s.url,path,{},g.cookies[1])).status).toBe(400);
 const newcomer=await post(s.url,'/api/join',{name:'Late',invite}),late=await seat(s.url,g.room,newcomer.cookie);expect(late.v.lobby?.inProgress).toBe(true);
 const active=structuredClone(room.data.state.players);expect((await post(s.url,path,{},newcomer.cookie)).status).toBe(200);await waitFor(()=>!late.socket.connected);
 expect(room.data.state.players).toEqual(active);expect(room.data.state.waiting).toEqual([]);expect(room.data.state.paused).toBeUndefined();
});
