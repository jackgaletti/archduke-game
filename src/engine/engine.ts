import { OPENING_FLIP_MS, OPENING_VIEW_MS, type OpeningFlip } from '../shared/opening-peek.js';
import { travelEnd } from '../shared/card-travel.js';
import { normalizeRows, reflowAfterRemoval, addToHand } from './hand.js';
import { MAX_PLAYERS, playerCountSchema } from '../shared/protocol.js';
import type { Command, Target, Reply, View, Result, Movement } from '../shared/protocol.js';
import { type State, type Dependencies, type Card, type Player, type SeatClient, type Slot, type MatchBatch, need, deck, shuffle, matches, occupied, sum, newPlayer, createState } from './model.js';
const active=(s:State)=>!['LOBBY','NEXT_ROUND_COUNTDOWN','ROUND_RESULTS','GAME_RESULTS'].includes(s.phase);
const player=(s:State,id:string)=>{const p=[...s.players,...s.waiting??[]].find(p=>p.id===id);need(p,'Unknown seat');return p;};
const endpoint=(p:string,i:number)=>`${p}:${i}`;
const ident=(s:State)=>`${s.game}.${s.round}.${++s.serial}`;
function slot(s:State,t:Target):Slot {const p=player(s,t.player);const v=p.slots[t.slot];need(v?.card&&v.rev===t.rev,'The selected slot changed. Select again.','STALE');return v;}
function log(s:State,text:string){s.activity=[text,...s.activity].slice(0,12);}
function cardToken(s:State,c:Card){return (s.cardTokens??={})[c.id]??=ident(s);}
function readyToMove(s:State,cardId:string){
 let ready=0;
 for(const m of s.movements)if(m.cardId===cardId||m.returnCardId===cardId)ready=Math.max(ready,travelEnd(m));
 for(const e of s.invalidMatches??[]){
  if(e.penalty.cardId===cardId)ready=Math.max(ready,e.end);
  if(e.attempted.cardId===cardId)ready=Math.max(ready,e.flightAt);
 }
 return ready;
}
type TravelOptions={value?:number;privateTo?:string;at?:number;under?:number;card?:Card;returnCard?:Card};
function movement(s:State,d:Dependencies,kind:string,from:string,to:string,{value,privateTo,at,under,card,returnCard}:TravelOptions={}){
 const now=d.now(),start=at??Math.max(now,s.visualUntil),end=start+d.motion;
 // Independent moves may overlap. Each card waits for its previous leg to land.
 const cardId=card&&cardToken(s,card),returnCardId=returnCard&&cardToken(s,returnCard);
 const travelAt=Math.max(at??now,cardId?readyToMove(s,cardId):0,returnCardId?readyToMove(s,returnCardId):0);
 s.movements=s.movements.filter(m=>travelEnd(m)>d.now()-1000);
 const move={id:ident(s),kind,from,to,start,end,cardId,returnCardId,...(travelAt!==start?{travelAt}:{}),...(privateTo?{privateTo}:{}),...(value===undefined?{}:{value}),...(under===undefined?{}:{under})};
 s.movements.push(move);
 s.visualUntil=Math.max(s.visualUntil,end);
 return move;
}
// A separate supply barrier: the current phase, held card and movement timeline stay intact.
function beginReshuffle(s:State,d:Dependencies,departure=false){
 if(s.reshufflePending||s.reshuffling||s.deck.length||s.discard.length<2)return false;
 const start=d.now(),moveAt=Math.max(start,s.visualUntil,...s.movements.filter(m=>m.to==='discard').map(travelEnd))+(departure?d.motion:0)+250;
 s.reshuffling={id:ident(s),start,moveAt,end:moveAt+1700,count:s.discard.length-1,cards:[],collected:false};
 log(s,'The discard pile is reshuffling, keeping its top card.');return true;
}
function supply(s:State,d:Dependencies,normalDraw=false):Card|undefined{
 if(s.reshuffling)return;
 const card=s.deck.pop();
 // A hidden deck draw gets a fresh presentation alias; a recycled public face
 // must not be identifiable by its previous reveal token. Physical IDs stay intact.
 if(card&&s.cardTokens)delete s.cardTokens[card.id];
 if((normalDraw||s.held)&&!s.deck.length)s.reshufflePending=true;
 else beginReshuffle(s,d,!!card);
 return card;
}
const available=(s:State)=>s.deck.length+(s.reshuffling?.cards.length??0)+Math.max(0,s.discard.length-1);
function append(s:State,d:Dependencies,p:Player,c:Card,kind:string,animate=true){const index=p.slots.length;addToHand(p,{rev:1,card:c});if(animate)movement(s,d,kind,'draw',endpoint(p.id,index),{card:c});}
function remembers(p:Player,c:Card){return (p.seen??=[]).includes(c.id);}
function remember(p:Player,c:Card){if(![11,12].includes(c.value)||remembers(p,c))return;p.seen!.push(c.id);}
function forget(p:Player,c:Card){p.seen=(p.seen??[]).filter(id=>id!==c.id);}
function matchKnown(s:State,d:Dependencies,p:Player,t:Target,v:Slot){normalizeRows(p);const overflow=occupied(p)>4;const card=v.card!;forget(p,card);v.card=undefined;v.rev++;if(overflow)reflowAfterRemoval(p,v.row!);s.discard.push(card);movement(s,d,'match',endpoint(p.id,t.slot),'discard',{card,value:card.value,under:s.discard.at(-2)?.value});if(!occupied(p)){endRound(s,d);return;}effect(s,p.id,card.value);}

