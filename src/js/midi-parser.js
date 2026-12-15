// BunnyKeys - Standard MIDI File parser (pure JS, zero dependencies)
// Supports SMF type 0/1, running status, tempo map, sustain CC64,
// note on/off pairing, channel 10 (drums).
window.BK_MIDI = (function () {
  class Reader {
    constructor(buf) {
      this.u8 = new Uint8Array(buf);
      this.pos = 0;
    }
    u8v() { return this.u8[this.pos++]; }
    u16() { const v = (this.u8[this.pos] << 8) | this.u8[this.pos + 1]; this.pos += 2; return v; }
    u32() {
      const v = (this.u8[this.pos] << 24) | (this.u8[this.pos + 1] << 16) | (this.u8[this.pos + 2] << 8) | this.u8[this.pos + 3];
      this.pos += 4;
      return v >>> 0;
    }
    str(n) { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(this.u8[this.pos++]); return s; }
    skip(n) { this.pos += n; }
    vlq() {
      let v = 0;
      for (;;) {
        const b = this.u8v();
        v = (v << 7) | (b & 0x7f);
        if (!(b & 0x80)) break;
      }
      return v;
    }
    eof() { return this.pos >= this.u8.length; }
  }

  function parse(buf) {
    const r = new Reader(buf);
    if (r.u32() !== 0x4d546864) throw new Error('Not a MIDI file (missing MThd)');
    const headerLen = r.u32();
    const format = r.u16();
    const trackCount = r.u16();
    const division = r.u16();
    r.skip(headerLen - 6);

    const tracks = [];
    for (let t = 0; t < trackCount && !r.eof(); t++) {
      if (r.pos + 8 > r.u8.length) break;
      const id = r.u32();
      if (id !== 0x4d54726b) break; // MTrk
      const len = r.u32();
      const end = Math.min(r.pos + len, r.u8.length);
      const events = [];
      let tick = 0;
      let runningStatus = 0;
      while (r.pos < end) {
        tick += r.vlq();
        let status = r.u8v();
        if (status < 0x80) {
          r.pos--;
          status = runningStatus;
        } else if (status < 0xf0) {
          runningStatus = status;
        }
        const type = status & 0xf0;
        const channel = status & 0x0f;
        if (status === 0xff) {
          const metaType = r.u8v();
          const mlen = r.vlq();
          const dataStart = r.pos;
          if (metaType === 0x51 && mlen === 3) {
            const tempo = (r.u8v() << 16) | (r.u8v() << 8) | r.u8v();
            events.push({ tick, kind: 'tempo', usPerBeat: tempo });
          } else if (metaType === 0x03) {
            let name = '';
            for (let i = 0; i < mlen; i++) name += String.fromCharCode(r.u8v());
            events.push({ tick, kind: 'name', name });
          } else {
            r.skip(mlen);
          }
          if (r.pos !== dataStart + mlen) r.pos = dataStart + mlen;
        } else if (status === 0xf0 || status === 0xf7) {
          const mlen = r.vlq();
          r.skip(mlen);
          runningStatus = 0;
        } else if (type === 0x90 || type === 0x80) {
          const note = r.u8v();
          const vel = r.u8v();
          if (type === 0x90 && vel > 0) events.push({ tick, kind: 'on', note, vel, channel });
          else events.push({ tick, kind: 'off', note, vel: 0, channel });
        } else if (type === 0xa0 || type === 0xb0 || type === 0xe0) {
          const a = r.u8v();
          const b = r.u8v();
          if (type === 0xb0 && a === 64) events.push({ tick, kind: 'sustain', value: b, channel });
        } else if (type === 0xc0 || type === 0xd0) {
          r.u8v();
        }
      }
      r.pos = end;
      tracks.push(events);
    }

    // tempo map: tick -> seconds
    const tempos = [{ tick: 0, usPerBeat: 500000 }];
    for (const evs of tracks) {
      for (const e of evs) if (e.kind === 'tempo') tempos.push({ tick: e.tick, usPerBeat: e.usPerBeat });
    }
    tempos.sort((a, b) => a.tick - b.tick);
    const PPQ = division & 0x8000 ? (division >> 8) : division;
    function tickToSec(tick) {
      let sec = 0;
      let lastTick = 0;
      let us = 500000;
      for (const t of tempos) {
        if (t.tick >= tick) break;
        sec += ((t.tick - lastTick) * us) / PPQ / 1e6;
        lastTick = t.tick;
        us = t.usPerBeat;
      }
      sec += ((tick - lastTick) * us) / PPQ / 1e6;
      return sec;
    }

    // merge & pair notes
    const notes = [];
    const sustain = [];
    const active = new Map();
    let duration = 0;
    let songName = '';

    const all = [];
    for (let ti = 0; ti < tracks.length; ti++) {
      for (const e of tracks[ti]) all.push(Object.assign({}, e, { track: ti }));
      for (const e of tracks[ti]) if (e.kind === 'name' && !songName && e.name) songName = e.name;
    }
    all.sort((a, b) => a.tick - b.tick);

    for (const e of all) {
      const t = tickToSec(e.tick);
      if (e.kind === 'on') {
        const key = (e.channel << 8) | e.note;
        const idx = notes.length;
        notes.push({ note: e.note, vel: e.vel, on: t, off: t, ch: e.channel, track: e.track });
        if (active.has(key)) {
          const prev = active.get(key);
          notes[prev].off = t;
        }
        active.set(key, idx);
        if (t > duration) duration = t;
      } else if (e.kind === 'off') {
        const key = (e.channel << 8) | e.note;
        const idx = active.get(key);
        if (idx !== undefined) {
          notes[idx].off = Math.max(t, notes[idx].on + 0.01);
          active.delete(key);
          if (notes[idx].off > duration) duration = notes[idx].off;
        }
      } else if (e.kind === 'sustain') {
        sustain.push({ t, value: e.value, channel: e.channel });
      }
    }
    for (const idx of active.values()) {
      if (notes[idx].off <= notes[idx].on) notes[idx].off = notes[idx].on + 0.25;
    }
    if (duration <= 0) duration = notes.length ? 1 : 0;

    return {
      format,
      trackCount: tracks.length,
      division: PPQ,
      duration,
      name: songName,
      notes,
      sustain,
    };
  }

  return { parse };
})();
