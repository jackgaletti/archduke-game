import { test, expect, type Page, type Browser } from '@playwright/test';
import { createApp } from '../../src/server/app';
import { config } from '../../src/server/config';
import { assertCards, deck } from '../../src/engine/model';
import { project } from '../../src/engine/engine';
import { targetSchema, type Command } from '../../src/shared/protocol';
import { create, join, state, clean } from './helpers';

async function table(page:Page,browser:Browser,last=false){
 let now=Date.now();
 const url='http://localhost:3102';
 const app=createApp(config({PUBLIC_ORIGIN:url,PORT:'3102',NODE_ENV:'test'}),undefined,
  {now:()=>now,randomInt:n=>n-1,motion:500,delay:1000,peek:3000,grace:60000,restart:1000});
 await new Promise<void>(resolve=>app.http.listen(3102,resolve));
 const link=await create(page,url),guest=await join(browser,link,'Bea'),pages=[page,guest];
 const room=app.rooms.rooms.get(state(page).room)!, matcher=state(page).you;
 for(const p of pages){await p.clock.install({time:now-1000});await p.clock.pauseAt(now);}
 let withhold=false;
 room.publish=view=>{for(const [id,socket] of room.controllers){
  if(!withhold||id!==matcher)app.io.sockets.sockets.get(socket)?.emit('state',view(id));
 }};
 const commands:Command[]=[];
 const dispatch=app.rooms.command.bind(app.rooms);
 app.rooms.command=async(...args)=>{commands.push(args[3] as Command);return dispatch(...args);};
 await app.rooms.transaction(room,({state:s})=>{
  const cards=deck(),take=(n:number)=>cards.splice(cards.findIndex(c=>c.value===n),1)[0];
  s.players.forEach((p,i)=>{p.slots=(i?[4,3,2,0]:last?[13]:[13,2,0,3]).map((v,j)=>({card:take(v),rev:1,row:j%2,column:j>>1}));p.columns=2;});
  Object.assign(s,{game:1,round:1,phase:'INTER_TURN',open:true,window:'opportunity',next:s.players[1].id,discard:[take(4),take(0)],deck:cards});s.seq++;
 });
 for(const p of pages)await expect(p.locator('.game')).toHaveAttribute('data-phase','INTER_TURN');
 const sync=async()=>{for(const p of pages){await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await expect.poll(()=>state(p).serverNow).toBe(now);}};
 const advance=async(ms:number)=>{now+=ms;await app.rooms.timers();await Promise.all(pages.map(p=>p.clock.runFor(ms)));await sync();};
 await advance(500);
 return {app,room,pages,guest,commands,advance,withhold:(hold:boolean)=>{withhold=hold;},publish:()=>room.publish(you=>project(room.data.state,app.rooms.deps,you)),
  replay:(cmd:Command)=>dispatch(room,matcher,room.controllers.get(matcher)!,cmd),
  close:async()=>{await guest.context().close();await app.close();}};
}

async function painted(p:Page,id:string){
 return p.evaluate(id=>{
  const elements=document.querySelectorAll(`[data-card-id="${id}"] > .card-face, [data-moving-card="${id}"]`);
  return [...elements].filter(el=>el.checkVisibility({visibilityProperty:true})).length;
 },id);
}

test('both seats can match during the final 3–2–1 countdown with no turn plate or hand reveal',async({page,browser})=>{
 const f=await table(page,browser);
 try{
  const {guest,pages,room}=f;
  await f.app.rooms.transaction(room,({state:s})=>{
   const matchCard=s.deck.splice(s.deck.findIndex(c=>c.value===2),1)[0];
   s.deck.splice(s.deck.length-1,0,matchCard);s.seq++;
  });
  async function drawAndDiscard(actor:Page){
   await actor.getByRole('button',{name:'Draw from draw pile'}).click();
   await expect.poll(()=>state(actor).held?.owner).toBe(state(actor).you);
   await f.advance(500);
   await actor.locator('[data-endpoint=discard]').click();
   await expect.poll(()=>state(actor).held).toBeUndefined();
  }
  await drawAndDiscard(guest);
  await guest.getByRole('button',{name:'ARCHDUKE!',exact:true}).click();
  await expect.poll(()=>state(page).caller).toBe(state(guest).you);
  await f.advance(620);await expect.poll(()=>state(page).pendingDiscardLanding).toBeUndefined();
  await f.advance(1000);await drawAndDiscard(page);
  const deadline=state(page).finalEndsAt!;
  expect(deadline).toBe(state(page).visualUntil+3000);
  await f.advance(500);
  for(const seconds of [3,2,1]){
   for(const viewer of pages){
    await expect(viewer.getByRole('button',{name:`Final matching countdown ${seconds}`})).toHaveText(String(seconds));
    await expect(viewer.locator('.turn-seat,[aria-current=true]')).toHaveCount(0);
    await expect(viewer.locator('.caller-crown')).toBeVisible();
    await expect(viewer.locator('.card-grid .card-front img')).toHaveCount(0);
    await expect(viewer.locator('[data-endpoint=draw]')).toBeDisabled();
   }
   await f.advance(seconds===1?999:1000);
  }
  for(const [actor,slot] of [[guest,2],[page,1]] as const){
   await actor.locator(`.own [data-slot="${slot}"]`).click();
   await expect.poll(()=>state(actor).players.find(p=>p.id===state(actor).you)!.slots[slot].occupied).toBe(false);
   expect(state(actor).finalEndsAt).toBe(deadline);
  }
  await f.advance(1);
  for(const viewer of pages){
   await expect(viewer.locator('.game')).toHaveAttribute('data-phase','ROUND_RESULTS');
   await expect(viewer.locator('.card-grid .card-front img')).toHaveCount(6);
   await expect(viewer.locator('.turn-seat')).toHaveCount(0);
  }
  clean(pages);
 }finally{await f.close();}
});

