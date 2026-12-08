import { roundServer } from './server-clock';
import { test,expect,type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { create,join,start,peek,turn,nextActor,clean,state } from './helpers';
import { deck } from '../../src/engine/model';

test('a final scoreboard keeps shared places and departed players while each seat reviews independently',async({page,browser})=>{
 const server=await roundServer(),pages=[page];
 try{
  const link=await create(page,server.url,'Ada');
  for(const name of ['Bea','Cal','Dev'])pages.push(await join(browser,link,name));
  const room=server.rooms.rooms.get(state(page).room)!;
  await server.rooms.transaction(room,({state:s})=>{
   s.game=1;s.round=4;s.phase='GAME_RESULTS';s.deck=deck();
   const sums=[9,5,2,7];
   s.players.forEach((p,i)=>{
    const index=s.deck.findIndex(card=>card.value===sums[i]);
    p.slots=[{card:s.deck.splice(index,1)[0],rev:1,row:0,column:0}];p.reviewingResults=true;
   });
   s.history=[[1,2,3,4],[2,1,3,4],[1,3,2,4],[4,2,1,3]].map(places=>
    s.players.map((p,i)=>({player:p.id,sum:sums[i],count:1,lowest:sums[i],tie:'',place:places[i]})).sort((a,b)=>a.place-b.place));
   s.winners=s.players.slice(0,2).map(p=>p.id);s.seq++;
  });
  const [host,guest,third]=pages;
  for(const p of [host,guest]){
   await expect(p.getByRole('button',{name:'Next',exact:true})).toBeEnabled();await p.keyboard.press('Space');
   const round=p.getByRole('dialog',{name:'Round 4'});
   await expect(round).toBeVisible();const next=round.getByRole('button',{name:'Next'});
   await expect(round).toHaveCSS('outline-style','none');await expect(next).toHaveCSS('outline-style','none');
   await p.keyboard.press('Tab');await next.focus();await expect(next).toHaveCSS('outline-style','solid');
   await expect(round.locator('.podium-entry strong')).toHaveText(['Cal','Bea','Dev','Ada']);
   await expect(round.locator('.podium-rest .podium-totals span')).toHaveText(['Round Total: 9','Score Total: 8']);
   await round.getByRole('button',{name:'Next'}).click();
  }
  const final=guest.getByRole('dialog',{name:'Final Scores'});
  await expect(final).toBeVisible();const before=await final.innerText();
  await host.getByRole('button',{name:'New Game'}).click();await host.getByRole('button',{name:'Home',exact:true}).click();
  await expect(host).toHaveURL(server.url+'/');await guest.reload();
  await expect(final).toHaveText(before,{useInnerText:true});
  await expect(final.locator('.podium-entry strong')).toHaveText(['Bea','Ada','Cal','Dev']);
  await expect(final.locator('.podium-place')).toHaveText(['1','1','3','4']);
  await expect(final.locator('.podium-totals span')).toHaveText([8,8,9,15].map(n=>`Total: ${n}`));
  await expect(third.getByRole('dialog')).toHaveCount(0);await third.getByRole('button',{name:'Next',exact:true}).click();
  await expect(third.getByRole('dialog',{name:'Round 4'}).locator('.podium-entry strong')).toHaveText(['Cal','Bea','Dev','Ada']);
  clean(pages);
 }finally{for(const p of pages.slice(1))await p.context().close();await server.close();}
});

test('four full rounds, private opening flips, scoring, reconnect, and a fresh game',async({browser,page})=>{
 const clock=await roundServer();try{
 mkdirSync('artifacts',{recursive:true});const link=await create(page,clock.url);const guest=await join(browser,link,'Bea');const pages=[page,guest];await expect(page.locator('[data-slot]')).toHaveCount(0);await expect(page.locator('.lobby-players li')).toHaveCount(2);await page.screenshot({path:'artifacts/ready-lobby.png'});await start(pages);
 for(let round=1;round<=4;round++){
  await expect(page.locator('.round-label')).toHaveText(`Round ${round} / 4`);await peek(pages);
  if(round===1){await expect.poll(()=>Date.now()>=state(page).visualUntil).toBe(true);await expect(page.locator('.flying-card')).toHaveCount(0);await page.screenshot({path:'artifacts/table-2-desktop.png'});await page.setViewportSize({width:820,height:1180});await page.screenshot({path:'artifacts/table-2-tablet.png'});await page.setViewportSize({width:1440,height:1000});}
  if(round===2){await guest.reload();await expect.poll(()=>state(guest)?.players.every(p=>p.connected)).toBe(true);await expect.poll(()=>state(page).paused).toBeUndefined();}
  const caller=await turn(pages);await expect(caller.getByRole('button',{name:'ARCHDUKE!',exact:true})).toBeEnabled();expect(state(caller).canCallArchduke).toBe(true);await caller.getByRole('button',{name:'ARCHDUKE!',exact:true}).click();await turn(pages);await expect(caller.getByRole('button',{name:'Final matching countdown 3'})).toBeVisible();await expect(caller.locator('.turn-seat')).toHaveCount(0);
  for(const p of pages){await expect(p.locator('.game')).toHaveAttribute('data-phase',round===4?'GAME_RESULTS':'ROUND_RESULTS',{timeout:10000});await expect(p.getByRole('dialog')).toHaveCount(0);await expect(p.locator('.seat .card-front img')).not.toHaveCount(0);}
  if(round===1){await expect(page.getByRole('button',{name:'Next',exact:true})).toBeVisible();await page.reload();await expect(page.locator('.game')).toHaveAttribute('data-phase','ROUND_RESULTS');await expect(page.getByRole('dialog')).toHaveCount(0);}
  for(const p of pages){await p.getByRole('button',{name:'Next',exact:true}).click();await expect(p.getByRole('dialog')).toBeVisible();await expect(p.locator('.podium-entry')).toHaveCount(2);await expect(p.locator('.podium-totals')).toHaveCount(2);}
  for(const p of pages)await expect(p.getByRole('dialog',{name:`Round ${round}`})).toBeVisible();
  if(round===4){
   const view=state(page),rows=view.history[3].map(row=>({...row,
    name:view.players.find(p=>p.id===row.player)!.name,
    points:view.history.reduce((sum,r)=>sum+r.find(p=>p.player===row.player)!.place,0)}));
   for(const p of pages){
    const entries=p.locator('.podium-entry');await expect(entries.locator('strong')).toHaveText(rows.map(r=>r.name));
    await expect(entries.locator('.podium-place')).toHaveText(rows.map(r=>String(r.place)));
    await expect(entries.locator('.podium-totals > span')).toHaveText(rows.flatMap(r=>[`Round Total: ${r.sum}`,`Score Total: ${r.points}`]));
   }
   await page.getByRole('dialog').getByRole('button',{name:'Next'}).click();
   const standings=rows.toSorted((a,b)=>a.points-b.points||a.place-b.place);
   const final=async(p:Page)=>{
    const board=p.getByRole('dialog',{name:'Final Scores'});await expect(board).toBeVisible();
    await expect(board.locator('.podium-entry strong')).toHaveText(standings.map(r=>r.name));
    await expect(board.locator('.podium-place')).toHaveText(standings.map(r=>String(1+standings.findIndex(q=>q.points===r.points))));
    await expect(board.locator('.podium-totals > span')).toHaveText(standings.map(r=>`Total: ${r.points}`));
   };
   await final(page);await page.screenshot({path:'artifacts/final-results.png'});
   await page.getByRole('button',{name:'New Game'}).click();await expect(page.locator('.room-lobby')).toBeVisible();
   await expect(guest.getByRole('dialog',{name:'Round 4'})).toBeVisible();
   await guest.keyboard.press('Space');await final(guest);await guest.reload();await final(guest);
   await guest.getByRole('button',{name:'New Game'}).click();
   for(const p of pages)await expect(p.getByRole('button',{name:'Ready',exact:true})).toBeEnabled();
  }
  else{for(const p of pages){await p.getByRole('button',{name:'Next',exact:true}).click();await expect(p.locator('.seat.own').getByRole('button',{name:'Ready',exact:true})).toBeVisible();await expect(p.locator('.game')).toHaveCSS('background-color','rgb(203, 215, 229)');}await expect(page.locator('.game')).toHaveAttribute('data-phase','LOBBY');}
  await page.screenshot({path:'artifacts/round-ready.png'});await start(pages);

 }
 await expect(page.locator('.round-label')).toHaveText('Round 1 / 4');
 expect(new URL(link).pathname).toBe('/room/'+state(page).code);clean(pages);await guest.context().close();
 }finally{await clock.close();}
});

test('direct Give, Swap, Peek, stable base holes, private draw motion, and expanded hands',async({browser,page})=>{
 const link=await create(page,'http://localhost:3101');const guest=await join(browser,link,'Bea');const pages=[page,guest];await start(pages);await peek(pages);const originalHand=await page.locator('.seat.own .card-grid').boundingBox();const originalCard=await page.locator('.seat.own [data-slot="0"]').boundingBox();
 const slot=(p:Page,own:boolean,n:number)=>p.locator(`.seat${own?'.own':':not(.own)'} [data-slot="${n}"]`);
 const moving=slot(guest,true,2),before=await moving.boundingBox(),bottom=await slot(guest,true,3).boundingBox();const revision=state(guest).players.find(p=>p.id===state(guest).you)!.slots[2].rev;await slot(guest,true,0).click();await expect(slot(guest,true,0)).toHaveClass(/hole/);await expect(moving).toHaveAttribute('data-column','1');await guest.screenshot({path:'artifacts/stable-base-hole.png'});expect((await moving.boundingBox())!.x).toBe(before!.x);expect((await slot(guest,true,3).boundingBox())!.x).toBe(bottom!.x);expect(state(guest).players.find(p=>p.id===state(guest).you)!.slots[2].rev).toBe(revision);await expect(slot(guest,true,0)).toHaveClass(/hole/);await turn(pages,0);
 await page.getByRole('button',{name:'Give to Bea'}).click();await expect(guest.locator('.seat.own [data-slot]')).toHaveCount(5);await expect(slot(guest,true,0)).toHaveClass(/hole/);await expect(slot(guest,true,4)).toHaveAttribute('data-row','0');await expect(slot(guest,true,4)).toHaveAttribute('data-column','0');await expect(guest.locator('.seat.own .card-front img')).toHaveCount(0);
 await turn(pages);await turn(pages,1);await slot(page,true,0).click();await slot(page,false,1).click();await expect(page.locator('.flying-card[data-motion="swap"]')).toHaveCount(2);await page.screenshot({path:'artifacts/swap-mid-motion.png'});await expect(page.locator('.flying-card[data-motion="swap"]')).toHaveCount(0);await expect(page.locator('.seat .card-front img')).toHaveCount(0);
 await turn(pages);await turn(pages,2);await slot(page,false,2).click();await expect(page.locator('.opponent-peek-card .card-front img')).toHaveAttribute('alt','Card 3');await expect(page.locator('.opponent-peek-card')).toHaveAttribute('data-phase','open');await expect(slot(guest,true,2).locator('.card-front img')).toHaveCount(0);await page.screenshot({path:'artifacts/private-peek.png'});await page.locator('.opponent-peek-card').click();await expect(page.locator('.opponent-peek-card')).toHaveCount(0);await expect(slot(page,false,2).locator('.card-front img')).toHaveCount(0);

 // Two known wrong cards in one intentional batch each add an unknown card.
 const guestCount=await guest.locator('.seat.own [data-slot]').count();await slot(guest,true,2).click();await slot(guest,true,3).click();await expect(guest.locator('.invalid-penalty-flight')).toHaveCount(1);await guest.screenshot({path:'artifacts/batch-penalty-mid.png'});await expect(guest.locator('.seat.own [data-slot]')).toHaveCount(guestCount+2);for(const row of [0,1])await expect(guest.locator(`.seat.own [data-row="${row}"]:not(.hole)`)).toHaveCount(3);await expect(guest.locator('.flying-card')).toHaveCount(0);for(const p of pages){const recipient=state(p).players.find(q=>q.id===state(guest).you)!;expect(recipient.slots.slice(guestCount).every(s=>s.value===undefined)).toBe(true);}await page.screenshot({path:'artifacts/opponent-expanded-centered.png'});

 for(let i=0;i<9;i++){const actor=await nextActor(pages);await actor.getByRole('button',{name:'Draw from draw pile',exact:true}).click();const pending=actor.locator('.seat.own .pending-card');await expect(pending).toBeEnabled();const value=state(actor).held?.value;await actor.locator('[data-endpoint="discard"]').click();await expect.poll(()=>state(actor).held).toBeUndefined();if(value!==7){await slot(page,true,3).evaluate(element=>(element as HTMLButtonElement).click());const count=await page.locator('.seat.own [data-slot]').count();if([6,8].includes(count)){expect((await page.locator('.seat.own .card-grid').boundingBox())!.width).toBeCloseTo(originalHand!.width*1.3,0);expect((await page.locator('.seat.own [data-slot="0"]').boundingBox())!.width).toBe(originalCard!.width);await page.screenshot({path:`artifacts/overlap-${count}-cards.png`});}}}
 await expect.poll(()=>page.locator('.seat.own [data-slot]').count()).toBeGreaterThanOrEqual(10);expect((await page.locator('.seat.own .card-grid').boundingBox())!.width).toBeCloseTo(originalHand!.width*1.3,0);expect((await page.locator('.seat.own [data-slot="0"]').boundingBox())!.width).toBe(originalCard!.width);await expect(page.locator('.grid-tools')).toHaveCount(0);
 await page.setViewportSize({width:820,height:1180});await expect(page.locator('.game')).not.toHaveClass(/resizing/);for(const card of await page.locator('.seat.own [data-slot]').all())await expect(card).toBeInViewport({ratio:.75});const lastCard=page.locator('.seat.own [data-slot]').last();await lastCard.focus();await expect(lastCard).toBeFocused();await expect(lastCard.locator('.card-front img')).toHaveCount(0);await page.screenshot({path:'artifacts/dense-hand-focus.png'});await expect(lastCard).toBeInViewport({ratio:.75});await page.screenshot({path:'artifacts/expanded-hand-portrait.png'});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(820);clean(pages);await guest.context().close();
});

test('memory process restart shows terminal room loss',async({browser,page})=>{
 const {spawn}=await import('node:child_process');const url='http://localhost:3200';let child:ReturnType<typeof spawn>|undefined;let guest:Page|undefined;
 async function launch(){child=spawn(process.execPath,['dist/server/server/main.js'],{env:{...process.env,NODE_ENV:'test',PORT:'3200',PUBLIC_ORIGIN:url,PERSISTENCE:'memory'},stdio:['ignore','pipe','pipe']});const current=child;await new Promise<void>((r,j)=>{current.stdout!.on('data',data=>{if(String(data).includes('Archduke listening'))r();});current.once('exit',code=>j(new Error(`Server exited ${code}`)));});}
 async function stop(){if(!child)return;const current=child;const exited=new Promise<void>(r=>current.once('exit',()=>r()));current.kill('SIGKILL');await exited;child=undefined;}
 try{await launch();const link=await create(page,url);guest=await join(browser,link,'Bea');await start([page,guest]);await peek([page,guest]);await stop();await launch();await page.reload();await expect(page.getByRole('heading',{name:'This game is no longer available'})).toBeVisible();}finally{if(guest)await guest.context().close();await stop();}
});

test('lost creation acknowledgement survives refresh and retries the same admission',async({page})=>{
 let createdCode='';const ids:string[]=[];await page.route('**/api/create',async route=>{ids.push(route.request().postDataJSON().id);const response=await route.fetch();createdCode=(await response.json()).code;await route.abort('failed');},{times:1});
 await page.goto('/');await page.getByRole('textbox',{name:'Name',exact:true}).fill('Retry host');await page.getByRole('button',{name:'Start',exact:true}).click();await expect(page.getByRole('alert')).toBeVisible();await page.reload();page.on('request',r=>{if(r.url().endsWith('/api/create'))ids.push(r.postDataJSON().id);});await page.getByRole('textbox',{name:'Name',exact:true}).fill('Retry host');await page.getByRole('button',{name:'Start',exact:true}).click();await expect(page).toHaveURL(new RegExp(`/room/${createdCode}$`));expect(ids[1]).toBe(ids[0]);await expect(page.locator('.lobby-players li')).toHaveCount(1);
});
