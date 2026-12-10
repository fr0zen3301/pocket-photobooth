export function parseRoomCode(value) {
  const code = value.trim();
  return /^[a-zA-Z]{4}$/.test(code) ? code.toUpperCase() : null;
}

export const ROOM_CODE_ERROR = 'Enter a 4-letter room code (A–Z).';