for(const pile of ['draw','discard'] as const)for(const order of ['match first','unseen draw','visible draw','landed draw'] as const)
 test(`${pile} pile, ${order}: one room order and one visible card`,async({page,browser})=>{
 const f=await table(page,browser);
 try{
  const {guest,pages,room}=f;
  const own=page.locator('.own [data-slot="0"]'),draw=guest.locator(`[data-endpoint="${pile}"]`);
  if(order==='match first'){
   const intended=room.data.state.players[0].slots[0].card!.id;
   await own.click();await expect.poll(()=>state(guest).movements.at(-1)?.kind).toBe('match');
   const first=state(guest).movements.at(-1)!;
   await expect(draw).toBeEnabled();await draw.click();
   await expect.poll(()=>state(page).held).toBeDefined();
   const next=state(page).movements.at(-1)!;
   if(pile==='discard'){expect(room.data.state.held?.card.id).toBe(intended);expect(next.cardId).toBe(first.cardId);}
   else expect(next.cardId).not.toBe(first.cardId);
   for(const p of pages){
    await expect(p.locator('[data-motion=match]')).toHaveCount(1);
    await expect(p.locator('[data-motion=draw]')).toHaveCount(pile==='discard'?0:1);
    expect(await painted(p,first.cardId!)).toBe(1);
    await expect(p.locator('.pending-card.occupied > .card-face')).toHaveCSS('visibility','hidden');
    await expect(p.locator('[data-endpoint=discard] .card-face')).toBeVisible();
   }
   await f.advance(500);
   if(pile==='discard'){
    for(const p of pages){await expect(p.locator('[data-motion=draw]')).toHaveCount(1);expect(await painted(p,first.cardId!)).toBe(1);}
    await f.advance(500);
   }
   for(const p of pages){await expect(p.locator('.pending-card.occupied > .card-face')).toBeVisible();expect(await painted(p,next.cardId!)).toBe(1);}
  }else{
   f.withhold(order==='unseen draw');await draw.click();
   await expect.poll(()=>state(guest).held?.owner).toBe(state(guest).you);
   const m=state(guest).movements.at(-1)!,flight=guest.locator('[data-motion=draw]');
   if(order==='unseen draw')expect(state(page).phase).toBe('INTER_TURN');
   else await expect(page.locator('.game')).toHaveAttribute('data-phase','HOLDING_DRAWN_CARD');
   if(order==='landed draw')await f.advance(500);
   else {
    await expect(flight).toHaveCount(1);
    await flight.evaluate(el=>{for(const a of el.getAnimations({subtree:true})){a.pause();a.currentTime=200;}});
    expect(await painted(guest,m.cardId!)).toBe(1);
   }
   const node=await flight.elementHandles();
   await expect(own).toBeEnabled();await own.click();
   await expect.poll(()=>room.data.state.invalidMatches?.length).toBe(1);
   expect(room.data.state.invalidMatches![0].reason).toBe('late');
   const cmd=f.commands.find(c=>c.type==='match')!;
   const accepted=room.data.state.acks[state(page).you][cmd.id];
   expect(accepted.results).toEqual(['late']);expect(await f.replay(cmd)).toEqual(accepted);
   f.withhold(false);f.publish();
   for(const p of pages)await expect.poll(()=>state(p).invalidMatches?.length).toBe(1);
   if(order!=='landed draw'){
    expect(await node[0].evaluate(el=>el instanceof Element&&el.isConnected&&el.getAnimations()[0].currentTime===200)).toBe(true);
    for(const p of pages){expect(await painted(p,m.cardId!)).toBe(1);await expect(p.locator('.pending-card.occupied > .card-face')).toHaveCSS('visibility','hidden');}
   }
   // A second actual click is a new action. Wrong and late still earns exactly one.
   await page.locator('.own [data-slot="1"]').click();await expect.poll(()=>room.data.state.invalidMatches?.length).toBe(2);
   const hand=room.data.state.players[0].slots;expect(hand).toHaveLength(6);expect(hand.slice(0,2).every(s=>s.card)).toBe(true);
   expect(room.data.state.invalidMatches!.map(e=>e.reason)).toEqual(['late','late']);
   await f.advance(500);
   if(order!=='landed draw'){
    await expect(guest.locator('.pending-card.occupied > .card-face')).toHaveCSS('visibility','hidden');
    await flight.evaluate(el=>{for(const a of el.getAnimations({subtree:true}))a.finish();});
   }
   for(const p of pages){await expect(p.locator('.pending-card.occupied > .card-face')).toBeVisible();expect(await painted(p,m.cardId!)).toBe(1);}
   await f.advance(650);
   for(const p of pages)await expect(p.locator('.invalid-penalty-flight')).toHaveCount(1);
   await f.advance(2500);
   for(const p of pages){await expect(p.locator('.invalid-penalty-flight')).toHaveCount(0);await expect(p.locator(`[data-seat="${state(page).you}"] .card-grid [data-slot]`)).toHaveCount(6);}
   if(pile==='draw')expect(state(page).held?.value).toBeUndefined();
  }
  expect(state(page).seq).toBe(state(guest).seq);assertCards(room.data.state);clean(pages);
 }finally{await f.close();}
});

