import {useLayoutEffect,useRef} from 'react';
import artwork from '../shared/artwork.json';
import {OPENING_FLIP_MS, OPENING_VIEW_MS, type FlipTiming} from '../shared/opening-peek';

/** Catch up to this card's own clock, including after a refresh or an early close. */
export function InitialFace({value,timing,now,paused}:{value?:number;timing:FlipTiming;now:number;paused:boolean}){
 const face=useRef<HTMLSpanElement>(null);
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 const {revealAt,hideAt,finishAt}=timing;
 useLayoutEffect(()=>{
  if(reduced||!face.current)return;
  const duration=finishAt-revealAt;
  const animation=face.current.animate([
   {transform:'rotateY(0deg)'},
   {transform:'rotateY(180deg)',offset:OPENING_FLIP_MS/duration},
   {transform:'rotateY(180deg)',offset:(hideAt-revealAt)/duration},
   {transform:'rotateY(0deg)'}
  ],{duration,fill:'both',easing:'linear'});
  animation.currentTime=now-revealAt;
  if(paused)animation.pause();
  return ()=>animation.cancel();
 },[revealAt,hideAt,finishAt,paused,reduced]);
 const faceUp=now>=revealAt&&now<Math.min(hideAt,revealAt+OPENING_VIEW_MS);
 return <span ref={face} className="card-face" aria-hidden="true" style={reduced?{transition:'none',transform:`rotateY(${faceUp?180:0}deg)`}:undefined}>
  <span className="card-back"><img draggable="false" src={artwork.back.url} alt="Face-down card"/></span>
  <span className="card-front">{value!==undefined&&<img draggable="false" src={artwork[String(value) as keyof typeof artwork].url} alt={`Card ${value}`}/>}</span>
 </span>;
}
