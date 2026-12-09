import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { io, type Socket } from 'socket.io-client';
import type { Command, Reply, View } from '../shared/protocol';
import artwork from '../shared/artwork.json';
import './style.css';
import { GameTable } from './GameTable';
import { isRoomCode } from '../shared/room-code';
import { Lobby } from './Lobby';
type Action = Command extends infer C ? C extends Command ? Omit<C,'id'|'game'|'round'> : never : never;
function Branding(){return <><h1 className="archduke-logo">Archduke</h1><picture className="landing-graphic"><source media="(prefers-reduced-motion: reduce)" srcSet="/graphics/graphic_1-still.png"/><img src="/graphics/graphic_1.gif" width="1200" height="1200" alt=""/></picture></>;}
function NameField({name,setName}:{name:string;setName:(value:string)=>void}){return <input className="name-field" aria-label="Name" placeholder="Name" autoComplete="nickname" maxLength={24} required value={name} onChange={e=>setName(e.target.value)}/>;}
// Prime the existing renderer before publishing the initial deal on lobby entry.
// Refreshes retain its existing snapshot/catch-up policy; subsequent rounds stay mounted.
function GameplayEntry({animateDeal,...props}:React.ComponentProps<typeof GameTable>&{animateDeal:boolean}){
 const entry=useRef<HTMLDivElement>(null);
 const [mounted,setMounted]=useState(!animateDeal);
 useLayoutEffect(()=>{
  if(!animateDeal)return;
  const table=entry.current!.querySelector<HTMLElement>('.game')!;
  // Let the unchanged table's ResizeObserver establish its actual dimensions
  // before handing the initial event to its existing motion renderer.
  const publish=()=>{if(Number(table.dataset.layoutWidth)===table.clientWidth&&Number(table.dataset.layoutHeight)===table.clientHeight){observer.disconnect();setMounted(true);}};
  const observer=new MutationObserver(publish);observer.observe(table,{attributes:true,attributeFilter:['data-layout-width','data-layout-height']});publish();return()=>observer.disconnect();
 },[]);
 return <div ref={entry} style={{display:'contents',visibility:mounted?'visible':'hidden'}}><GameTable {...props} v={mounted?props.v:{...props.v,movements:[]}}/></div>;
}
const roomPathPattern=/^\/(room|invite)\/([^/]+)\/?$/;
function joinCapability(input:string){
 let value=input.trim();
 if(/^https?:\/\//i.test(value)||value.startsWith('/')){
  const match=roomPathPattern.exec(new URL(value,location.origin).pathname);
  if(!match||(match[1]==='room'&&!isRoomCode(match[2])))throw new Error('Enter an invite link or room code.');
  value=match[2];
 }
 if(!value)throw new Error('Enter an invite link or room code.');
 return isRoomCode(value)?value.toUpperCase():value;
}
function App(){
 const [entry]=useState(()=>{
  const match=roomPathPattern.exec(location.pathname);
  const value=match?.[2]??'';
  const directInvite=match?.[1]==='invite'||isRoomCode(value);
  return {directInvite,invite:directInvite?value:'',room:directInvite?'':value};
 });
 const {directInvite}=entry;
 const [room,setRoom]=useState(entry.room);
 const [v,setV]=useState<View>();const [snapshotGeneration,setSnapshotGeneration]=useState(0);const [animateDeal,setAnimateDeal]=useState(false);const [error,setError]=useState('');const [connected,setConnected]=useState(false);const [taken,setTaken]=useState(false);
 const [name,setName]=useState('');const [invite,setInvite]=useState(entry.invite);
 const [inviteRoom,setInviteRoom]=useState('');
 const [form,setForm]=useState<'create'|'join'>(invite?'join':'create');const [pending,setPending]=useState(0);const [loaded,setLoaded]=useState(false);
 const [now,setNow]=useState(Date.now());const actionLock=useRef<string|boolean>(false);
 const offset=useRef(0);const socket=useRef<Socket>(undefined);const latest=useRef<View>(undefined);const outstanding=useRef(new Set<string>());
 useEffect(()=>{void Promise.all(Object.values(artwork).map(a=>new Promise<void>((resolve,reject)=>{const image=new Image();image.onload=()=>resolve();image.onerror=reject;image.src=a.url;}))).then(()=>setLoaded(true)).catch(()=>setError('Card artwork could not load. Refresh to try again.'));},[]);
 useEffect(()=>{const t=setInterval(()=>setNow(Date.now()+offset.current),50);return()=>clearInterval(t);},[]);
 useEffect(()=>{
  if(!room)return;setTaken(false);setError('');let cancelled=false,settleSnapshot=true;
  const touchMac=/Mac/i.test(navigator.platform)&&navigator.maxTouchPoints>1;
  const s=io({autoConnect:false,transports:['websocket'],auth:{room,touchMac,reportsDiscardLanding:true},reconnection:true});socket.current=s;
  const clock=()=>{if(!s.connected)return;const start=Date.now();s.timeout(3000).emit('pingClock',{},(err:Error|null,data:{now:number})=>{if(!err){const end=Date.now();offset.current=data.now-(start+end)/2;}});};
  s.on('connect',()=>{settleSnapshot=true;clock();for(const id of outstanding.current)s.emit('actionStatus',id,(r:Reply|null)=>{if(!r)setError('An earlier action was not committed. Check the table before trying again.');outstanding.current.delete(id);});setPending(0);actionLock.current=false;});
  s.on('state',(state:View)=>{
   if(cancelled||latest.current&&state.seq<latest.current.seq)return;
   if(settleSnapshot){
    if(document.visibilityState==='hidden')return;
    setSnapshotGeneration(n=>n+1);
    setAnimateDeal(false);
    settleSnapshot=false;
   }else if(state.lobby)setAnimateDeal(false);
   else if(latest.current?.lobby&&state.phase==='INITIAL_PEEK')setAnimateDeal(true);
   latest.current=state;
   setNow(Date.now()+offset.current);
   setV(state);
   setConnected(true);
  });
  s.on('disconnect',()=>{s.sendBuffer.length=0;setConnected(false);});s.on('connect_error',(e:Error)=>{setError(e.message);if(/no longer|session|Invitation/.test(e.message))s.disconnect();});
  s.on('expired',()=>{setError('This game is no longer available');setV(undefined);s.disconnect();});
  s.on('takenOver',()=>{setTaken(true);setConnected(false);s.disconnect();});
  const refresh=()=>{if(document.visibilityState==='hidden'){settleSnapshot=true;setConnected(false);return;}if(s.connected){clock();s.emit('sync');}};
  document.addEventListener('visibilitychange',refresh);const timer=setInterval(clock,15000);
  void fetch(`/api/room/${room}`).then(async r=>{
   const data=await r.json();
   if(cancelled)return;
   if(!r.ok)throw new Error(data.message);
   if(isRoomCode(data.code))history.replaceState({},'',`/room/${data.code}`);
   s.connect();
  }).catch(e=>{if(!cancelled)setError(e.message);});
  return()=>{cancelled=true;clearInterval(timer);document.removeEventListener('visibilitychange',refresh);s.disconnect();latest.current=undefined;};
 },[room]);
 useEffect(()=>{
  if(!directInvite||room)return;let cancelled=false;
  void fetch(`/api/invite/${encodeURIComponent(invite)}`).then(async response=>{const data=await response.json();if(!response.ok)throw new Error(data.message);if(cancelled)return;if(isRoomCode(data.code))history.replaceState({},'',`/room/${data.code}`);
   if(data.authenticated){setRoom(data.room);}else setInviteRoom(data.room);}).catch(e=>{if(!cancelled)setError(e.message);});
  return()=>{cancelled=true;};
 },[directInvite,invite,room]);
 async function enter(e:React.FormEvent,mode:'create'|'join'){e.preventDefault();setError('');setPending(1);try{
  // Keep an unacknowledged admission's ID across retries and refresh.
  const capability=mode==='join'?joinCapability(invite):'';
  const key=JSON.stringify([mode,name.trim(),capability]);let id:string=crypto.randomUUID();
  try{const saved=JSON.parse(sessionStorage.getItem('archduke.pending-admission')??'null') as {key?:string;id?:string}|null;if(saved?.key===key&&typeof saved.id==='string')id=saved.id;sessionStorage.setItem('archduke.pending-admission',JSON.stringify({key,id}));}catch{/* Storage may be disabled; the current request still has an ID. */}
  const r=await fetch(`/api/${mode}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,name,...(mode==='join'?{invite:capability}:{})})});const body=await r.json();if(!r.ok)throw new Error(body.message);try{sessionStorage.removeItem('archduke.pending-admission');}catch{/* Optional local retry cache. */}const path=`/room/${isRoomCode(body.code)?body.code:body.room}`;
  if(location.pathname!==path)history.pushState({},'',path);setRoom(body.room);}catch(e){setError((e as Error).message);}finally{setPending(0);}}
 const leaving=useRef(false);
 async function home(){
  if(leaving.current||actionLock.current||!v?.lobby)return;
  leaving.current=true;actionLock.current=true;setPending(n=>n+1);setError('');
  try{
   const response=await fetch(`/api/room/${room}/leave`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:crypto.randomUUID()})});
   const result=await response.json();if(!response.ok)throw new Error(result.message);
   socket.current?.disconnect();outstanding.current.clear();
   try{sessionStorage.removeItem('archduke.pending-admission');}catch{/* Optional retry cache. */}
   location.replace('/');
  }catch(e){leaving.current=false;actionLock.current=false;setPending(n=>Math.max(0,n-1));setError((e as Error).message);}
 }
 function send(action:Action){
  // Opening clicks are ordered by the room. A second choice or quick flip-back
  // can arrive before the first acknowledgement.
  const exclusive=!['match','discardLanded','peekInitial','flipInitial'].includes(action.type);
  if(exclusive&&actionLock.current)return;
  const s=socket.current,state=v;
  if(!connected||!s?.connected||!state||taken)return;
  const command={...action,id:crypto.randomUUID(),game:state.game,round:state.round};
  if(action.type==='discardLanded'){
   // The next snapshot confirms receipt. The table retries while this flight is pending.
   s.timeout(3000).volatile.emit('command',command,()=>{});return;
  }
  if(exclusive){actionLock.current=command.id;setPending(n=>n+1);}
  outstanding.current.add(command.id);
  setError('');
  s.timeout(5000).emit('command',command,(err:Error|null,r:Reply)=>{
   if(actionLock.current===command.id){
    actionLock.current=false;
    setPending(n=>Math.max(0,n-1));
   }
   if(err){
    setError('Acknowledgement delayed. Reconnecting will check this action; it will not be replayed.');
    s.emit('actionStatus',command.id,(reply:Reply|null)=>{if(reply)outstanding.current.delete(command.id);});
    return;
   }
   outstanding.current.delete(command.id);
   if(!r.ok&&!['WAIT','EARLY','STALE','PAUSED'].includes(r.code))setError(r.message);
   if(!r.ok||!latest.current||latest.current.seq<r.seq)s.emit('sync');
  });
 }
 if(!room&&directInvite&&!inviteRoom&&error)return <main className="loading"><h1>{error}</h1><a href="/">Back to home</a></main>;
 if(!room&&directInvite)return <main className="home" data-room={inviteRoom||undefined}><div className="home-group"><Branding/>{inviteRoom?<form className="entry-form invite-entry" onSubmit={e=>void enter(e,'join')}><NameField name={name} setName={setName}/><button className="primary" disabled={!!pending}>Join</button>{error&&<p role="alert" className="error">{error}</p>}</form>:<p role="status">{error||'Opening room…'}</p>}</div></main>;
 if(!room)return <main className="home"><div className="home-group"><Branding/><form className="entry-form" onSubmit={e=>void enter(e,(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='join'?'join':'create')}><NameField name={name} setName={setName}/>{form==='join'&&<label>Invitation link or room code<input autoFocus onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.form?.requestSubmit(e.currentTarget.form.querySelector<HTMLButtonElement>('button[value="join"]')!);}}} value={invite} onChange={e=>setInvite(e.target.value)} placeholder="Paste a link or enter a code"/></label>}<div className="entry-buttons"><button className="primary" type="submit" value="create" disabled={!!pending}>Start</button><button type={form==='join'?'submit':'button'} value="join" disabled={!!pending} aria-expanded={form==='join'} onClick={form==='join'?undefined:()=>setForm('join')}>Join</button></div>{error&&<p role="alert" className="error">{error}</p>}</form></div></main>;
 if(!v)return <main className="loading">{error?<><h1>{error}</h1><a href="/">Back to home</a></>:<h1 role="status">Loading...</h1>}</main>;
 if(v.lobby)return <Lobby v={v} blocked={!connected||taken||pending>0||leaving.current} loaded={loaded} error={error} send={send} onHome={()=>void home()}/>;
 return <GameplayEntry key={snapshotGeneration} animateDeal={animateDeal} v={v} now={now} connected={connected} taken={taken} pending={pending>0} loaded={loaded} error={error} clearError={()=>setError('')} send={send}/>;
}
// Both unicode subsets must be loaded before the first text is painted.
// A failed font request still leaves the application usable.
void document.fonts.load('400 16px "Dela Gothic One"','ARCHDUKE Name Start Join').catch(()=>undefined).then(()=>{createRoot(document.getElementById('root')!).render(<App/>);});
