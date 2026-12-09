import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { createApp } from '../../src/server/app';
import { config } from '../../src/server/config';
import { project } from '../../src/engine/engine';
import type { View } from '../../src/shared/protocol';
import { clean, create, join, start, state } from './helpers';

function withoutTravelIds(view: View) {
 // This is the projection used by rooms opened before movement IDs referenced cards.
 delete view.discardLayers;
 if (view.held) delete view.held.cardId;
 for (const p of view.players) for (const slot of p.slots) delete slot.cardId;
 for (const m of view.movements) { delete m.cardId; delete m.returnCardId; }
 return view;
}

// Compare the actual pixels with a reference that suppresses just the stationary face.
// The flying card, its flip, the board and all slot geometry are identical in both captures.
async function paintsCard(page: Page, area: string, faces: string) {
 const clip = (await page.locator(area).boundingBox())!;
 const actual = await page.screenshot({ clip });
 const blank = await page.screenshot({ clip, style: `${faces} { visibility: hidden !important }` });
 const [before,after] = await Promise.all([actual,blank].map(image => sharp(image).removeAlpha().raw().toBuffer()));
 let changed = 0;
 for (let i = 0; i < before.length; i += 3) {
  if (Math.abs(before[i]-after[i])+Math.abs(before[i+1]-after[i+1])+Math.abs(before[i+2]-after[i+2]) > 30) changed++;
 }
 // Ignore subpixel edge noise. Even the narrowest hand card fills much more than 1% of its grid.
 return changed > before.length/3 * 0.01;
}

