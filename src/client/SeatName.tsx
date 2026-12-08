import { useLayoutEffect, useRef, useState } from 'react';

// Center the visible prefix together with its ellipsis. CSS text-overflow leaves
// the unused fraction of the last character on the trailing side of the label.
export function SeatName({name,giving,hovered,ready,caller}:{name:string;giving:boolean;hovered:boolean;ready?:boolean;caller:boolean}){
 const label=useRef<HTMLSpanElement & HTMLButtonElement>(null);
 const crown=useRef<HTMLImageElement>(null);
 const [visible,setVisible]=useState(name);
 useLayoutEffect(()=>{
  const el=label.current!,context=document.createElement('canvas').getContext('2d')!;
  const fit=()=>{
   const style=getComputedStyle(el);
   context.font=`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
   // Size from the full name, even after truncation, so a wider hand can restore more letters.
   const fullWidth=context.measureText(name).width;
   const crownSpace=crown.current?crown.current.getBoundingClientRect().width+parseFloat(style.columnGap):0;
   el.style.width=`${Math.ceil(fullWidth+crownSpace)}px`;
   const width=el.getBoundingClientRect().width-crownSpace;
   if(fullWidth<=width){setVisible(name);return;}
   if(context.measureText('…').width>width){setVisible('');return;}
   let prefix='';
   for(const {segment} of new Intl.Segmenter().segment(name)){
    if(context.measureText(prefix+segment+'…').width>width)break;
    prefix+=segment;
   }
   setVisible(prefix+'…');
  };
  fit();const observer=new ResizeObserver(fit);observer.observe(el);
  document.fonts.addEventListener('loadingdone',fit);
  return ()=>{observer.disconnect();document.fonts.removeEventListener('loadingdone',fit);};
 },[name,giving,caller]);
 const description=caller?'called Archduke':ready===undefined?'':ready?'ready':'not ready';
 return giving?<button ref={label} className="give-target player-name" data-hovered={hovered} tabIndex={-1} aria-hidden="true">{visible}</button>:
  <span ref={label} className="player-name" title={name} aria-label={description?`${name}, ${description}`:name}>
   {caller&&<img ref={crown} className="caller-crown" src="/graphics/caller-crown.png" alt="" draggable={false}/>}<span className="name-text">{visible}</span>
  </span>;
}