function blockSupply(s:State,d:Dependencies){pause(s,d,'No cards available');s.open=false;log(s,'No cards available. Host may redeal this round without awarding placements.');}
function penalty(s:State,d:Dependencies,p:Player,t:Target){
 const batch=s.pendingMatch!,attempt=batch.attempts?.find(a=>a.target.slot===t.slot)??{target:t,card:p.slots[t.slot].card!};
 const card=supply(s,d);
 if(!card){if(!s.reshuffling&&!s.reshufflePending)blockSupply(s,d);return false;}
 normalizeRows(p);const beforeColumns=p.columns!;
 append(s,d,p,card,'penalty',false);
 const attemptedId=attempt.cardId??(p.slots[t.slot]?.card?.id===attempt.card.id?cardToken(s,attempt.card):ident(s));
 const events=s.invalidMatches=(s.invalidMatches??[]).filter(e=>e.end>d.now()-1000);
 const start=Math.max(d.now(),readyToMove(s,attemptedId),...events.filter(e=>e.player===p.id).map(e=>e.end));
 const at=p.slots.length-1,destination=p.slots[at];
 events.push({id:ident(s),room:s.room,game:s.game,round:s.round,turn:batch.turn??s.turn,window:batch.window??s.window,seq:s.seq+1,player:p.id,reason:batch.late?'late':'incorrect',
  attempted:{cardId:attemptedId,slot:t.slot,rev:t.rev,value:attempt.card.value},penalty:{cardId:cardToken(s,card),slot:at,rev:destination.rev,row:destination.row!,column:destination.column!,beforeColumns},
  start,faceUpAt:start+360,shakeEnd:start+720,flightAt:start+1080,end:start+1080+d.motion});
 if(p.slots[t.slot]?.card?.id===attempt.card.id)remember(p,attempt.card);
 log(s,`${p.name} received one unknown matching penalty card.`);return true;
}
function matchReply(s:State,results:string[],queued=false):Reply{return {ok:true,code:queued?'QUEUED':results.includes('late')?'LATE':results.includes('wrong')?'PENALTY':'OK',message:results.join(', '),seq:s.seq,results:[...results]};}
function continueMatch(s:State,d:Dependencies){
 const batch=s.pendingMatch!;const p=player(s,batch.actor);
 while(batch.slots.length&&!s.reshuffling&&!s.paused){
  const t=batch.slots[0],v=batch.late?undefined:slot(s,t);
  if(batch.late){if(!penalty(s,d,p,t)&&(s.reshuffling||s.reshufflePending))break;batch.results.push('late');}
  else if(matches(v!.card!.value,s.discard.at(-1)!.value)){
   matchKnown(s,d,p,t,v!);batch.results.push('matched');
   if(!occupied(p)){batch.slots=[];break;}
  }else{
   // If no card is currently drawable, defer this entire attempt until supply resumes.
   if(!s.deck.length&&(s.reshufflePending||beginReshuffle(s,d)))break;
   penalty(s,d,p,t);batch.results.push('wrong');
  }
  batch.slots.shift();
 }
 if(!batch.slots.length||s.paused){s.pendingMatch=undefined;autoSkip(s);}
 if(s.acks[batch.actor]?.[batch.id])s.acks[batch.actor][batch.id]=matchReply(s,batch.results,!!s.pendingMatch);
}

function effect(s:State,actor:string,value:number){if(value===1||value===11||value===12)s.effects.push({id:ident(s),actor,kind:value});}
function legalTargets(s:State){return s.players.filter(p=>p.id!==s.caller&&occupied(p));}
function autoSkip(s:State){
 while(s.effects.length){const e=s.effects[0];const eligible=legalTargets(s);
  const possible=e.kind===1?s.players.some(p=>p.id!==e.actor&&p.id!==s.caller)&&available(s)>0:e.kind===11?eligible.length>=2:eligible.length>0;
  if(possible)break;s.effects.shift();log(s,`${player(s,e.actor).name}'s effect skipped: no legal target or card supply.`);
 }
}
const drawWait=(p:Player)=>p.client?.mobileDevice?1500:1000;
export function discardDrawDeadline(s:State,discard:Movement){return travelEnd(discard)+drawWait(player(s,s.next));}
function windowOpen(s:State,d:Dependencies,discard?:Movement){
 s.window=ident(s);s.open=true;s.phase=s.caller&&!s.finalTurns.length?'FINAL_MATCH_WINDOW':'INTER_TURN';
 s.unlockAt=discard?discardDrawDeadline(s,discard):d.now();
 s.pendingDiscardLanding=discard&&s.phase==='INTER_TURN'&&player(s,s.next).client?.reportsDiscardLanding?discard.id:undefined;
}
function matchingOpen(s:State){return s.open||(s.effects.length>0&&['INTER_TURN','FINAL_MATCH_WINDOW'].includes(s.phase));}
export function startRound(s:State,d:Dependencies,redeal=false){
 const starter=(redeal?s.round===1:s.round===0)?s.players[d.randomInt(s.players.length)].id:s.history.at(-1)!.at(-1)!.player;
 if(!redeal)s.round++;
 s.roundStartsAt=undefined;s.pendingDiscardLanding=undefined;
 s.invalidMatches=[];s.cardTokens={};
 s.reshufflePending=undefined;s.reshuffling=undefined;s.pendingMatch=undefined;s.deferredLate=undefined;s.ranking=undefined;
 s.deck=shuffle(deck(),d.randomInt);s.discard=[];s.held=undefined;s.effects=[];s.caller=undefined;s.finalTurns=[];s.lastTurn=undefined;s.open=false;s.window='';s.incorrectApplied=false;s.ending=false;s.paused=undefined;s.reveals=[];s.movements=[];s.next=starter;s.turn=0;s.visualUntil=d.now();s.unlockAt=d.now();s.restartAt=0;s.phase='INITIAL_PEEK';s.finalEndsAt=undefined;s.betweenRounds=false;
 for(const p of s.players){p.slots=Array.from({length:4},(_,i)=>({rev:1,card:s.deck.pop()!,row:i%2,column:Math.floor(i/2)}));p.columns=2;p.openingFlips=[];p.initial=undefined;p.seen=[];p.hidden=false;p.ready=false;p.reviewingResults=false;p.viewingLeaderboard=false;for(let i=0;i<4;i++){const start=d.now()+i*40;s.movements.push({id:ident(s),kind:'deal',cardId:cardToken(s,p.slots[i].card!),from:'draw',to:endpoint(p.id,i),start,end:start+d.motion});}}
 s.visualUntil=d.now()+120+d.motion;
 s.initialPeek=undefined;
 log(s,`Round ${s.round}: choose two of your cards to reveal.`);
}
export const roomLobby=(s:State)=>s.phase==='LOBBY'&&!s.betweenRounds;
export function canStartGame(s:State,d:Dependencies){
 const eligible=s.players.filter(p=>p.connected||p.rejoinUntil!==undefined&&d.now()<p.rejoinUntil);
 return roomLobby(s)&&s.players.length<=MAX_PLAYERS&&playerCountSchema.safeParse(eligible.length).success&&eligible.every(p=>p.connected&&p.ready);
}
function dismissResults(p:Player){
 p.reviewingResults=false;p.viewingLeaderboard=false;p.viewingFinalScores=false;
 delete p.finishedTable;
}
function advanceResults(p:Player,finalRound:boolean){
 if(!p.viewingLeaderboard)p.viewingLeaderboard=true;
 else if(finalRound&&!p.viewingFinalScores)p.viewingFinalScores=true;
 else dismissResults(p);
}