for (const legacy of [false, true]) test(`deal and flip wait for local landing on both seats (${legacy ? 'older' : 'current'} room snapshots)`, async ({ page, browser }) => {
 let now = Date.now();
 const port = 3103, url = `http://localhost:${port}`;
 const app = createApp(config({ PUBLIC_ORIGIN:url, PORT:String(port), NODE_ENV:'test' }), undefined,
  { now:()=>now, randomInt:n=>n-1, motion:500, delay:1000, peek:3000, grace:60000, restart:1000 });
 await new Promise<void>(resolve => app.http.listen(port, resolve));
 const link = await create(page,url), guest = await join(browser,link,'Bea'), pages = [page,guest];
 try {
  const room = app.rooms.rooms.get(state(page).room)!;
  if (legacy) {
   const publish = room.publish;
   room.publish = project => publish(id => withoutTravelIds(project(id)));
  }
  for (const p of pages) {
   await p.clock.install({time:now-1000});
   await p.clock.pauseAt(now);
   await p.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function(...args) {
     const a = animate.apply(this,args);
     if (this.closest('.flying-card')) a.pause();
     return a;
    };
   });
  }
  now++;
  for (const p of pages) {
   await p.clock.runFor(1);
   await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
   await expect.poll(()=>state(p).serverNow).toBe(now);
  }
  const advance = async (ms:number) => {
   now += ms;
   await Promise.all(pages.map(p => p.clock.runFor(ms)));
   await app.rooms.timers();
   room.publish(id=>project(room.data.state,app.rooms.deps,id));
   for (const p of pages) await expect.poll(()=>state(p).serverNow).toBe(now);
  };
  async function frame(kind:string,time:number|'land',destination?:string) {
   for (const p of pages) {
    const flights = p.locator(`[data-motion="${kind}"]${destination ? `[data-to="${destination}"]` : ''}`);
    await expect(flights.first()).toBeAttached();
    await flights.evaluateAll((nodes,t) => {
     for (const node of nodes) for (const a of node.getAnimations({subtree:true})) {
      if (t === 'land') a.finish(); else a.currentTime = t;
     }
    },time);
   }
  }
  await start(pages);
  for (const p of pages) await expect(p.locator('[data-motion=deal]')).toHaveCount(8);
  await frame('deal',180);
  await advance(700); // The server permits Flip. Local flights are still midair.
  for (const p of pages) {
   await expect(p.locator('[data-motion=deal]')).toHaveCount(8);
   for (const seat of ['.own','.opponent']) {
    const grid = seat+' .card-grid';
    expect(await paintsCard(p,grid,grid+' .card-face')).toBe(false);
   }
  }
  const destination = state(page).you+':0';
  await frame('deal','land',destination);
  for (const p of pages) {
   const landed = `[data-endpoint="${destination}"]`;
   await expect(p.locator(landed+' > .card-face')).toBeVisible();
   await expect(p.locator('[data-motion=deal]')).toHaveCount(7);
   expect(await paintsCard(p,landed,landed+' > .card-face')).toBe(true);
  }
  await frame('deal','land');
  for(const p of pages)await p.getByRole('button',{name:'Flip',exact:true}).click();
  await advance(state(page).initialPeek!.finishAt-now);
  for (const p of pages) await expect(p.locator('[data-motion=initial-discard]')).toHaveCount(1);
  await frame('initial-discard',180);
  // Pass the deadline and the server's recent-movement retention, then deliver a fresh snapshot.
  await advance(1200);
  await app.rooms.transaction(room,({state:s})=>{s.seq++;});
  for (const p of pages) {
   await expect.poll(()=>state(p).movements.some(m=>m.kind==='initial-discard')).toBe(false);
   await expect(p.locator('[data-endpoint=discard] > .card-face')).toHaveCount(0);
   const flip = p.locator('[data-motion=initial-discard] .card-face');
   const angle = await flip.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).m11);
   expect(angle).toBeGreaterThan(-1);expect(angle).toBeLessThan(1);
   expect(await paintsCard(p,'[data-endpoint=discard]','[data-endpoint=discard] > .card-face')).toBe(false);
  }
  await frame('initial-discard','land');
  for (const p of pages) {
   await expect(p.locator('[data-motion=initial-discard]')).toHaveCount(0);
   expect(await paintsCard(p,'[data-endpoint=discard]','[data-endpoint=discard] > .card-face')).toBe(true);
  }
  const actor = pages.find(p=>state(p).you===state(p).next)!;
  await actor.locator('[data-endpoint=draw]').click();await frame('draw',180);
  const held = '.pending-card.occupied';
  for (const p of pages) {
   expect(await paintsCard(p,held,held+' > .card-face')).toBe(false);
   if (p!==actor) await expect(p.locator(held+' .card-front img')).toHaveCount(0);
  }
  await advance(550);await frame('draw','land');
  for (const p of pages) {
   await expect(p.locator('[data-motion=draw]')).toHaveCount(0);
   expect(await paintsCard(p,held,held+' > .card-face')).toBe(true);
  }
  await actor.locator('.own .pending-card').click();
  await frame('discard',160);
  const next = pages.find(p=>p!==actor)!;
  const nextPile=next.locator('[data-endpoint=discard]');
  await advance(2100);
  await expect(nextPile).toBeDisabled();
  const discardId=state(next).pendingDiscardLanding!;
  expect(discardId).toBeTruthy();
  const nextFlight=next.locator('[data-motion=discard]');
  await nextFlight.evaluate(el=>el.getAnimations({subtree:true}).forEach(a=>a.finish()));
  await expect.poll(()=>state(next).pendingDiscardLanding).toBeUndefined();
  expect(state(next).unlockAt).toBe(now+1000);
  await advance(999);await expect(nextPile).toBeDisabled();
  await advance(1);await nextPile.click();
  for(const p of pages)await expect.poll(()=>state(p).held?.owner).toBe(state(next).you);
  // The outgoing player's slower animation can finish independently.
  await actor.locator('[data-motion=discard]').evaluate(el=>el.getAnimations({subtree:true}).forEach(a=>a.finish()));
  await frame('draw',200);
  for (const p of pages) {
   await expect(p.locator('[data-motion=discard]')).toHaveCount(0);
   expect(await paintsCard(p,held,held+' > .card-face')).toBe(false);
  }
  await advance(550);await frame('draw','land');
  for (const p of pages) await expect(p.locator(held+' > .card-face')).toBeVisible();
  for (const p of pages) await p.emulateMedia({reducedMotion:'reduce'});
  const replacement = `[data-endpoint="${state(next).you}:0"]`;
  await next.locator(replacement).click();
  for (const p of pages) {
   await expect(p.locator('[data-motion=replace]')).toHaveCount(0);
   await expect(p.locator(replacement+' > .card-face')).toBeHidden();
   expect(await paintsCard(p,replacement,replacement+' > .card-face')).toBe(false);
  }
  await advance(650);
  for (const p of pages) await expect(p.locator(replacement+' > .card-face')).toBeVisible();
  clean(pages);
 } finally { await guest.context().close(); await app.close(); }
});