test('last-card match ends the round before a draw can commit',async({page,browser})=>{
 const f=await table(page,browser,true);
 try{
  f.withhold(false);
  const before=f.room.data.state,drawer=state(f.guest).you;
  await page.locator('.own [data-slot="0"]').click();
  await expect.poll(()=>f.room.data.state.phase).toBe('ROUND_RESULTS');
  const reply=await f.app.rooms.command(f.room,drawer,f.room.controllers.get(drawer)!,{type:'draw',id:crypto.randomUUID(),game:before.game,round:before.round,source:'discard',window:before.window,turn:before.turn});
  expect(reply.ok).toBe(false);expect(f.room.data.state.held).toBeUndefined();assertCards(f.room.data.state);
 }finally{await f.close();}
});

test('holder can choose Match during travel; ordinary taps replace and eligible Space calls once',async({page,browser})=>{
 const f=await table(page,browser);
 try{
  const {guest}=f;
  await page.locator('.own [data-slot="0"]').focus();await page.keyboard.press('Space');expect(f.commands.filter(c=>c.type==='match')).toHaveLength(0);expect(f.commands.filter(c=>c.type==='call')).toHaveLength(0);
  await guest.locator('[data-endpoint=draw]').click();
  await expect(guest.locator('.game-header')).not.toContainText('Match');
  await guest.locator('.own .seat-heading').click();
  await guest.getByRole('button',{name:'Row 1, column 1',exact:true}).click();
  await expect.poll(()=>state(guest).invalidMatches?.length).toBe(1);expect(state(guest).held).toBeDefined();
  await f.advance(500);await guest.locator('.own [data-slot="1"]').click();
  await expect.poll(()=>state(guest).turn).toBe(1);
  await f.advance(650);await expect(guest.locator('.archduke-button')).toBeEnabled();
  await guest.keyboard.press('Space');await expect(guest.locator('.archduke-button')).toHaveClass(/called/);
  await guest.keyboard.press('Space');expect(f.commands.filter(c=>c.type==='call')).toHaveLength(1);
  expect(f.commands.filter(c=>c.type==='resolveDraw')).toHaveLength(1);
 }finally{await f.close();}
});

