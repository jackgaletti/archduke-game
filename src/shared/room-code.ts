export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const roomCodePattern = new RegExp(`^[${ROOM_CODE_ALPHABET}]{6}$`, 'i');
export const isRoomCode = (value:unknown):boolean =>
 typeof value==='string' && value.length===6 && roomCodePattern.test(value);
