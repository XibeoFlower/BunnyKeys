// BunnyKeys - keymaps (source: nanoMIDIPlayer by NotHammer043, MIT license)
// Roblox piano QWERTY mapping — 61-key, 88-key extension, velocity ladder, drums.

// 61-key map: MIDI note -> keyboard char (uppercase / !@#$ = shift + base key)
const KEY61 = {
  36: '1', 37: '!', 38: '2', 39: '@', 40: '3', 41: '4', 42: '$', 43: '5', 44: '%', 45: '6',
  46: '^', 47: '7', 48: '8', 49: '*', 50: '9', 51: '(', 52: '0',
  53: 'q', 54: 'Q', 55: 'w', 56: 'W', 57: 'e', 58: 'E', 59: 'r', 60: 't', 61: 'T', 62: 'y',
  63: 'Y', 64: 'u', 65: 'i', 66: 'I', 67: 'o', 68: 'O', 69: 'p', 70: 'P',
  71: 'a', 72: 's', 73: 'S', 74: 'd', 75: 'D', 76: 'f', 77: 'g', 78: 'G', 79: 'h', 80: 'H',
  81: 'j', 82: 'J', 83: 'k', 84: 'l', 85: 'L',
  86: 'z', 87: 'Z', 88: 'x', 89: 'c', 90: 'C', 91: 'v', 92: 'V', 93: 'b', 94: 'B', 95: 'n', 96: 'm',
};

// 88-key extension (Roblox piano readable ranges)
const LOW88 = {
  21: '1', 22: '2', 23: '3', 24: '4', 25: '5', 26: '6', 27: '7', 28: '8', 29: '9', 30: '0',
  31: 'q', 32: 'w', 33: 'e', 34: 'r', 35: 't',
};
const HIGH88 = {
  97: 'y', 98: 'u', 99: 'i', 100: 'o', 101: 'p', 102: 'a', 103: 's', 104: 'd',
  105: 'f', 106: 'g', 107: 'h', 108: 'j',
};

// velocity ladder: velocity -> key tapped with alt (32 steps, from nanoMIDIPlayer)
const VELOCITY_MAP = {
  0: '1', 4: '2', 8: '3', 12: '4', 16: '5', 20: '6', 24: '7', 28: '8', 32: '9', 36: '0',
  40: 'q', 44: 'w', 48: 'e', 52: 'r', 56: 't', 60: 'y', 64: 'u', 68: 'i', 72: 'o', 76: 'p',
  80: 'a', 84: 's', 88: 'd', 92: 'f', 96: 'g', 100: 'h', 104: 'j', 108: 'k',
  112: 'l', 116: 'z', 120: 'x', 124: 'c',
};

// drums: GM note -> drum name (nanoMIDIPlayer drumsWindows.py)
const DRUM_NOTES = {
  35: 'Kick', 36: 'Kick 2', 38: 'Snare', 40: 'Snare 2', 37: 'Side stick',
  42: 'Closed hat', 44: 'Pedal hat', 46: 'Open hat',
  48: 'Tom hi-mid', 50: 'Tom high', 45: 'Low tom', 47: 'Low-mid tom', 60: 'Tom', 62: 'Tom 2',
  49: 'Crash right', 55: 'Crash left', 57: 'Splash crash', 52: 'China crash',
  51: 'Ride', 53: 'Ride bell', 39: 'Cowbell',
};
// GM note -> key (drumsMap from nanoMIDIPlayer defaultConfig.json)
const DRUM_NOTE_TO_KEY = {
  35: 'b', // kick
  36: 'n', // kick2
  38: 'c', // snare
  40: 'v', // snare2
  37: 's', // snareSide
  42: 'x', // closed Hi-Hat
  44: 'm', // closed Hi-Hat2 (pedal)
  46: 'z', // open Hi-Hat
  48: 'd', // tom1
  50: 'f', // tom1_2
  45: 'g', // lowTom
  47: 'd', // lowMidTom
  60: 'g', // tom
  62: 'h', // tom2_2
  49: 'r', // rightCrash
  55: 'e', // leftCrash
  57: 'w', // splashCrash
  52: 'o', // crashChina
  51: 'u', // ride
  53: 'i', // rideBell
  39: 'a', // cowbell
};

const DEFAULT_HOTKEYS = {
  play: 'F1', stop: 'F2', pause: 'F3', speedup: 'F4', slowdown: 'F5', panic: 'F6', mini: 'F8',
};

const SHIFT_SYMBOLS_SET = new Set(['!', '@', '#', '$', '%', '^', '&', '*', '(', ')']);
const SHIFTED_TO_BASE = { '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0' };

// note -> key considering the 88 keys option; returns char or null
function noteToKey(note, use88) {
  if (use88 && LOW88[note] !== undefined) return LOW88[note];
  if (use88 && HIGH88[note] !== undefined) return HIGH88[note];
  return KEY61[note] || null;
}

// base (unshifted) key char for a mapped char
function baseOf(ch) {
  if (!ch) return null;
  if (SHIFT_SYMBOLS_SET.has(ch)) return SHIFTED_TO_BASE[ch];
  if (ch >= 'A' && ch <= 'Z') return ch.toLowerCase();
  return ch;
}

function velocityKey(vel) {
  const thresholds = Object.keys(VELOCITY_MAP).map(Number).sort((a, b) => a - b);
  let chosen = 0;
  for (const t of thresholds) if (vel >= t) chosen = t;
  return VELOCITY_MAP[chosen];
}

// QWERTY rows for the visual keyboard
const QWERTY_ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm'],
];

// every note in range -> key (for visual keyboard / fold calculations)
function fullNoteKeyMap(use88) {
  const map = {};
  const range = use88 ? [21, 108] : [36, 96];
  for (let n = range[0]; n <= range[1]; n++) {
    const k = noteToKey(n, use88);
    if (k) map[n] = k;
  }
  return map;
}

window.BK_KEYMAP = {
  KEY61, LOW88, HIGH88, VELOCITY_MAP, DRUM_NOTES, DRUM_NOTE_TO_KEY,
  DEFAULT_HOTKEYS, QWERTY_ROWS,
  noteToKey, baseOf, velocityKey, fullNoteKeyMap,
};
