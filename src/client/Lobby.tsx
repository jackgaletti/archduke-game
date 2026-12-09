import { useEffect, useRef } from 'react';
import { isSpaceShortcut } from './space-shortcut';
import type { Command, View } from '../shared/protocol';
import { Invite } from './GameTable';
import './lobby.css';
type Action=Command extends infer C?C extends Command?Omit<C,'id'|'game'|'round'>:never:never;
export function Lobby({v,blocked,loaded,error,send,onHome}:{v:View;blocked:boolean;loaded:boolean;error:string;send:(a:Action)=>void;onHome:()=>void}){
 const lobby=v.lobby!,me=lobby.players.find(p=>p.id===v.you)!;
 const ready=useRef<HTMLButtonElement>(null),start=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  function shortcut(e:KeyboardEvent){
   if(!isSpaceShortcut(e)||document.querySelector('dialog[open]'))return;
   const button=ready.current&&!ready.current.disabled?ready.current:start.current;
   if(!button||button.disabled)return;
   // Preserve native Space activation when tabbing to Home or Invite.
   if(e.target instanceof Element&&e.target.closest('button:focus-visible:not([aria-keyshortcuts])'))return;
   e.preventDefault();button.click();
  }
  window.addEventListener('keydown',shortcut);
  return ()=>window.removeEventListener('keydown',shortcut);
 },[]);
 return <main className="room-lobby" data-phase="LOBBY">
  <header className="game-header"><div className="invite-control lobby-home"><button disabled={blocked} onClick={onHome}>Home</button></div><h1 className="lobby-wordmark">ARCHDUKE</h1><Invite code={v.code} token={v.invite}/></header>
  <div className="lobby-center">
   {lobby.inProgress&&<p className="lobby-progress" role="status">Game in progress</p>}
   <ul className="lobby-players" aria-label="Players">{lobby.players.map(p=><li key={p.id} data-player={p.id} data-ready={p.ready}>
    <span className="lobby-name-anchor"><span className="lobby-name">{p.name}</span>{p.id===v.host&&<span className="host-badge">HOST</span>}</span><span className="sr-only">{p.connected?p.ready?'Ready':'Not ready':'Disconnected'}</span>
   </li>)}</ul>
   {!lobby.inProgress&&<div className="lobby-actions">
    <button ref={ready} aria-keyshortcuts="Space" className="primary ready-control" disabled={blocked||!loaded||me.ready||!me.connected} onClick={()=>send({type:'ready',ready:true})}>Ready</button>
    {v.host===v.you&&<button ref={start} aria-keyshortcuts="Space" className="primary ready-control" disabled={blocked||!loaded||!lobby.canStart} onClick={()=>send({type:'start'})}>Start Game</button>}
   </div>}
   {(error||v.incompatible)&&<p className="lobby-error" role="alert">{error||v.incompatible}</p>}
  </div>
 </main>;
}
