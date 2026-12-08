import { test, expect, type Page, type Browser } from '@playwright/test';
import { createApp } from '../../src/server/app';
import { config } from '../../src/server/config';
import { deck, assertCards } from '../../src/engine/model';
import { addToHand } from '../../src/engine/hand';
import { create, join, state, clean, turn } from './helpers';

async function setup(page:Page,browser:Browser,count:number){
 const app=createApp(config({PUBLIC_ORIGIN:'http://localhost:3102',PORT:'3102',NODE_ENV:'test'}),undefined,{now:Date.now,randomInt:n=>n-1,motion:500,delay:1000,peek:3000,grace:60000,restart:1000});
 await new Promise<void>(r=>app.http.listen(3102,r));const pages=[page],link=await create(page,'http://localhost:3102','jack');
 for(let i=1;i<count;i++)pages.push(await join(browser,link,i===1?'jgjpqy':`Player ${i+1}`));
 await expect(page.locator('.turn-seat,[aria-current=true]')).toHaveCount(0);
 const room=app.rooms.rooms.get(state(page).room)!;
 await app.rooms.transaction(room,({state:s})=>{
  const cards=deck();s.players.forEach((p,index)=>{p.slots=[];for(let i=0;i<(index===2?8:4);i++)addToHand(p,{card:cards.pop()!,rev:1});});
  s.game=1;s.round=1;s.phase='INTER_TURN';s.open=true;s.window='nameplate-window';s.next=s.players[0].id;s.deck=cards;s.discard=[s.deck.pop()!];s.seq++;assertCards(s);
 });
 await expect(page.locator('.game')).toBeVisible();
 await expect(page.locator('.seat-heading .turn-triangle, .seat-heading img')).toHaveCount(0);
 return {app,room,pages,close:async()=>{for(const p of pages.slice(1))await p.context().close();await app.close();}};
}
const geometry=(page:Page)=>page.locator('.seat .seat-heading,.seat .card-grid,.seat [data-slot]').evaluateAll(els=>els.map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};}));

const navy = 'rgb(27, 30, 67)';
const white = 'rgb(255, 255, 255)';
const transparent = 'rgba(0, 0, 0, 0)';

async function expectNames(page: Page, next: string, caller?: string) {
 const current = page.locator('.seat[aria-current=true]');
 await expect(current).toHaveCount(next ? 1 : 0);
 if (next) await expect(current).toHaveAttribute('data-seat', next);
 await expect(page.locator('.caller-crown')).toHaveCount(caller?1:0);
 const ids = state(page).players.map(p => p.id);
 await expect.poll(() => page.locator('.seat').evaluateAll(seats => Object.fromEntries(seats.map(seat => {
  const name = seat.querySelector('.player-name')!;
  const plate = seat.querySelector('.name-mark')!;
  return [seat.getAttribute('data-seat'), [getComputedStyle(name).color, getComputedStyle(plate).backgroundColor]];
 })))).toEqual(Object.fromEntries(ids.map(id => [
  id, [id === next ? white : navy, id === next ? navy : transparent]
 ])));
 if(caller){
  const name=page.locator(`[data-seat="${caller}"] .player-name`);
  await expect(name).toHaveCSS('text-shadow','none');
  await expect(name.locator('.caller-crown')).toBeInViewport({ratio:1});
  const crown=await name.locator('img').evaluate((img:HTMLImageElement)=>({loaded:img.complete&&img.naturalWidth>0,right:img.getBoundingClientRect().right}));
  expect(crown.loaded).toBe(true);
  const text=(await name.locator('.name-text').boundingBox())!;
  expect(text.x-crown.right).toBeCloseTo(8,1);
 }
}

for (const count of [2, 3, 4, 5, 6]) test(`${count} players: the crown marks the caller while the plate follows remaining turns`, async ({page, browser}) => {
 const f = await setup(page, browser, count);
 try {
  const ids = state(page).players.map(p => p.id);
  const nodes = await page.locator('.seat .player-name').elementHandles();
  for (const [width, height] of [[1440, 900], [820, 1180], [390, 844]]) {
   await page.setViewportSize({width, height});
   await expect(page.locator('.game')).toHaveAttribute('data-layout-width', String(width));
   await expect(page.locator('.game')).toHaveAttribute('data-layout-height', String(height));
   await expect(page.locator('.game')).not.toHaveClass(/resizing/);
   const before = await geometry(page);

   for (const [next, caller] of [[ids[0]], [ids[1], ids[0]], [ids[0], ids[0]], ['', ids[0]], [ids.at(-1)!]]) {
    await f.app.rooms.transaction(f.room, ({state: s}) => { s.next = next; s.caller = caller; s.finalTurns=caller&&next&&next!==caller?[next]:[]; s.seq++; });
    for (const p of f.pages) await expectNames(p, next===caller?'':next, caller);
    expect(await geometry(page)).toEqual(before);
    if (next&&next!==caller) {
     const plate = page.locator('.turn-seat .name-mark');
     expect(await plate.evaluate(el => el.getAnimations({subtree: true}).length)).toBe(0);
    }
   }
   for (const node of nodes) expect(await node.evaluate(el => el.isConnected)).toBe(true);
   await page.screenshot({path: `artifacts/turn-nameplate-${count}-${width}.png`});
  }
  await page.reload();
  await expectNames(page, ids.at(-1)!);
  clean(f.pages);
 } finally { await f.close(); }
});