test('successive matches share one opportunity; a press cannot migrate to the next discard',async({page,browser})=>{
 const f=await table(page,browser);
 try{
  const {guest,room}=f;
  // Two different original cards, first matching 0 with 13 and then 13 with 0.
  const second=guest.locator('.own [data-slot="3"]');
  await page.locator('.own [data-slot="0"]').click();
  await expect.poll(()=>state(guest).movements.at(-1)?.kind).toBe('match');
  await second.click();await expect.poll(()=>state(page).movements.filter(m=>m.kind==='match').length).toBe(2);
  expect(state(page).window).toBe('opportunity');
  const old=page.locator('.own [data-slot="1"]');
  await old.dispatchEvent('pointerdown');
  await guest.locator('[data-endpoint=draw]').click();
  await expect.poll(()=>state(guest).held?.owner).toBe(state(guest).you);
  await f.advance(state(guest).visualUntil-state(guest).serverNow);
  await guest.locator('.own .pending-card').click();await expect.poll(()=>state(page).window).not.toBe('opportunity');
  await old.dispatchEvent('click');
  await expect.poll(()=>f.commands.filter(c=>c.type==='match').length).toBe(3);
  const stale=f.commands.filter(c=>c.type==='match').at(-1)!;
  await expect.poll(()=>room.data.state.acks[state(page).you][stale.id]?.code).toBe('STALE');
  expect(room.data.state.invalidMatches??[]).toHaveLength(0);
 }finally{await f.close();}
});

for(const kind of [11,12] as const)test(`explicit Match preserves ${kind===11?'Swap':'Peek'} selection and dismissal gestures`,async({page,browser})=>{
 const f=await table(page,browser);
 try{
  await f.app.rooms.transaction(f.room,({state:s})=>{s.effects=[{id:'power',actor:s.players[0].id,kind}];s.seq++;});
  const own=page.locator('.own [data-slot="1"]');
  await page.locator('.own .seat-heading').click();
  await page.getByRole('button',{name:'Row 2, column 1',exact:true}).click();
  await expect.poll(()=>state(page).invalidMatches?.length).toBe(1);
  expect(state(page).effects[0].id).toBe('power');
  const target=page.locator('.opponent [data-slot="0"]');
  await target.click();
  await expect.poll(()=>f.commands.filter(c=>c.type==='effect').length).toBe(1);
  if(kind===12){
   await expect(page.locator('.opponent-peek-card')).toHaveCount(1);
   await f.advance(500);await page.locator('.opponent-peek-card').click();
   await f.advance(50); // Let the existing Peek controller consume the dismissal on its next frame.
   await expect.poll(()=>state(page).effects).toHaveLength(0);
  }else{
   await own.click();await expect.poll(()=>state(page).effects).toHaveLength(0);
   for(const p of f.pages){
    const swap=state(p).movements.find(m=>m.kind==='swap')!;
    for(const id of [swap.cardId!,swap.returnCardId!])expect(await painted(p,id)).toBe(1);
   }
   await f.advance(1700);
  }
  expect(f.commands.filter(c=>c.type==='match')).toHaveLength(1);
 }finally{await f.close();}
});

test('a socket reconnect settles a traveling card and keeps old acknowledgements idempotent',async({page,browser})=>{
 const f=await table(page,browser);
 try{
  await f.guest.locator('[data-endpoint=draw]').click();
  await expect(page.locator('[data-motion=draw]')).toHaveCount(1);
  await page.locator('.own [data-slot="1"]').click();
  await expect.poll(()=>state(page).invalidMatches?.length).toBe(1);
  const cmd=f.commands.find(c=>c.type==='match')!;
  const old=f.room.controllers.get(state(page).you)!;
  f.app.io.sockets.sockets.get(old)!.conn.close();
  await expect.poll(()=>f.room.controllers.has(state(page).you)).toBe(false);
  // Socket.IO's reconnect timer is in this browser's controlled clock.
  await page.clock.runFor(2500);
  await expect.poll(()=>f.room.controllers.get(state(page).you)).toBeTruthy();
  await expect.poll(()=>state(page).players.every(p=>p.connected)&&!state(page).paused).toBe(true);
  await expect(page.locator('[data-motion=draw],[data-invalid-phase]')).toHaveCount(0);
  await expect(page.locator('.pending-card.occupied > .card-face')).toBeVisible();
  await expect(page.locator('.own .card-grid [data-slot]')).toHaveCount(5);
  expect((await f.replay(cmd)).results).toEqual(['late']);
  expect(f.room.data.state.invalidMatches).toHaveLength(1);
 }finally{await f.close();}
});