function finishedTable(s:State,d:Dependencies,viewer:string){
 // Only the public, scored table is needed after the original match has closed.
 const {game,players,history,winners,caller,drawCount,discardCount,discard}=project(s,d,viewer);
 return {game,players,history,winners,caller,drawCount,discardCount,discard};
}

function returnToLobby(s:State,d:Dependencies,actor:string){
 const completed=s.phase==='GAME_RESULTS'?finishedTable(s,d,actor):undefined;
 const participants=[...s.players,...s.waiting??[]].map(p=>{
  const seat={...newPlayer(p.id,p.name),client:p.client,connected:p.connected,rejoinUntil:p.connected?undefined:d.now()+d.grace};
  const table=p.finishedTable??(p.id!==actor&&p.reviewingResults?completed:undefined);
  if(table){seat.finishedTable=table;seat.reviewingResults=true;seat.viewingLeaderboard=p.viewingLeaderboard;seat.viewingFinalScores=p.viewingFinalScores;}
  return seat;
 });
 const clean=createState(s.room,s.code,s.invite,participants.find(p=>p.id===s.host)!);
 const preserved={players:participants,host:s.host,game:s.game+1,seq:s.seq,serial:s.serial,acks:s.acks};
 // Recreate only match data. Sessions, invitations and socket controllers live on the room.
 for(const key of Object.keys(s))Reflect.deleteProperty(s,key);
 Object.assign(s,clean,preserved);
}
function beginReadyRound(s:State,d:Dependencies){
 if(!s.betweenRounds||s.round===4){s.game++;s.round=0;s.history=[];s.winners=[];}
 startRound(s,d);
}
function maybeBeginReadyRound(s:State,d:Dependencies){
 if(!s.betweenRounds||!['LOBBY'].includes(s.phase)||!playerCountSchema.safeParse(s.players.length).success)return;
 if(s.round>=1&&s.round<4&&s.players.every(p=>p.ready&&p.connected&&!p.reviewingResults))beginReadyRound(s,d);
}
function prepareNextRound(s:State,d:Dependencies){
 s.reshufflePending=undefined;s.reshuffling=undefined;s.pendingMatch=undefined;s.deferredLate=undefined;s.ranking=undefined;
 s.phase='LOBBY';s.betweenRounds=true;s.deck=deck();s.discard=[];s.held=undefined;s.caller=undefined;s.lastTurn=undefined;s.finalTurns=[];s.finalEndsAt=undefined;s.effects=[];s.movements=[];s.reveals=[];s.next='';s.open=false;
 for(const p of s.players){p.slots=[];p.columns=2;p.reviewingResults=false;p.viewingLeaderboard=false;p.openingFlips=[];p.initial=undefined;p.seen=[];p.hidden=false;}
 maybeBeginReadyRound(s,d);
}
function rank(s:State,d:Dependencies):Result[]|undefined{
 const rows=s.players.map(p=>({player:p.id,sum:sum(p),count:occupied(p),lowest:Math.min(...p.slots.flatMap(x=>x.card?[x.card.value]:[]),Infinity),place:0,tie:''}));
 const primary=(a:Result,b:Result)=>a.sum-b.sum||a.count-b.count||a.lowest-b.lowest;
 rows.sort(primary);
 for(const row of rows){const tied=rows.filter(other=>other.sum===row.sum);if(tied.length>1){if(tied.some(other=>other.count!==row.count))row.tie=`Card count: ${row.count}`;if(tied.some(other=>other.count===row.count&&other.lowest!==row.lowest))row.tie+=`${row.tie?' → ':''}Lowest card: ${row.lowest}`;}}

 if(!s.ranking){
  const groups:Result[][]=[];
  for(let i=0;i<rows.length;){let j=i+1;while(j<rows.length&&primary(rows[i],rows[j])===0)j++;groups.push(rows.slice(i,j));i=j;}
  s.ranking={groups,result:[],drawn:[]};
 }
 const ranking=s.ranking;
 while(ranking.groups.length){
  const group=ranking.groups[0];
  if(group.length<2){ranking.result.push(...group);ranking.groups.shift();continue;}
  if(!ranking.drawn.length&&available(s)<group.length){for(const r of group)r.tie='Random tie order (exhausted supply fallback)';ranking.result.push(...shuffle(group,d.randomInt));ranking.groups.shift();continue;}
  while(ranking.drawn.length<group.length){
   const card=supply(s,d);
   if(!card)return;
   ranking.drawn.push({row:group[ranking.drawn.length],card});
   if(s.reshuffling)return;
  }
  const drawn=ranking.drawn;drawn.sort((a,b)=>a.card.value-b.card.value);
  for(const {row,card} of drawn)row.tie+=`${row.tie?' → ':''}Tie-break ${card.value}`;
  s.deck=shuffle([...s.deck,...drawn.map(x=>x.card)],d.randomInt);ranking.drawn=[];
  const groups:Result[][]=[];
  for(let i=0;i<drawn.length;){let j=i+1;while(j<drawn.length&&drawn[j].card.value===drawn[i].card.value)j++;groups.push(drawn.slice(i,j).map(x=>x.row));i=j;}
  ranking.groups.splice(0,1,...groups);
 }
 const result=ranking.result.map((r,i)=>({...r,lowest:Number.isFinite(r.lowest)?r.lowest:0,place:i+1}));s.ranking=undefined;return result;
}