test('the last discard clears the plate while its Peek is pending and through scoring',async({page,browser})=>{
 const f=await setup(page,browser,2);
 try{
  const [host,guest]=f.pages,caller=state(host).you,last=state(guest).you;
  await turn(f.pages);
  await host.getByRole('button',{name:'ARCHDUKE!',exact:true}).click();
  for(const viewer of f.pages)await expectNames(viewer,last,caller);
  const peekSlot=f.room.data.state.players[1].slots.findIndex(slot=>slot.card?.value===12);
  expect(peekSlot).toBeGreaterThanOrEqual(0);
  await guest.getByRole('button',{name:'Draw from draw pile',exact:true}).click();
  for(const viewer of f.pages)await expectNames(viewer,last,caller);
  await guest.locator(`.own [data-slot="${peekSlot}"]`).click();
  for(const viewer of f.pages){
   await expect(viewer.locator('.game')).toHaveAttribute('data-phase','FINAL_MATCH_WINDOW');
   await expectNames(viewer,'',caller);
   await expect(viewer.locator('.game > [role=status]')).toBeEmpty();
  }
  await guest.getByRole('button',{name:'Skip effect'}).click();
  for(const viewer of f.pages){
   await expect(viewer.locator('.game')).toHaveAttribute('data-phase','ROUND_RESULTS');
   await expectNames(viewer,'',caller);
   await viewer.getByRole('button',{name:'Next',exact:true}).click();
   await viewer.getByRole('dialog').getByRole('button',{name:'Next',exact:true}).click();
   await expect(viewer.locator('.caller-crown,.turn-seat')).toHaveCount(0);
  }
  clean(f.pages);
 }finally{await f.close();}
});

test('nameplate fits above each hand and leaves cards reachable', async ({page, browser}) => {
 const f = await setup(page, browser, 2);
 try {
  for (const [width, height] of [[1440, 900], [820, 1180], [390, 844]]) {
   await page.setViewportSize({width, height});
   await expect(page.locator('.game')).toHaveAttribute('data-layout-width', String(width));
   await expect(page.locator('.game')).not.toHaveClass(/resizing/);
   for (const player of state(page).players) {
    await f.app.rooms.transaction(f.room, ({state: s}) => { s.next = player.id; s.seq++; });
    const seat = page.locator('.turn-seat');
    await expect(seat).toHaveAttribute('data-seat', player.id);
    const plate = seat.locator('.name-mark');
    const box = (await plate.boundingBox())!;
    const hand = (await seat.locator('.card-grid').boundingBox())!;
    const name = (await seat.locator('.player-name').boundingBox())!;
    expect(box.x + box.width / 2).toBeCloseTo(hand.x + hand.width / 2, 1);
    expect(name.x + name.width / 2).toBeCloseTo(box.x + box.width / 2, 1);
    expect(hand.y - (box.y + box.height)).toBeGreaterThanOrEqual(3);
    expect(hand.y - (box.y + box.height)).toBeLessThanOrEqual(10);
    const otherHand=(await page.locator('.opponent .card-grid').first().boundingBox())!;
    const shortNameWidth=player.id===state(page).you?Math.min(otherHand.width,.85*hand.width):otherHand.width;
    expect(box.width).toBeCloseTo(shortNameWidth,1);
    const gaps=await page.locator('.seat').evaluateAll(seats=>seats.map(s=>s.querySelector('.card-grid')!.getBoundingClientRect().top-s.querySelector('.name-mark')!.getBoundingClientRect().bottom));
    expect(Math.max(...gaps)-Math.min(...gaps)).toBeLessThan(1);
    await expect(plate).toHaveCSS('background-image', 'none');
    await expect(plate).toHaveCSS('box-shadow', 'none');
    await expect(plate).toHaveCSS('border-style', 'none');
    await expect(seat.locator('.player-name')).toHaveCSS('filter', 'none');
    const ink = await seat.locator('.player-name').evaluate(el => {
     const bounds = el.getBoundingClientRect(), style = getComputedStyle(el);
     const ctx = document.createElement('canvas').getContext('2d')!;
     ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
     const glyphs = ctx.measureText(el.textContent!);
     const baseline = bounds.y + parseFloat(style.paddingTop)
      + (parseFloat(style.lineHeight) + glyphs.fontBoundingBoxAscent - glyphs.fontBoundingBoxDescent) / 2;
     return {top: baseline - glyphs.actualBoundingBoxAscent, bottom: baseline + glyphs.actualBoundingBoxDescent};
    });
    expect(ink.top).toBeGreaterThan(box.y);
    expect(ink.bottom).toBeLessThan(box.y + box.height);
    const firstCard = seat.locator('.card-grid > .card').first();
    expect(await firstCard.evaluate(el => {
     const r = el.getBoundingClientRect();
     return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
   }
  }
  clean(f.pages);
 } finally { await f.close(); }
});