test('a replaced card remains visible through its queued penalty reveal and subsequent discard flight',async({page,browser})=>{
 const f=await table(page,browser);
 try{
  const {guest,pages}=f;
  for(const slot of [0,1])await guest.locator(`.own [data-slot="${slot}"]`).click();
  await expect.poll(()=>state(page).invalidMatches?.length).toBe(2);
  const [first,queued]=state(page).invalidMatches!,id=queued.attempted.cardId;
  await guest.locator('[data-endpoint=draw]').click();await f.advance(500);
  await guest.locator('.own [data-slot="1"]').click();
  await expect.poll(()=>state(page).turn).toBe(1);
  for(const p of pages)expect(await painted(p,id)).toBe(1);
  await f.advance(queued.start-first.start-500+50);
  for(const p of pages){
   await expect(p.locator(`.invalid-attempt-ghost[data-moving-card="${id}"]`)).toHaveCount(1);
   expect(await painted(p,id)).toBe(1);
  }
  await f.advance(queued.flightAt-queued.start);
  for(const p of pages){
   await expect(p.locator(`[data-motion=discard][data-moving-card="${id}"]`)).toHaveCount(1);
   expect(await painted(p,id)).toBe(1);
  }
  await f.advance(620);
  for(const p of pages){
   await expect(p.locator('[data-endpoint=discard]')).toHaveAttribute('data-card-id',id);
   expect(await painted(p,id)).toBe(1);
  }
 }finally{await f.close();}
});

test('returning to a suspended table settles the latest authorized snapshot',async({page,browser})=>{
 const f=await table(page,browser);
 try{
  await page.evaluate(()=>{
   Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
   document.dispatchEvent(new Event('visibilitychange'));
  });
  await f.guest.locator('[data-endpoint=draw]').click();
  await expect.poll(()=>state(f.guest).held?.owner).toBe(state(f.guest).you);
  await expect(f.guest.locator('[data-motion=draw]')).toHaveCount(1);
  await page.evaluate(()=>{
   Reflect.deleteProperty(document,'visibilityState');
   document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('.pending-card.occupied > .card-face')).toBeVisible();
  await expect(page.locator('[data-motion=draw]')).toHaveCount(0);
  expect(state(page).held?.value).toBeUndefined();
  expect(f.commands.map(c=>c.type)).toEqual(['draw']);
 }finally{await f.close();}
});

for(const correct of [false,true])test(`an unknown penalty card can be matched and ${correct?'succeeds':'earns one more penalty'}`,async({page,browser})=>{
 await page.setViewportSize({width:1440,height:900});
 const f=await table(page,browser);
 try{
  await f.app.rooms.transaction(f.room,({state:s})=>{
   s.players[0].name='W'.repeat(24);
   const index=s.deck.findIndex(c=>c.value===(correct?13:5));
   s.deck.push(...s.deck.splice(index,1));s.seq++;
  });
  const nameWidthRatio=()=>page.locator('.seat.own').evaluate(seat=>
   seat.querySelector('.name-mark')!.getBoundingClientRect().width/seat.querySelector('.card-grid')!.getBoundingClientRect().width);
  await expect.poll(nameWidthRatio).toBeCloseTo(.85,2);
  await page.locator('.own [data-slot="1"]').click(); // Wrong against the opening zero.
  await expect.poll(()=>state(page).invalidMatches?.length).toBe(1);
  await f.advance(1600);
  await expect.poll(nameWidthRatio).toBeCloseTo(.85,2);
  const penalty=page.locator('.own [data-slot="4"]'),id=state(page).invalidMatches![0].penalty.cardId;
  await expect(penalty).toHaveAttribute('data-card-id',id);
  for(const p of f.pages)expect(state(p).players.find(s=>s.id===state(page).you)!.slots[4].value).toBeUndefined();
  if(!correct){
   // Earlier servers supplied an ID for the penalty but required the original strict slot format.
   f.room.publish(you=>{
    const view=project(f.room.data.state,f.app.rooms.deps,you);delete view.discardLayers;return view;
   });
   await expect.poll(()=>state(page).discardLayers).toBeUndefined();
  }
  await penalty.click();
  await expect.poll(()=>f.commands.filter(c=>c.type==='match').length).toBe(2);
  const match=f.commands.at(-1)!;
  if(match.type!=='match')throw new Error('Expected a match command');
  if(correct)expect(match.slots[0].cardId).toBe(id);
  else expect(targetSchema.safeParse(match.slots[0]).success).toBe(true);
  await expect.poll(()=>state(page).acks[match.id]?.results).toEqual([correct?'matched':'wrong']);
  await expect.poll(()=>state(f.guest).seq).toBe(state(page).seq);
  for(const p of f.pages){
   const hand=state(p).players.find(s=>s.id===state(page).you)!;
   expect(hand.slots.filter(s=>s.occupied)).toHaveLength(correct?4:6);
   expect(hand.slots[4].occupied).toBe(!correct);
   await expect(p.locator('.notice')).toHaveCount(0);
  }
 }finally{await f.close();}
});
