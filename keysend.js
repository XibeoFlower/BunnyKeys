// BunnyKeys - cross-platform key sender (main process)
// Windows : koffi -> user32 SendInput (exact nanoMIDIPlayer behaviour)
// macOS   : koffi -> CoreGraphics CGEventPost (fallback: osascript)
// Linux   : xdotool keydown/keyup (external binary, documented in README)
const { spawnSync } = require('child_process');

// ---------- tables ----------
// Windows virtual-key codes
const VK = {
  '1': 0x31, '2': 0x32, '3': 0x33, '4': 0x34, '5': 0x35,
  '6': 0x36, '7': 0x37, '8': 0x38, '9': 0x39, '0': 0x30,
  space: 0x20, shift: 0x10, ctrl: 0x11, alt: 0x12, enter: 0x0d, tab: 0x09,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
  f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7a, f12: 0x7b,
};
for (let i = 0; i < 26; i++) VK[String.fromCharCode(97 + i)] = 0x41 + i; // a..z

// macOS key codes (CGEvent)
const MAC_KC = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9,
  b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17,
  '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23, '=': 24, '9': 25,
  '7': 26, '-': 27, '8': 28, '0': 29, o: 31, u: 32, i: 33, p: 34,
  l: 37, j: 38, k: 40, n: 45, m: 46,
  space: 49, shift: 56, ctrl: 59, alt: 58, enter: 36, tab: 48,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98,
  f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
};

// xdotool keysym names
const X11_NAME = {};
for (let i = 0; i < 26; i++) X11_NAME[0x41 + i] = String.fromCharCode(97 + i);
for (let i = 1; i <= 9; i++) X11_NAME[0x30 + i] = String(i);
X11_NAME[0x30] = '0';
X11_NAME[0x20] = 'space';
X11_NAME[0x10] = 'Shift_L';
X11_NAME[0x11] = 'Control_L';
X11_NAME[0x12] = 'Alt_L';
for (let i = 1; i <= 12; i++) X11_NAME[0x70 + i - 1] = 'F' + i;

// "!" -> shift+1 etc.
const SHIFT_SYMBOLS = { '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0' };

function normalizeKey(key) {
  if (key === undefined || key === null) return null;
  const k = String(key);
  if (k.length === 1) {
    if (SHIFT_SYMBOLS[k]) return { base: SHIFT_SYMBOLS[k], shift: true };
    if (/[A-Z]/.test(k)) return { base: k.toLowerCase(), shift: true };
    return { base: k.toLowerCase(), shift: false };
  }
  return { base: k.toLowerCase(), shift: false };
}

class KeySender {
  constructor() {
    this.platform = process.platform;
    this.held = new Set();        // base keys currently down
    this.shiftUsers = new Set();  // keys that need shift
    this.shiftDown = false;
    this.backend = null;
    this._init();
  }

  _init() {
    if (this.platform === 'win32') this.backend = this._initWindows();
    else if (this.platform === 'darwin') this.backend = this._initMac();
    else if (this.platform === 'linux') this.backend = this._initLinux();
  }

