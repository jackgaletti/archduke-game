import { describe, expect, it } from 'vitest';
import { cardDestinations, previousFlights } from '../src/client/card-destinations';
import type { Movement } from '../src/shared/protocol';

const move = (id:string, kind:string, from:string, to:string, fields:Partial<Movement> = {}): Movement =>
 ({id,kind,from,to,start:0,end:500,...fields});

describe('stationary card paint',()=>{
 it('holds both destinations of an untagged swap and releases a newly landed occupant independently',()=>{
  const swap=move('1','swap','A:2','B:1');
  const give=move('2','give','draw','A:4');
  const incoming=move('3','replace','held:B','B:1');
  const {inFlight}=cardDestinations({},[swap,give,incoming],[swap,give]);
  expect(inFlight('A:2','previously-peeked-card')).toBe(true);
  expect(inFlight('A:4')).toBe(true);
  expect(inFlight('B:1')).toBeUndefined();
  expect(inFlight('held:B')).toBeUndefined();
 });
 it('chains the pulled discard through the held slot, while the displaced hand card can travel independently',()=>{
  const moves=[
   move('1','deal','draw','A:0'),
   move('2','match','B:0','discard'),
   move('3','draw','discard','held:A'),
   move('4','replace','held:A','A:0'),
   move('5','discard','A:0','discard')
  ];
  const previous=previousFlights(moves);
  expect(previous.get('3')).toEqual(['2']);
  expect(previous.get('4')).toEqual(['3']);
  expect(previous.get('5')).toEqual(['1']);
 });
 it('keeps the previous pile face until each arrival lands, including when the top two faces are equal',()=>{
  const first=move('1','discard','A:2','discard',{under:4,value:0});
  const second=move('2','match','B:1','discard',{under:0,value:0});
  const moves=[first,second];
  expect(cardDestinations({discard:0},moves,moves).discard?.value).toBe(4);
  expect(cardDestinations({discard:0},moves,[second]).discard?.value).toBe(0);
 });
 it('accounts for a discard draw that already consumed an untagged arrival',()=>{
  const flip=move('1','match','A:2','discard',{under:4,value:0});
  const draw=move('2','draw','discard','held:B');
  const incoming=move('3','discard','B:1','discard',{under:4,value:7});
  expect(cardDestinations({discard:7},[flip,draw,incoming],[flip]).discard?.value).toBe(7);
  expect(cardDestinations({discard:4},[flip,draw],[flip,draw]).discard?.value).toBe(4);
 });
 it('retains the under-card if a new snapshot prunes layers while the local flip is still running',()=>{
  const flip=move('1','discard','A:2','discard',{cardId:'outgoing',under:4,value:7});
  const view={discard:7,discardLayers:[{cardId:'outgoing',value:7}]};
  expect(cardDestinations(view,[flip],[flip]).discard?.value).toBe(4);
  expect(cardDestinations(view,[flip],[]).discard).toEqual(view.discardLayers[0]);
 });
});