function endRound(s:State,d:Dependencies){
 if(s.history.length>=s.round)return;
 s.finalEndsAt=undefined;
 if(s.reshuffling){s.ending=true;s.open=false;s.effects=[];s.reveals=[];return;}
 s.ending=true;s.open=false;s.effects=[];s.reveals=[];
 if(s.caller&&!s.incorrectApplied){const p=player(s,s.caller);if(sum(p)>Math.min(...s.players.map(sum))){const c=supply(s,d);if(!c){if(!s.reshuffling)blockSupply(s,d);return;}append(s,d,p,c,'incorrect-call');log(s,`${p.name} received the incorrect-call penalty.`);}s.incorrectApplied=true;}
 if(s.reshuffling)return;
 const result=rank(s,d);if(!result)return;s.history.push(result);s.phase=s.round===4?'GAME_RESULTS':'ROUND_RESULTS';s.ending=false;
 for(const p of s.players){p.ready=false;p.reviewingResults=true;p.viewingLeaderboard=false;}
 movement(s,d,'round-reveal','table','table');log(s,`${player(s,result.at(-1)!.player).name} got dead last!`);
 if(s.round===4){const totals=s.players.map(p=>({id:p.id,total:s.history.reduce((n,r)=>n+r.find(x=>x.player===p.id)!.place,0)}));const best=Math.min(...totals.map(x=>x.total));s.winners=totals.filter(x=>x.total===best).map(x=>x.id);}
}
export function pause(s:State,d:Dependencies,reason:string){if(!s.paused)s.paused={reason,since:d.now(),graceUntil:d.now()+d.grace};}
export function connection(s:State,d:Dependencies,id:string,connected:boolean,client?:SeatClient){
 const p=player(s,id);p.connected=connected;
 if(connected&&client){
  const previousWait=drawWait(p);
  p.client=client;
  if(s.phase==='INTER_TURN'&&s.lastTurn&&s.next===id)s.unlockAt+=drawWait(p)-previousWait;

  if(!client.reportsDiscardLanding&&s.next===id)s.pendingDiscardLanding=undefined;
 }
 if((s.waiting??[]).some(q=>q.id===id)){p.ready=false;s.seq++;return;}
 if(roomLobby(s)){p.rejoinUntil=connected?undefined:d.now()+d.grace;if(!connected)p.ready=false;}
 if(connected&&!player(s,s.host).connected){const index=s.players.findIndex(p=>p.id===s.host);for(let i=1;i<=s.players.length;i++){const candidate=s.players[(index+i)%s.players.length];if(candidate.connected){s.host=candidate.id;break;}}}
 if(!connected){if(active(s)||s.roundStartsAt!==undefined)pause(s,d,`${p.name} disconnected`);if(s.host===id){const index=s.players.indexOf(p);for(let i=1;i<=s.players.length;i++){const next=s.players[(index+i)%s.players.length];if(next.connected){s.host=next.id;break;}}}}
 if(connected&&s.paused&&s.paused.reason!=='No cards available'&&s.players.every(p=>p.connected))resumeRound(s,d);
 if(connected)maybeBeginReadyRound(s,d);
 s.seq++;
}
function revealOpeningCard(p:Player,index:number,now:number){
 const viewed=p.initial??=[];
 if(viewed.length>=2||viewed.includes(index))return;
 const hideAt=now+OPENING_FLIP_MS+OPENING_VIEW_MS;
 viewed.push(index);
 (p.openingFlips??=[]).push({slot:index,revealAt:now,hideAt,finishAt:hideAt+OPENING_FLIP_MS});
 remember(p,p.slots[index].card!);
}
function hideOpeningCard(flip:OpeningFlip,now:number){
 // Finish turning face up before reversing, even on a quick double click.
 flip.hideAt=Math.min(flip.hideAt,Math.max(now,flip.revealAt+OPENING_FLIP_MS));
 flip.finishAt=flip.hideAt+OPENING_FLIP_MS;
}
export function shiftInitialFlips(s:State,shift:number){
 for(const p of s.players)for(const flip of p.openingFlips??[]){
  flip.revealAt+=shift;flip.hideAt+=shift;flip.finishAt+=shift;
 }
}
function resumeRound(s:State,d:Dependencies){
 if(s.reshuffling){const shift=d.now()-s.paused!.since+d.restart;s.reshuffling.start+=shift;s.reshuffling.moveAt+=shift;s.reshuffling.end+=shift;}
 const paused=s.paused!;const shift=d.now()-paused.since+d.restart;
 if(s.finalEndsAt!==undefined)s.finalEndsAt+=shift;
 for(const e of s.invalidMatches??[])if(e.end>paused.since){
  e.start+=shift;e.faceUpAt+=shift;e.shakeEnd+=shift;e.flightAt+=shift;e.end+=shift;
 }
 s.visualUntil+=shift;s.unlockAt+=shift;if(s.roundStartsAt!==undefined)s.roundStartsAt+=shift;shiftInitialFlips(s,shift);for(const e of s.effects)if(e.viewUntil!==undefined)e.viewUntil+=shift;for(const r of s.reveals)r.until+=shift;for(const m of s.movements){m.start+=shift;m.end+=shift;if(m.travelAt!==undefined)m.travelAt+=shift;}s.restartAt=d.now()+d.restart;s.paused=undefined;log(s,'Everyone is back. Resuming automatically.');
}
function updateFinalMatchWindow(s:State,d:Dependencies){
 if(s.phase!=='FINAL_MATCH_WINDOW'||s.ending)return false;
 if(s.effects.length){
  const hadDeadline=s.finalEndsAt!==undefined;
  s.finalEndsAt=undefined;
  return hadDeadline;
 }
 if(s.reshuffling||s.pendingMatch||s.paused||d.now()<s.restartAt)return false;
 if(s.finalEndsAt===undefined){
  s.finalEndsAt=Math.max(d.now(),s.visualUntil)+3000;
  return true;
 }
 if(d.now()<s.finalEndsAt)return false;
 endRound(s,d);return true;
}
export function tick(s:State,d:Dependencies):boolean{
 if(s.paused||s.players.length>MAX_PLAYERS)return false;
 let changed=false;
 if(s.phase==='NEXT_ROUND_COUNTDOWN'&&d.now()>=s.restartAt&&s.players.every(p=>p.connected&&p.ready&&!p.reviewingResults)){beginReadyRound(s,d);s.seq++;return true;}
 if(s.reshuffling){
  const reshuffle=s.reshuffling;
  if(!reshuffle.collected&&d.now()>=reshuffle.moveAt){
   reshuffle.cards=shuffle(s.discard.splice(0,s.discard.length-1),d.randomInt);reshuffle.collected=true;changed=true;
  }
  if(d.now()>=reshuffle.end){
   s.deck=reshuffle.cards;s.reshuffling=undefined;
   if(s.finalEndsAt!==undefined)s.finalEndsAt+=d.now()-reshuffle.start;
   while(s.pendingMatch&&!s.paused&&!s.reshuffling){
    continueMatch(s,d);
    if(s.pendingMatch)break;
    s.pendingMatch=s.deferredLate?.shift();
   }
   if(s.ending&&!s.reshuffling)endRound(s,d);
   changed=true;
  }
 }
 // Also recover an older snapshot with an already-empty deck and recyclable discards.
 if(active(s)&&s.phase!=='INITIAL_PEEK'&&beginReshuffle(s,d))changed=true;
 if(s.phase==='INITIAL_PEEK'){
  for(const p of s.players){
   if(!p.openingFlips?.some(flip=>d.now()>=flip.finishAt))continue;
   p.openingFlips=p.openingFlips.filter(flip=>d.now()<flip.finishAt);
   if(p.initial?.length===2&&!p.openingFlips.length){p.hidden=true;p.ready=true;}
   changed=true;
  }
  if(s.players.every(p=>p.hidden)){
   const card=supply(s,d)!;s.discard.push(card);
   movement(s,d,'initial-discard','draw','discard',{value:card.value,card});
   windowOpen(s,d);changed=true;
  }
 }
 const e=s.effects[0];
 if(e?.viewUntil!==undefined&&d.now()>=e.viewUntil){s.effects.shift();changed=true;log(s,'Private peek ended.');}
 const count=s.reveals.length;s.reveals=s.reveals.filter(r=>r.until>d.now());if(count!==s.reveals.length)changed=true;
 autoSkip(s);if(updateFinalMatchWindow(s,d))changed=true;
 if(changed)s.seq++;return changed;
}
export function canCallArchduke(s:State,d:Dependencies,actor:string){
 return !s.reshuffling&&!s.ending&&s.players.length<=MAX_PLAYERS&&!s.paused&&d.now()>=s.restartAt&&s.open&&s.phase==='INTER_TURN'&&!s.caller&&s.lastTurn===actor&&!s.effects.length;
}
export function apply(s:State,d:Dependencies,actor:string,c:Command):Reply{
 const p=player(s,actor);
 if(p.finishedTable){
  need(c.game===p.finishedTable.game&&c.round===4,'This action belongs to another match.','STALE');
  if(c.type==='next')advanceResults(p,true);
  else if(c.type==='abort'&&actor===s.host)dismissResults(p);
  else need(false,'Continue from your scores first.','STALE');
  s.seq++;return {ok:true,code:'OK',message:'Accepted',seq:s.seq};
 }
 need(!(s.waiting??[]).some(q=>q.id===actor),'A game is in progress.','WAIT');
 need(s.players.length<=MAX_PLAYERS,'This saved room exceeds the six-player limit. Seats are preserved; create a new room to play.','INCOMPATIBLE_ROOM');
 need(c.game===s.game&&c.round===s.round,'This action belongs to an earlier game or round.','STALE');
 const host=()=>need(s.host===actor,'Only the host can do that.');
 if(c.type==='abort'){host();if(!roomLobby(s))returnToLobby(s,d,actor);}
 else if(c.type==='discardLanded'){
  need(!s.paused&&s.phase==='INTER_TURN'&&s.next===actor&&s.pendingDiscardLanding===c.movement,'Discard landing changed.','STALE');
  s.unlockAt=Math.max(s.unlockAt,d.now()+drawWait(p));s.pendingDiscardLanding=undefined;
 }
 else if(c.type==='resume'){host();need(s.paused,'Game is not paused.');need(s.paused.reason!=='No cards available','Redeal this round to restore the card supply.');need(s.players.every(p=>p.connected),'Wait for all players to reconnect.');resumeRound(s,d);}
 else if(c.type==='redeal'){host();need(s.paused?.reason==='No cards available','Redeal is only available when the card supply is exhausted.');need(s.players.every(p=>p.connected),'All players must be connected.');startRound(s,d,true);}
 else {
  need(!s.reshuffling,'','WAIT');
  need(!s.paused,'Room is paused.','PAUSED');need(d.now()>=s.restartAt,'Restart countdown is running.','WAIT');
  switch(c.type){
   case 'ready':need(['LOBBY','NEXT_ROUND_COUNTDOWN','ROUND_RESULTS','GAME_RESULTS'].includes(s.phase),'Cannot change readiness during a round.');need(!p.reviewingResults,'Continue from the results first.');need((!roomLobby(s)&&s.roundStartsAt===undefined)||c.ready,'Readiness is one-way in this lobby or countdown.');p.ready=c.ready;if(c.ready)maybeBeginReadyRound(s,d);break;
   case 'start':host();need(canStartGame(s,d),'Need 2–6 connected, ready players.');{
    const absent=s.players.filter(q=>!q.connected);s.players=s.players.filter(q=>q.connected);s.waiting=[...s.waiting??[],...absent.map(q=>({...q,ready:false}))];
    beginReadyRound(s,d);
   }break;
   case 'next':{
    need(p.reviewingResults&&['ROUND_RESULTS','GAME_RESULTS'].includes(s.phase),'Results are not ready.','STALE');
    advanceResults(p,s.phase==='GAME_RESULTS');
    if(!p.reviewingResults){
     if(s.phase==='GAME_RESULTS')returnToLobby(s,d,actor);
     else if(s.players.every(q=>!q.reviewingResults))prepareNextRound(s,d);
    }
   }break;
   case 'peekInitial':
   case 'flipInitial':
   case 'hideInitial':{
    need(s.phase==='INITIAL_PEEK'&&!p.hidden,'The opening peek has finished.','STALE');
    const now=d.now();
    need(now>=s.visualUntil,'Wait for the deal.','EARLY');
    if(c.type==='peekInitial'){
     need(c.target.player===actor,'Choose a card in your own hand.');
     slot(s,c.target);
     const flip=p.openingFlips?.find(f=>f.slot===c.target.slot);
     if(flip&&c.reveal!==true)hideOpeningCard(flip,now);
     else if(c.reveal!==false)revealOpeningCard(p,c.target.slot,now);
    }else if(c.type==='hideInitial'||p.initial?.length===2){
     for(const flip of p.openingFlips??[])hideOpeningCard(flip,now);
    }else{
     for(const index of [1,3])revealOpeningCard(p,index,now);
    }
   }break;
   case 'draw':need((s.phase==='INTER_TURN')&&s.open,'Drawing is unavailable.');need(c.window===s.window&&c.turn===s.turn,'Turn or matching window changed.','STALE');need(s.next===actor,'It is another player’s turn.');need(!s.effects.length&&!s.ending,'Resolve the required card effect first.','WAIT');need(!s.pendingDiscardLanding&&d.now()>=s.unlockAt,'Wait for the next draw.','EARLY');need(c.source==='draw'?s.deck.length>0:s.discard.length>0,'That pile is empty.');{s.open=false;const card=c.source==='draw'?supply(s,d,true)!:s.discard.pop()!;remember(p,card);s.held={id:ident(s),owner:actor,source:c.source,card};s.phase='HOLDING_DRAWN_CARD';s.lastTurn=undefined;movement(s,d,'draw',c.source,`held:${actor}`,{card,value:card.value,privateTo:c.source==='draw'?actor:undefined});}break;
   case 'resolveDraw':{
    need(s.phase==='HOLDING_DRAWN_CARD'&&s.held?.owner===actor,'You are not holding a drawn card.');
    need(c.turn===s.turn,'Turn changed.','STALE');
    const at=d.now();need(at>=s.visualUntil,'Wait for the draw movement.','WAIT');
    const held=s.held;let outgoing=held.card,from=`held:${actor}`;
    if(c.target){
     need(c.target.player===actor,'Replace only your own occupied slot.');
     const v=slot(s,c.target);outgoing=v.card!;forget(p,outgoing);v.card=held.card;v.rev++;from=endpoint(actor,c.target.slot);
     movement(s,d,'replace',`held:${actor}`,from,{card:held.card,value:held.card.value,privateTo:held.source==='draw'?actor:undefined,at});
     effect(s,actor,outgoing.value);
    }else{
     need(held.source==='draw','A discard-pile card must replace a grid card.');forget(p,outgoing);
    }
    s.discard.push(outgoing);s.held=undefined;s.reshufflePending=undefined;
    const discard=movement(s,d,'discard',from,'discard',{card:outgoing,value:outgoing.value,at,under:s.discard.at(-2)?.value});
    s.lastTurn=actor;s.turn++;
    if(s.caller){
     need(s.finalTurns[0]===actor,'Final turn order corrupted.','INTERNAL');s.finalTurns.shift();s.next=s.finalTurns[0]??s.caller;
    }else s.next=s.players[(s.players.indexOf(p)+1)%s.players.length].id;
    windowOpen(s,d,discard);autoSkip(s);
   }break;
   case 'match':{
    need(s.finalEndsAt===undefined||d.now()<s.finalEndsAt,'The final matching window has closed.','STALE');
    need(active(s)&&s.phase!=='INITIAL_PEEK'&&!s.ending,'Matching is unavailable.');need(c.window===s.window,'This matching window is obsolete.','STALE');need(c.slots.length>0&&new Set(c.slots.map(t=>`${t.player}:${t.slot}`)).size===c.slots.length,'Select distinct cards.');need(c.slots.every(t=>t.player===actor),'Only match your own cards.');c.slots.forEach(t=>{const card=slot(s,t).card!;need(!t.cardId||s.cardTokens?.[card.id]===t.cardId,'The selected card changed.','STALE');});const late=!matchingOpen(s);
    if(late)need(s.phase==='HOLDING_DRAWN_CARD','Matching window closed.','STALE');else need(s.discard.length,'No discard available.');
    const batch:MatchBatch={actor,id:c.id,window:c.window,turn:s.turn,attempts:c.slots.map(target=>{const card=slot(s,target).card!;return {target,card,cardId:cardToken(s,card)};}),slots:[...c.slots],late,results:[]};
    if(s.pendingMatch){
     need(late&&s.reshufflePending,'Waiting for card supply.','WAIT');
     (s.deferredLate??=[]).push(batch);s.seq++;return matchReply(s,[],true);
    }
    s.pendingMatch=batch;continueMatch(s,d);updateFinalMatchWindow(s,d);s.seq++;
    return matchReply(s,batch.results,!!s.pendingMatch);}

   case 'effect':{
    const e=s.effects[0];need(e&&e.id===c.effect,'Effect changed.','STALE');need(e.actor===actor,'Another player owns this effect.');need(!e.viewUntil,'Finish the current private peek.');need(d.now()>=s.visualUntil,'Wait for card movement.','WAIT');
    if(c.skip){s.effects.shift();log(s,`${p.name} skipped an effect.`);break;}
    if(e.kind===1){need(c.recipient&&c.recipient!==actor&&c.recipient!==s.caller,'Choose another non-immune player.');need(s.players.some(p=>p.id===c.recipient),'Choose an active player.');const recipient=player(s,c.recipient);need(s.deck.length>0,'No cards available for Give.');const card=supply(s,d);need(card,'Deck is reshuffling.','WAIT');append(s,d,recipient,card,'give');log(s,`${p.name} gave ${recipient.name} an unknown card.`);s.effects.shift();}
    else if(e.kind===11){
     const targets=c.targets??[];need(targets.length<=2,'Choose no more than two targets.');
     if(!targets.length){e.targets=undefined;break;}
     need(targets.every(t=>t.player!==s.caller),'The Archduke caller is immune.');const slots=targets.map(t=>slot(s,t));
     if(targets.length===1){
      const own=targets[0].player===actor;
      if(own&&remembers(p,slots[0].card!)&&s.discard.length&&matches(slots[0].card!.value,s.discard.at(-1)!.value)){matchKnown(s,d,p,targets[0],slots[0]);log(s,`${p.name} matched a known card while choosing a Swap target.`);}
      else e.targets=targets;
     }else if(!e.targets&&targets[0].player===actor&&remembers(p,slots[0].card!)&&s.discard.length&&matches(slots[0].card!.value,s.discard.at(-1)!.value)){
      matchKnown(s,d,p,targets[0],slots[0]);log(s,`${p.name} matched a known card while choosing a Swap target.`);
     }else{
      if(e.targets?.length)need(e.targets[0].player===targets[0].player&&e.targets[0].slot===targets[0].slot&&e.targets[0].rev===targets[0].rev,'The first Swap target changed.','STALE');
      need(targets[0].player!==targets[1].player,'Swap between two different players.');const owners=targets.map(t=>player(s,t.player));const cards=slots.map(v=>v.card!);forget(owners[0],cards[0]);forget(owners[1],cards[1]);[slots[0].card,slots[1].card]=[cards[1],cards[0]];slots.forEach(v=>v.rev++);movement(s,d,'swap',endpoint(targets[0].player,targets[0].slot),endpoint(targets[1].player,targets[1].slot),{card:cards[0],returnCard:cards[1]});s.effects.shift();log(s,`${p.name} swapped the selected cards.`);
     }
    }else{
     const targets=c.targets??[];need(targets.length===1,'Choose the required target.');need(targets[0].player!==s.caller,'The Archduke caller is immune.');const selected=slot(s,targets[0]);
     if(targets[0].player===actor&&remembers(p,selected.card!)&&s.discard.length&&matches(selected.card!.value,s.discard.at(-1)!.value)){matchKnown(s,d,p,targets[0],selected);log(s,`${p.name} matched a known card while choosing a Peek target.`);}
     else {if(targets[0].player===actor)remember(p,selected.card!);e.target=targets[0];e.value=selected.card!.value;movement(s,d,'peek',endpoint(targets[0].player,targets[0].slot),endpoint(targets[0].player,targets[0].slot));e.viewUntil=s.visualUntil+d.peek;if(targets[0].player!==actor)e.peek={cardId:(s.cardTokens??={})[selected.card!.id]??=ident(s),motion:d.motion,duration:d.peek};log(s,`${p.name} is privately inspecting a card.`);}
    }
    autoSkip(s);break;}
   case 'done':{const e=s.effects[0];need(e&&e.id===c.effect&&e.actor===actor&&e.viewUntil!==undefined,'No active private peek.');s.effects.shift();autoSkip(s);break;}
   case 'call':need(canCallArchduke(s,d,actor),'Only the player who just finished a turn can call.');need(c.window===s.window&&c.turn===s.turn,'Turn changed.','STALE');s.caller=actor;s.movements.push({id:ident(s),kind:'call',from:'archduke',to:'table',start:d.now(),end:d.now()+1350});s.finalTurns=Array.from({length:s.players.length-1},(_,i)=>s.players[(s.players.indexOf(p)+i+1)%s.players.length].id);log(s,`${p.name} called Archduke. Everyone else has one final turn.`);break;
   case 'finish':need(false,'The round is scored automatically.','STALE');break;
   case 'pause':host();need(active(s),'No active round.');pause(s,d,'Host paused the round');break;
  }
 }
 if(active(s)&&s.phase!=='INITIAL_PEEK'){beginReshuffle(s,d);if(s.pendingMatch&&!s.held&&!s.deck.length&&!s.reshuffling)blockSupply(s,d);}
 updateFinalMatchWindow(s,d);s.seq++;return {ok:true,code:'OK',message:'Accepted',seq:s.seq};
}
export function project(s:State,d:Dependencies,you:string,persistence:'memory'|'sqlite'='memory'):View{
 const waiting=(s.waiting??[]).some(p=>p.id===you);
 if(roomLobby(s)||waiting){
  const participants=[...s.players,...s.waiting??[]];
  const lobbyView:View={room:s.room,code:s.code,invite:s.invite,you,host:s.host,game:s.game,round:waiting?s.round:0,seq:s.seq,phase:'LOBBY',serverNow:d.now(),
   lobby:{inProgress:waiting,canStart:!waiting&&canStartGame(s,d),players:participants.map(p=>({id:p.id,name:p.name,connected:p.connected,ready:!waiting&&p.connected&&p.ready}))},
   players:participants.map(p=>({id:p.id,name:p.name,connected:p.connected,ready:!waiting&&p.connected&&p.ready,peeked:false,columns:2,slots:[]})),
   next:'',turn:0,window:'',open:false,unlockAt:0,visualUntil:0,restartAt:0,drawCount:0,discardCount:0,effects:[],finalTurns:[],movements:[],activity:[],history:[],winners:[],canCallArchduke:false,acks:Object.fromEntries(Object.entries(s.acks[you]??{}).slice(-32)),...(participants.length>MAX_PLAYERS?{incompatible:'This saved room exceeds the six-player limit. Seats are preserved; create a new room to play.'}:{}),persistence};
  const reviewer=participants.find(p=>p.id===you);
  if(!reviewer?.finishedTable)return lobbyView;
  const table=reviewer.finishedTable;
  return {...lobbyView,...table,lobby:undefined,round:4,phase:'GAME_RESULTS',viewingFinalScores:reviewer.viewingFinalScores,
   players:table.players.map(row=>row.id===you?{...row,reviewingResults:true,viewingLeaderboard:reviewer.viewingLeaderboard}:row)};
 }
 const now=s.paused?.since??d.now();
 const recent=s.movements.filter(m=>travelEnd(m)>now-500);
 // Only public discard faces needed behind incoming cards are sent, top first.
 const incoming=new Set(recent.filter(m=>m.to==='discard').map(m=>m.cardId).filter(Boolean));
 const discardLayers:NonNullable<View['discardLayers']>=[];
 for(let i=s.discard.length-1;i>=0;i--){
  const card=s.discard[i],cardId=s.cardTokens?.[card.id];
  discardLayers.push({cardId,value:card.value});
  if(!cardId||!incoming.has(cardId))break;
 }
 const openingNow=s.paused?.since??Math.max(now,s.restartAt);
 const openingFlips=s.phase==='INITIAL_PEEK'?(player(s,you).openingFlips??[]):undefined;
 // A browser still running the paired-flip UI can finish its bottom-card shortcut.
 const bottomLeft=openingFlips?.find(f=>f.slot===1),bottomRight=openingFlips?.find(f=>f.slot===3);
 const paired=bottomLeft&&bottomRight&&bottomLeft.revealAt===bottomRight.revealAt&&bottomLeft.hideAt===bottomRight.hideAt;
 const scoring=['ROUND_RESULTS','GAME_RESULTS'].includes(s.phase);
 return {room:s.room,code:s.code,invite:s.invite,you,host:s.host,game:s.game,round:s.round,seq:s.seq,phase:s.phase,serverNow:d.now(),viewingFinalScores:player(s,you).viewingFinalScores,manualInitialFlip:s.phase==='INITIAL_PEEK'||undefined,openingFlips,initialPeek:paired?{revealAt:bottomLeft.revealAt,hideAt:bottomLeft.hideAt,finishAt:bottomLeft.finishAt}:undefined,
 players:s.players.map(p=>({id:p.id,name:p.name,connected:p.connected,ready:p.ready,reviewingResults:p.reviewingResults,viewingLeaderboard:p.viewingLeaderboard,peeked:p.hidden,columns:p.columns??Math.max(2,Math.ceil(p.slots.length/2)),...(p.id===you&&s.phase==='INITIAL_PEEK'?{initialViewed:p.initial??[],initialOpen:openingFlips?.filter(f=>openingNow>=f.revealAt&&openingNow<f.hideAt).map(f=>f.slot)??[]}:{}),slots:p.slots.map((v,index)=>{
 let value:number|undefined;if(v.card){if(scoring)value=v.card.value;
 else if(p.id===you&&openingFlips?.some(f=>f.slot===index&&openingNow>=f.revealAt&&openingNow<f.finishAt))value=v.card.value;
 else if(s.reveals.some(r=>r.target.player===p.id&&r.target.slot===index&&r.target.rev===v.rev&&r.until>now))value=v.card.value;
 else {const e=s.effects[0];if(e?.actor===you&&e.viewUntil!==undefined&&e.viewUntil>now&&e.target?.player===p.id&&e.target.slot===index&&e.target.rev===v.rev)value=e.value;}}
 return {index,rev:v.rev,row:v.row??index%2,column:v.column??Math.floor(index/2),occupied:!!v.card,...(v.card&&s.cardTokens?.[v.card.id]?{cardId:s.cardTokens[v.card.id]}:{}),...(value===undefined?{}:{value})};})})),
 next:s.next,turn:s.turn,window:s.window,open:matchingOpen(s),pendingDiscardLanding:s.phase==='INTER_TURN'&&s.next===you?s.pendingDiscardLanding:undefined,unlockAt:s.unlockAt,visualUntil:s.visualUntil,restartAt:s.restartAt,finalEndsAt:s.finalEndsAt,betweenRounds:s.betweenRounds,roundStartsAt:s.roundStartsAt,
 reshufflePending:s.reshufflePending,reshuffling:s.reshuffling?{id:s.reshuffling.id,start:s.reshuffling.start,moveAt:s.reshuffling.moveAt,end:s.reshuffling.end,count:s.reshuffling.count}:undefined,drawCount:s.deck.length,discardCount:s.discard.length,discard:s.discard.at(-1)?.value,discardLayers,
 held:s.held?{id:s.held.id,cardId:s.cardTokens?.[s.held.card.id],owner:s.held.owner,source:s.held.source,...((s.held.owner===you||s.held.source==='discard')?{value:s.held.card.value}:{})}:undefined,
 effects:s.effects.map(e=>({id:e.id,actor:e.actor,kind:e.kind,viewUntil:e.viewUntil,target:e.target,...(e.actor===you&&e.peek?{peek:e.peek}:{}),...(e.actor===you&&e.targets?{targets:e.targets}:{})})),caller:s.caller,finalTurns:s.finalTurns,
 invalidMatches:(s.invalidMatches??[]).filter(e=>e.end>now-1000),paused:s.paused,movements:recent.map(({privateTo,value,...m})=>({...m,...(value!==undefined&&(!privateTo||privateTo===you)?{value}:{})})),activity:s.activity,history:s.history,winners:s.winners,canCallArchduke:canCallArchduke(s,d,you),...(s.players.length>MAX_PLAYERS?{incompatible:'This saved room exceeds the six-player limit. Seats are preserved; create a new room to play.'}:{}),lastTurn:s.lastTurn,acks:Object.fromEntries(Object.entries(s.acks[you]??{}).slice(-32)),persistence};
}
