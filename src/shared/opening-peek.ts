export const OPENING_FLIP_MS = 360;
export const OPENING_VIEW_MS = 2000;
export type FlipTiming = {revealAt:number;hideAt:number;finishAt:number};
export type OpeningFlip = FlipTiming & {slot:number};
