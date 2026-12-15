// BunnyKeys - playback engine (renderer)
// Real-time scheduler driven by a Web Worker so playback + key sending
// keep running while the game window is focused ("Stay in window").
//
// Mapping semantics follow nanoMIDIPlayer (NotHammer043, MIT):
//  - notes 36-96 use the 61-key map (shift for uppercase/!@#$%^*()
//  - notes 21-35 / 97-108 use the 88-key extension, sent as ctrl+key
//  - noDoubles: a base key owned by another note is released first
//  - velocity: alt + ladder key tap
//  - sustain: CC64 >= cutoff holds space
window.BK_PLAYER = (function () {
  const KM = window.BK_KEYMAP;

  const workerSrc =
    'let id=null;onmessage=e=>{if(e.data==="start"){if(id===null)id=setInterval(()=>postMessage(1),10);}' +
    'else{if(id!==null){clearInterval(id);id=null;}}};';

  class Player {
    constructor() {
      this.song = null;
      this.songName = '';
      this.playing = false;
      this.cursor = 0;       // song seconds
      this.speed = 1;
      this.startReal = 0;
      this.startSong = 0;
      this.worker = new Worker(URL.createObjectURL(new Blob([workerSrc], { type: 'application/javascript' })));
      this.worker.onmessage = () => this._pump();

      this.options = {
        use88: true,
        noDoubles: true,
        velocity: false,
        sustain: false,
        sustainCutoff: 63,
        foldRange: false,      // fold out-of-range notes into the 61-key range
        octaves: 0,            // transpose by octaves
        shortNotes: false,     // cap note length (fast songs)
        holdLength: 0,         // 0 = hold until note off; >0 = auto-release after N sec
        keepPlaying: false,    // auto-play next song in queue
        loop: false,
        loopSegment: null,     // {start, end} or null
        hands: 'both',
        fingerLimit: 11,
        drums: false,          // drum mode: channel 9 notes -> drum keys
      };

      this.noteIdx = 0;
      this.susIdx = 0;
      this.active = [];        // pending note offs [{i, off, note}]
      this.owned = new Map();  // noteIdx -> {ch, base, ctrl}
      this.spaceDown = false;
      this.heldCount = 0;
      this.lastLog = 0;
      this.upNextName = '';

      // callbacks (UI hooks)
      this.onTick = () => {};
      this.onNoteOn = () => {};
      this.onNoteOff = () => {};
      this.onSustain = () => {};
      this.onLog = () => {};
      this.onEnd = () => {};
      this.onPadHit = () => {};
    }

    // ---------- song management ----------
    load(parsed, name) {
      this.stop(true);
      this.song = parsed;
      this.songName = name || parsed.name || 'song.mid';
      this.song.notes.sort((a, b) => a.on - b.on || a.note - b.note);
      this.song.sustain.sort((a, b) => a.t - b.t);
      this.cursor = 0;
      this._resetPointers();
      this.onTick(0, this.song.duration);
    }

    get duration() {
      return this.song ? this.song.duration : 0;
    }

    _visibleNotes() {
      const o = this.options;
      return this.song.notes.filter(
        (n) =>
          (o.drums || n.ch !== 9) &&
          (o.hands === 'both' || (o.hands === 'left' ? n.note < 60 : n.note >= 60))
      );
    }

    _resetPointers() {
      this.notes = this.song ? this._visibleNotes() : [];
      this.susEvents = this.song ? this.song.sustain : [];
      this.noteIdx = 0;
      this.susIdx = 0;
      this.active = [];
      this._releaseAllOwned();
      this._spaceUp();
    }

    _fastForward() {
      while (this.noteIdx < this.notes.length && this.notes[this.noteIdx].on < this.cursor) this.noteIdx++;
      while (this.susIdx < this.susEvents.length && this.susEvents[this.susIdx].t < this.cursor) this.susIdx++;
    }

    // ---------- mapping (nanoMIDIPlayer semantics) ----------
    _foldNote(note) {
      const o = this.options;
      let n = note + o.octaves * 12;
      if (o.foldRange && (n < 36 || n > 96)) {
        while (n < 36) n += 12;
        while (n > 96) n -= 12;
      }
      return n;
    }

    _mapNote(note) {
      const o = this.options;
      const n = this._foldNote(note);
      const in61 = n >= 36 && n <= 96;
      let ch = null;
      if (in61) ch = KM.KEY61[n] || null;
      else if (o.use88) {
        if (KM.LOW88[n] !== undefined) ch = KM.LOW88[n];
        else if (KM.HIGH88[n] !== undefined) ch = KM.HIGH88[n];
      }
      return { n, ch, in61 };
    }

    _keyDown(ch) { if (window.bunny) window.bunny.keyDown(ch); }
    _keyUp(ch) { if (window.bunny) window.bunny.keyUp(ch); }

    _dispatchOn(n, vel, i) {
      const o = this.options;
      this.onNoteOn(n, vel);
      this.onPadHit(n, vel);

      if (o.drums) {
        // drum mode: GM note -> drum key, short tap
        const key = KM.DRUM_NOTE_TO_KEY[n];
        if (!key) {
          this.onLog(`no drum mapping: ${n}`);
          this.owned.set(i, null);
          return;
        }
        if (o.fingerLimit <= 10 && this.heldCount >= o.fingerLimit) {
          this.onLog(`finger limit (${o.fingerLimit}) reached, skipping drum hit`);
          this.owned.set(i, null);
          return;
        }
        this.heldCount++;
        this._keyDown(key);
        const off = o.holdLength > 0 ? o.holdLength : 0.03;
        this.active.push({ i, off: this.cursor + off, note: n, drum: true });
        this.owned.set(i, { ch: key, base: key, ctrl: false, drum: true });
        if (performance.now() - this.lastLog > 300) {
          this.lastLog = performance.now();
          this.onLog(`drum: ${KM.DRUM_NOTES[n] || n} -> ${key}`);
        }
        return;
      }

      const { n: mapped, ch, in61 } = this._mapNote(n);
      if (!ch) {
        this.onLog(`out of range: ${n}`);
        this.owned.set(i, null);
        return;
      }

      if (o.velocity) {
        const vk = KM.velocityKey(vel);
        this._keyDown('alt');
        this._keyDown(vk);
        this._keyUp(vk);
        this._keyUp('alt');
      }

      if (in61) {
        // noDoubles: revoke the base key from any other note
        const base = KM.baseOf(ch);
        if (o.noDoubles) {
          for (const [otherI, other] of this.owned) {
            if (other && !other.drum && other.base === base) {
              this._keyUp(other.ch);
              if (other.ctrl) this._keyUp('ctrl');
              this.owned.set(otherI, null);
              this.onLog(`release: ${other.ch} (double)`);
              break;
            }
          }
        }
        this._keyDown(ch);
        const hold = o.holdLength > 0 ? o.holdLength : null;
        if (hold !== null) {
          this.active.push({ i, off: this.cursor + hold, note: n });
        }
        this.owned.set(i, { ch, base, ctrl: false });
        if (performance.now() - this.lastLog > 350) {
          this.lastLog = performance.now();
          this.onLog(`press: ${ch.toLowerCase()}`);
        }
      } else {
        // 88-key extension: ctrl + key (like nanoMIDIPlayer)
        const base = ch.toLowerCase();
        this._keyUp(base);
        this._keyDown('ctrl');
        this._keyDown(base);
        this.owned.set(i, { ch: base, base, ctrl: true });
        if (o.holdLength > 0) {
          this.active.push({ i, off: this.cursor + o.holdLength, note: n });
        }
        this.onLog(`press: ctrl+${base}`);
      }
    }

    _dispatchOff(i) {
      const own = this.owned.get(i);
      const noteObj = this.notes[i];
      this.onNoteOff(noteObj ? noteObj.note : 0);
      if (!own) {
        this.owned.delete(i);
        return;
      }
      if (own.drum) this.heldCount = Math.max(0, this.heldCount - 1);
      this._keyUp(own.ch);
      if (own.ctrl) this._keyUp('ctrl');
      this.owned.delete(i);
    }

    // ---------- sustain (auto pedal -> space) ----------
    _pumpSustain(cursor) {
      const o = this.options;
      if (!o.sustain || o.drums) return;
      while (this.susIdx < this.susEvents.length && this.susEvents[this.susIdx].t <= cursor) {
        const ev = this.susEvents[this.susIdx++];
        const on = ev.value >= o.sustainCutoff;
        if (on && !this.spaceDown) {
          this.spaceDown = true;
          this._keyDown('space');
          this.onSustain(true);
        } else if (!on && this.spaceDown) {
          this.spaceDown = false;
          this._keyUp('space');
          this.onSustain(false);
        }
      }
    }

    _spaceUp() {
      if (this.spaceDown) {
        this.spaceDown = false;
        this._keyUp('space');
        this.onSustain(false);
      }
    }

    _releaseAllOwned() {
      for (const [, own] of this.owned) {
        if (own) {
          this._keyUp(own.ch);
          if (own.ctrl) this._keyUp('ctrl');
        }
      }
      this.owned.clear();
      this.heldCount = 0;
      this._spaceUp();
      if (window.bunny) window.bunny.panic();
    }

    // ---------- transport ----------
    play() {
      if (!this.song || this.playing) return;
      if (this.cursor >= this.duration - 0.05) this.cursor = 0;
      this.playing = true;
      this.startReal = performance.now();
      this.startSong = this.cursor;
      this.worker.postMessage('start');
      this.onTick(this.cursor, this.duration);
    }

    pause() {
      if (!this.playing) return;
      this.playing = false;
      this.worker.postMessage('stop');
      this.cursor = this._pos();
      this._releaseAllOwned();
      this._resetPointers();
      this._fastForward();
      this.onTick(this.cursor, this.duration);
    }

    stop(silent) {
      this.playing = false;
      this.worker.postMessage('stop');
      this.cursor = 0;
      this._resetPointers();
      if (!silent) this.onTick(0, this.duration);
    }

    seek(pos) {
      const was = this.playing;
      if (was) this.pause();
      this.cursor = Math.max(0, Math.min(pos, this.duration));
      this._resetPointers();
      this._fastForward();
      if (was) this.play();
      else this.onTick(this.cursor, this.duration);
    }

    setSpeed(x) {
      if (this.playing) {
        const pos = this._pos();
        this.cursor = pos;
        this.speed = x;
        this.startReal = performance.now();
        this.startSong = pos;
      } else {
        this.speed = x;
      }
      this.onTick(this.cursor, this.duration);
    }

    setOption(key, value) {
      this.options[key] = value;
      if (['use88', 'foldRange', 'octaves', 'hands', 'drums'].includes(key)) {
        this._resetPointers();
        this._fastForward();
      }
    }

    _pos() {
      if (!this.playing) return this.cursor;
      return this.startSong + ((performance.now() - this.startReal) / 1000) * this.speed;
    }

    // main pump (worker tick, ~10ms)
    _pump() {
      if (!this.playing || !this.song) return;
      const o = this.options;
      const cursor = this._pos();
      const dur = this.duration;

      // loop segment / loop / end
      const segEnd = o.loopSegment ? o.loopSegment.end : dur;
      if (cursor >= segEnd) {
        if (o.loopSegment && cursor >= o.loopSegment.end) {
          this.cursor = o.loopSegment.start;
          this._resetPointers();
          this._fastForward();
          this.startReal = performance.now();
          this.startSong = this.cursor;
          return;
        }
        this._releaseAllOwned();
        if (o.keepPlaying) {
          this.cursor = 0;
          this._resetPointers();
          this.onEnd('next');
        } else if (o.loop) {
          this.cursor = 0;
          this._resetPointers();
          this.startReal = performance.now();
          this.startSong = 0;
        } else {
          this.cursor = 0;
          this._resetPointers();
          this.playing = false;
          this.worker.postMessage('stop');
          this.onEnd('done');
        }
        return;
      }

      // note ons
      while (this.noteIdx < this.notes.length && this.notes[this.noteIdx].on <= cursor) {
        const n = this.notes[this.noteIdx];
        let off = n.off;
        if (o.shortNotes) off = Math.min(off, n.on + 0.12);
        if (off <= n.on) off = n.on + 0.03;
        if (o.holdLength <= 0 && !o.drums) this.active.push({ i: this.noteIdx, off, note: n.note });
        this._dispatchOn(n.note, n.vel, this.noteIdx);
        this.noteIdx++;
      }

      // note offs
      for (let k = this.active.length - 1; k >= 0; k--) {
        if (this.active[k].off <= cursor) {
          this._dispatchOff(this.active[k].i);
          this.active.splice(k, 1);
        }
      }

      this._pumpSustain(cursor);
      this.cursor = cursor;
      this.onTick(cursor, dur);
    }

    // ---------- helpers ----------
    notesAt(cursor, windowSec) {
      const res = [];
      for (const n of this.notes) {
        if (n.off >= cursor - 0.01 && n.on <= cursor + windowSec) res.push(n);
        if (n.on > cursor + windowSec) break;
      }
      return res;
    }
  }

  return { Player };
})();