  _initWindows() {
    try {
      const koffi = require('koffi');
      const user32 = koffi.load('user32.dll');
      const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
        wVk: 'uint16', wScan: 'uint16', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t',
      });
      const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
        dx: 'int32', dy: 'int32', mouseData: 'uint32', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t',
      });
      const HARDWAREINPUT = koffi.struct('HARDWAREINPUT', { uMsg: 'uint32', wParamL: 'uint16', wParamH: 'uint16' });
      const U = koffi.union('BK_INPUT_U', { ki: KEYBDINPUT, mi: MOUSEINPUT, hi: HARDWAREINPUT });
      const INPUT = koffi.struct('BK_INPUT', { type: 'uint32', u: U });
      const SendInput = user32.func('SendInput', 'int', 'int', koffi.pointer(INPUT), 'int');
      const SIZEOF = koffi.sizeof(INPUT);
      const KEYEVENTF_KEYUP = 0x0002;
      const send = (vk, up) => {
        const input = {
          type: 1,
          u: { ki: { wVk: vk, wScan: 0, dwFlags: up ? KEYEVENTF_KEYUP : 0, time: 0, dwExtraInfo: 0 } },
        };
        SendInput(1, [input], SIZEOF);
      };
      return {
        name: 'SendInput (user32.dll)',
        down: (vk) => send(vk, false),
        up: (vk) => send(vk, true),
      };
    } catch (err) {
      // PowerShell fallback (slow but works without koffi)
      const ps = (script) => {
        try {
          spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 3000 });
        } catch (e) { /* ignore */ }
      };
      return {
        name: 'PowerShell keybd_event (fallback)',
        down: (vk) => ps(`Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);' -Name BK -Namespace W; [W.BK]::keybd_event(${'0x' + vk.toString(16)},0,0,[UIntPtr]::Zero)`),
        up: (vk) => ps(`Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);' -Name BK -Namespace W; [W.BK]::keybd_event(${'0x' + vk.toString(16)},0,2,[UIntPtr]::Zero)`),
      };
    }
  }

  _initMac() {
    try {
      const koffi = require('koffi');
      const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');
      const CGEventCreateKeyboardEvent = cg.func('CGEventCreateKeyboardEvent', 'void*', 'void*', 'uint32', 'bool');
      const CGEventSetFlags = cg.func('CGEventSetFlags', 'void', 'void*', 'uint64');
      const CGEventPost = cg.func('CGEventPost', 'void', 'uint32', 'void*');
      const CFRelease = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation').func('CFRelease', 'void', 'void*');
      const kCGHIDEventTap = 0;
      const kCGEventFlagMaskShift = 0x00020000;
      const send = (kc, up, flags) => {
        const ev = CGEventCreateKeyboardEvent(null, kc, !up);
        if (!ev) return;
        if (flags) CGEventSetFlags(ev, BigInt(flags));
        CGEventPost(kCGHIDEventTap, ev);
        CFRelease(ev);
      };
      return {
        name: 'CGEvent (CoreGraphics)',
        down: (vk) => {
          const kc = MAC_KC_BY_VK[vk];
          if (kc !== undefined) send(kc.kc, false, kc.mod);
        },
        up: (vk) => {
          const kc = MAC_KC_BY_VK[vk];
          if (kc !== undefined) send(kc.kc, true, 0);
        },
      };
    } catch (err) {
      const osa = (script) => {
        try { spawnSync('osascript', ['-e', script], { timeout: 3000 }); } catch (e) { /* ignore */ }
      };
      return {
        name: 'osascript key code (fallback; grant Accessibility permission)',
        down: (vk) => {
          const kc = MAC_KC_BY_VK[vk];
          if (kc !== undefined) osa(`tell application "System Events" to key down (key code ${kc.kc})`);
        },
        up: (vk) => {
          const kc = MAC_KC_BY_VK[vk];
          if (kc !== undefined) osa(`tell application "System Events" to key up (key code ${kc.kc})`);
        },
      };
    }
  }

  _initLinux() {
    const probe = spawnSync('which', ['xdotool'], { timeout: 3000 });
    const ok = probe.status === 0;
    const run = (args) => {
      try { spawnSync('xdotool', args, { timeout: 2000 }); } catch (e) { /* ignore */ }
    };
    if (!ok) {
      return { name: 'xdotool (NOT INSTALLED — run: sudo apt install xdotool)', down: () => {}, up: () => {} };
    }
    return {
      name: 'xdotool',
      down: (vk) => { const n = X11_NAME[vk]; if (n) run(['keydown', n]); },
      up: (vk) => { const n = X11_NAME[vk]; if (n) run(['keyup', n]); },
    };
  }

  describe() {
    return this.backend ? this.backend.name : 'none';
  }

  // press a mapped char / special key; shift handled automatically
  press(key) {
    const norm = normalizeKey(key);
    if (!norm) return;
    const vk = VK[norm.base];
    if (vk === undefined) return;
    const id = norm.base;
    if (this.held.has(id)) return;
    this.held.add(id);
    if (norm.shift) {
      this.shiftUsers.add(id);
      if (!this.shiftDown) {
        this.backend.down(VK.shift);
        this.shiftDown = true;
      }
    }
    this.backend.down(vk);
  }

  release(key) {
    const norm = normalizeKey(key);
    if (!norm) return;
    const vk = VK[norm.base];
    if (vk === undefined) return;
    const id = norm.base;
    if (!this.held.has(id)) return;
    this.held.delete(id);
    this.backend.up(vk);
    if (this.shiftUsers.has(id)) {
      this.shiftUsers.delete(id);
      if (this.shiftUsers.size === 0 && this.shiftDown) {
        this.backend.up(VK.shift);
        this.shiftDown = false;
      }
    }
  }

  // release everything (panic key / stop)
  panic() {
    for (const id of Array.from(this.held)) {
      const vk = VK[id];
      if (vk !== undefined) this.backend.up(vk);
    }
    this.held.clear();
    if (this.shiftDown) {
      this.backend.up(VK.shift);
      this.shiftDown = false;
    }
    this.shiftUsers.clear();
  }

  probe() {
    return {
      ok: !!this.backend && !/NOT INSTALLED/.test(this.backend.name),
      backend: this.describe(),
      platform: this.platform,
    };
  }
}

// reverse tables: VK -> mac key code (+ modifier)
const MAC_KC_BY_VK = {};
for (const [ch, code] of Object.entries(MAC_KC)) {
  const vk = VK[ch];
  if (vk !== undefined) MAC_KC_BY_VK[vk] = { kc: code, mod: 0 };
}
// shifted symbols: base key with shift modifier
for (const [sym, base] of Object.entries(SHIFT_SYMBOLS)) {
  const vk = VK[base];
  if (vk !== undefined) MAC_KC_BY_VK[vk] = { kc: MAC_KC[base], mod: 0x00020000 };
}
// uppercase letters share VK with lowercase; press() handles shift for us.

module.exports = { KeySender, normalizeKey };
