// Web Audio mixer with buses (weapons, enemies, world, ui) and positional voices.
// Every sound is synthesised in code at startup (original, no third-party audio files),
// so nothing has to be downloaded and every sound is ours to license (see CREDITS.md).

export type Bus = 'weapons' | 'enemies' | 'world' | 'ui' | 'engine';
export type SoundName =
  | 'carbine' | 'shotgun' | 'enemy_rifle' | 'lmg' | 'enemy_shotgun'
  | 'mag_out' | 'mag_in' | 'bolt' | 'pump' | 'shell_in' | 'empty' | 'draw'
  | 'explosion' | 'explosion_small' | 'grenade_pin' | 'grenade_bounce' | 'casing'
  | 'hit' | 'crit' | 'kill' | 'pickup' | 'hurt' | 'heartbeat' | 'armour_break'
  | 'whine' | 'rocket' | 'mortar' | 'incoming' | 'laser' | 'shield_hit' | 'beep' | 'helmet_ping'
  | 'grenade_blast' | 'spoon'
  | 'intro_bullet' | 'intro_burn' | 'intro_reveal'
  | 'dushka' | 'rocket_whistle' | 'chat'
  | 'chaingun' | 'tank_fire' | 'explosion_big' | 'engine' | 'vehicle_bump' | 'gate' | 'radio' | 'tank_tracks'
  | 'buzz' | 'rotor' | 'siren' | 'jet' | 'lock_beep' | 'lock_tone' | 'missile' | 'stinger' | 'fury' | 'wave_start'
  | 'wave_clear' | 'card' | 'intro_hum' | 'boss_horn' | 'beam' | 'revive' | 'click' | 'knife_swing' | 'knife_hit'
  // every weapon its own voice: M2 .50 cal, the tank's coax, the bazooka, the AI teammate's rifle
  | 'm2' | 'coax' | 'rpg_launch' | 'bot_rifle'
  // engines: each vehicle type its own, and a start-up for each
  | 'engine_petrol' | 'tank_engine' | 'ignite_diesel' | 'ignite_petrol' | 'ignite_tank'
  | 'engine_heavy' | 'engine_armored' | 'ignite_heavy' | 'ignite_armored' | 'm249' | 'jet_idle';

const SR = 44100; // full bandwidth: the crack of a shot lives above 8 kHz

export interface LoopHandle { setPos(x: number, y: number, z: number): void; setRate(r: number): void; setVolume(v: number): void; stop(): void }

const ENGINE_LEVEL = 0.5;

export class AudioMixer {
  ctx: AudioContext | null = null;
  private warnedListener = false;
  private master!: GainNode;
  private buses = new Map<Bus, GainNode>();
  private buffers = new Map<SoundName, AudioBuffer>();
  /** How often each sound was played (tests: every weapon must use its own). */
  readonly counts = new Map<SoundName, number>();
  private raw = new Map<SoundName, Float32Array>();
  private voices = 0;
  /** The player's own shots: never dropped; past 24 at once the oldest is cut (a fast fade). */
  private weaponVoices: { src: AudioBufferSourceNode; g: GainNode }[] = [];
  private duckT = 0; private ducked = false;
  /** Sounds skipped for the voice budget, per bus (tests: the player's gunfire must stay at 0). */
  readonly dropped: Record<Bus, number> = { weapons: 0, enemies: 0, world: 0, ui: 0, engine: 0 };
  /** While the player fires from a vehicle the engines dip to ~60 % and come back smoothly. */
  duckEngines(firing: boolean): void {
    const c = this.ctx, b = this.buses.get('engine');
    if (!c || !b) return;
    if (firing) this.duckT = c.currentTime + 0.35;
    const want = firing || c.currentTime < this.duckT;
    if (want === this.ducked) return;
    this.ducked = want;
    b.gain.cancelScheduledValues(c.currentTime);
    b.gain.setTargetAtTime(want ? ENGINE_LEVEL * 0.6 : ENGINE_LEVEL, c.currentTime, want ? 0.06 : 0.35);
  }
  get engineGain(): number { return this.buses.get('engine')?.gain.value ?? 0; }
  private hrtf = false;
  muted = false;

  constructor(highQuality: boolean) {
    this.hrtf = highQuality;
    // synthesis is pure JS, done once
    for (const [name, fn] of Object.entries(SYNTH) as [SoundName, () => Float32Array][]) this.raw.set(name, fn());
  }

  /** Must be called from a user gesture (first tap / click). */
  unlock(): void {
    try {
      if (!this.ctx) {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        this.ctx = new Ctx({ latencyHint: 'interactive' });
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.8;
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14; comp.ratio.value = 4;
        this.master.connect(comp).connect(this.ctx.destination);
        // gunfire sits above everything else; engines have their own (lower) bus, ducked while the player fires
        const levels: Record<Bus, number> = { weapons: 1.0, enemies: 0.7, world: 0.85, ui: 0.6, engine: ENGINE_LEVEL };
        for (const b of Object.keys(levels) as Bus[]) {
          const g = this.ctx.createGain();
          g.gain.value = levels[b];
          g.connect(this.master);
          this.buses.set(b, g);
        }
        for (const [name, data] of this.raw) {
          const buf = this.ctx.createBuffer(1, data.length, SR);
          buf.getChannelData(0).set(data);
          this.buffers.set(name, buf);
        }
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch { /* audio unavailable */ }
  }

  setListener(x: number, y: number, z: number, fx: number, fy: number, fz: number): void {
    const c = this.ctx;
    if (!c) return;
    // a bad camera frame must never take the audio (and the rest of the frame) down with it
    if (!Number.isFinite(x + y + z + fx + fy + fz)) { if (!this.warnedListener) { this.warnedListener = true; console.warn('[audio] non-finite listener', x, y, z, fx, fy, fz); } return; }
    const l = c.listener;
    if (l.positionX) {
      const t = c.currentTime;
      l.positionX.setValueAtTime(x, t); l.positionY.setValueAtTime(y, t); l.positionZ.setValueAtTime(z, t);
      l.forwardX.setValueAtTime(fx, t); l.forwardY.setValueAtTime(fy, t); l.forwardZ.setValueAtTime(fz, t);
      l.upX.setValueAtTime(0, t); l.upY.setValueAtTime(1, t); l.upZ.setValueAtTime(0, t);
    } else {
      (l as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(x, y, z);
      (l as unknown as { setOrientation(a: number, b: number, c: number, d: number, e: number, f: number): void }).setOrientation(fx, fy, fz, 0, 1, 0);
    }
  }

  /** Plays a one-shot. Pass a position for 3D sounds, or leave x undefined for 2D. */
  play(name: SoundName, bus: Bus, volume = 1, rate = 1, x?: number, y?: number, z?: number): void {
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1);
    const c = this.ctx;
    if (!c || this.muted || c.state !== 'running') return;
    // the voice budget: other sounds give way first; the player's gunfire always plays
    if (bus !== 'weapons' && this.voices > 26) { this.dropped[bus]++; return; }
    if (bus !== 'weapons' && bus !== 'ui' && this.voices > 18 && (bus === 'enemies' || bus === 'world') && Math.random() < 0.5) { this.dropped[bus]++; return; }
    const buf = this.buffers.get(name);
    if (!buf) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate * (0.96 + Math.random() * 0.08);
    const g = c.createGain();
    g.gain.value = volume;
    let tail: AudioNode = g;
    src.connect(g);
    if (x !== undefined) {
      const p = this.panner(x, y ?? 0, z ?? 0);
      g.connect(p);
      tail = p;
    }
    tail.connect(this.buses.get(bus)!);
    this.voices++;
    if (bus === 'weapons') {
      const wv = { src, g };
      this.weaponVoices.push(wv);
      if (this.weaponVoices.length > 24) { const old = this.weaponVoices.shift()!; try { old.g.gain.setTargetAtTime(0, c.currentTime, 0.015); old.src.stop(c.currentTime + 0.06); } catch { /* ended */ } }
      src.onended = () => { this.voices--; const i = this.weaponVoices.indexOf(wv); if (i >= 0) this.weaponVoices.splice(i, 1); src.disconnect(); g.disconnect(); if (tail !== g) tail.disconnect(); };
    } else src.onended = () => { this.voices--; src.disconnect(); g.disconnect(); if (tail !== g) tail.disconnect(); };
    src.start(0);
  }

  loop(name: SoundName, bus: Bus, volume = 0.5): LoopHandle | null {
    const c = this.ctx;
    if (!c) return null;
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const src = c.createBufferSource();
    src.buffer = buf; src.loop = true;
    const g = c.createGain(); g.gain.value = volume;
    const p = this.panner(0, 0, 0);
    src.connect(g).connect(p).connect(this.buses.get(bus)!);
    src.start();
    let stopped = false;
    return {
      setPos(x, y, z) { if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else (p as unknown as { setPosition(a: number, b: number, c: number): void }).setPosition(x, y, z); },
      setRate(r) { src.playbackRate.value = r; },
      setVolume(v) { g.gain.value = v; },
      stop() { if (stopped) return; stopped = true; try { src.stop(); } catch { /* ignore */ } src.disconnect(); g.disconnect(); p.disconnect(); },
    };
  }

  private panner(x: number, y: number, z: number): PannerNode {
    const p = this.ctx!.createPanner();
    p.panningModel = this.hrtf ? 'HRTF' : 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = 5; p.maxDistance = 200; p.rolloffFactor = 1.1;
    if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }
    else (p as unknown as { setPosition(a: number, b: number, c: number): void }).setPosition(x, y, z);
    return p;
  }
}

// ------------------------------------------------------------------ synthesis

let seed = 1234;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
const buf = (sec: number) => new Float32Array(Math.ceil(sec * SR));

function lowpass(a: Float32Array, cutoff: number | ((t: number) => number)): Float32Array {
  let y = 0;
  for (let i = 0; i < a.length; i++) {
    const fc = typeof cutoff === 'number' ? cutoff : cutoff(i / SR);
    const k = 1 - Math.exp((-2 * Math.PI * fc) / SR);
    y += (a[i] - y) * k;
    a[i] = y;
  }
  return a;
}
function highpass(a: Float32Array, cutoff: number): Float32Array {
  const k = Math.exp((-2 * Math.PI * cutoff) / SR);
  let x1 = 0, y1 = 0;
  for (let i = 0; i < a.length; i++) { const y = k * (y1 + a[i] - x1); x1 = a[i]; y1 = y; a[i] = y; }
  return a;
}
function noise(sec: number, decay: number, attack = 0.001): Float32Array {
  const a = buf(sec);
  for (let i = 0; i < a.length; i++) { const t = i / SR; a[i] = rnd() * Math.exp(-t / decay) * Math.min(1, t / attack); }
  return a;
}
function tone(sec: number, f0: number, f1: number, decay: number, shape: 'sin' | 'saw' | 'sq' = 'sin'): Float32Array {
  const a = buf(sec);
  let ph = 0;
  for (let i = 0; i < a.length; i++) {
    const t = i / SR;
    const f = f0 + (f1 - f0) * Math.min(1, t / sec);
    ph += (2 * Math.PI * f) / SR;
    const v = shape === 'sin' ? Math.sin(ph) : shape === 'saw' ? ((ph / Math.PI) % 2) - 1 : Math.sign(Math.sin(ph));
    a[i] = v * Math.exp(-t / decay) * Math.min(1, t / 0.002);
  }
  return a;
}
function mix(len: number, ...parts: [Float32Array, number, number?][]): Float32Array {
  const out = buf(len);
  for (const [p, g, off = 0] of parts) {
    const o = Math.floor(off * SR);
    for (let i = 0; i < p.length && i + o < out.length; i++) out[i + o] += p[i] * g;
  }
  let m = 0;
  for (let i = 0; i < out.length; i++) m = Math.max(m, Math.abs(out[i]));
  if (m > 0) for (let i = 0; i < out.length; i++) out[i] /= m;
  // short fade-out to avoid clicks
  const f = Math.min(out.length, 200);
  for (let i = 0; i < f; i++) out[out.length - 1 - i] *= i / f;
  return out;
}
const click = (f: number, sec = 0.04) => highpass(noise(sec, sec / 4), f);

/**
 * Realistic gunshot, all from shaped noise (no oscillators, so no synthetic "hum"):
 *   crack  - supersonic high-pressure transient, 1-4 ms, bright
 *   blast  - muzzle blast, broadband, 20-40 ms
 *   thump  - low-end ballistic thump (two-pole low-passed noise), 50-90 ms
 *   tail   - open-desert reflection: an early slap off the hangars and a soft diffuse decay
 */
function gunshot(o: { crack: number; blast: number; blastDecay: number; thump: number; thumpDecay: number; thumpHz: number; tail: number; tailLen: number; slap: number; bright: number }): Float32Array {
  const len = 0.12 + o.tailLen;
  const crack = highpass(noise(0.012, 0.0016, 0.00015), 2600 * o.bright);
  const blast = lowpass(noise(0.12, o.blastDecay, 0.0004), t => (5200 * o.bright) * Math.exp(-t * 28) + 700);
  const thump = lowpass(lowpass(noise(0.25, o.thumpDecay, 0.0015), o.thumpHz), o.thumpHz);
  const tail = lowpass(noise(o.tailLen, o.tailLen / 4.2, 0.03), t => 1600 * Math.exp(-t * 3) + 260);
  // early reflection: a darker copy of the blast ~70 ms later
  const slap = lowpass(lowpass(noise(0.1, o.blastDecay * 1.6, 0.002), 1400), 1400);
  return mix(len,
    [crack, o.crack],
    [blast, o.blast, 0.0005],
    [thump, o.thump, 0.001],
    [tail, o.tail, 0.02],
    [slap, o.slap, 0.072],
  );
}
// the first-stage carbine recipe, kept for reference tuning
export const CARBINE_V1 = { crack: 1.0, blast: 0.9, blastDecay: 0.014, thump: 2.6, thumpDecay: 0.03, thumpHz: 140, tail: 0.22, tailLen: 0.55, slap: 0.22, bright: 1 };
const SHOTGUN = { crack: 0.8, blast: 1.1, blastDecay: 0.024, thump: 3.4, thumpDecay: 0.05, thumpHz: 110, tail: 0.3, tailLen: 0.8, slap: 0.3, bright: 0.85 };

/**
 * Grenade detonation, 2.5 s, following the blueprint envelope:
 *   0.00-0.03 s sharp transient / detonation snap (peak)
 *   0.10-0.40 s sub-bass boom and expansion (about -5 dB plateau)
 *   0.40-0.80 s shrapnel and debris scatter (sporadic crackle, about -12 dB)
 *   0.80-2.20 s low-end rumble and echo tail (about -20 dB, fading out)
 */
function grenadeBlast(): Float32Array {
  const out = buf(2.5);
  const n = out.length;
  // detonation snap: bright noise burst plus a falling crack
  const snap = highpass(noise(0.07, 0.009, 0.0002), 1400);
  const crack = tone(0.035, 2600, 500, 0.007, 'saw');
  for (let i = 0; i < snap.length; i++) out[i] += snap[i] * 2.6;
  for (let i = 0; i < crack.length; i++) out[i] += crack[i] * 1.2;
  // sub-bass boom: falling sine with a plateau envelope, plus low-passed body noise
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    if (t > 1.2) break;
    const f = 34 + 70 * Math.exp(-t * 4.5);
    ph += (2 * Math.PI * f) / SR;
    const env = t < 0.05 ? 0.05 : t < 0.1 ? 0.05 + (t - 0.05) / 0.05 * 0.95 : t < 0.38 ? 1 : Math.exp(-(t - 0.38) * 5.5);
    out[i] += Math.sin(ph) * env * 0.62;
  }
  const body = lowpass(noise(1.1, 10, 0.02), t => 1100 * Math.exp(-t * 3.2) + 150);
  for (let i = 0; i < body.length; i++) {
    const t = i / SR;
    const env = t < 0.04 ? 0.04 : t < 0.08 ? (t - 0.04) / 0.04 : t < 0.34 ? 1 : Math.exp(-(t - 0.34) * 6);
    const o = i + Math.floor(0.02 * SR);
    if (o < n) out[o] += body[i] * env * 1.6;
  }
  // shrapnel and debris scatter: short crackles thinning out
  for (let k = 0; k < 46; k++) {
    const at = 0.38 + Math.pow((rnd() + 1) / 2, 1.4) * 0.5;
    const c = click(1400 + (rnd() + 1) * 1600, 0.012 + (rnd() + 1) * 0.012);
    const g = (0.12 + (rnd() + 1) * 0.1) * Math.max(0.25, 1 - (at - 0.38) / 0.6);
    const o = Math.floor(at * SR);
    for (let i = 0; i < c.length && i + o < n; i++) out[i + o] += c[i] * g;
  }
  // low-end rumble tail
  const rumble = lowpass(noise(1.7, 10, 0.2), 170);
  for (let i = 0; i < rumble.length; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.15) * Math.exp(-t * 1.6) * (0.85 + 0.15 * Math.sin(t * 23));
    const o = i + Math.floor(0.72 * SR);
    if (o < n) out[o] += rumble[i] * env * 3.2;
  }
  // two echoes off the hangars
  const copy = out.slice(0, Math.floor(0.6 * SR));
  lowpass(copy, 600);
  for (const [d, g] of [[0.31, 0.22], [0.68, 0.1]] as const) {
    const o = Math.floor(d * SR);
    for (let i = 0; i < copy.length && i + o < n; i++) out[i + o] += copy[i] * g;
  }
  let m = 0;
  for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(out[i]));
  for (let i = 0; i < n; i++) out[i] /= m;
  for (let i = 0; i < 600; i++) out[n - 1 - i] *= i / 600;
  return out;
}

/** Seamless loop: `fn(t)` sampled over `sec` seconds (choose frequencies with whole cycles). */
/** Starter motor: grinding pulses at `hz` (the compression strokes) over `sec`. */
function crank(sec: number, hz: number, level: number): Float32Array {
  const n = lowpass(noise(sec, 999, 0.01), 1100);
  const a = new Float32Array(Math.floor(sec * SR));
  for (let i = 0; i < a.length; i++) {
    const t = i / SR, k = (t * hz) % 1;
    a[i] = (Math.exp(-k * 6) * 0.8 + 0.2) * (n[i] * 1.4 + Math.sin(TAU * 110 * t) * 0.35) * level * Math.min(1, t * 20);
  }
  return a;
}

function loopBuf(sec: number, fn: (t: number) => number): Float32Array {
  const a = buf(sec);
  for (let i = 0; i < a.length; i++) a[i] = fn(i / SR);
  let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
  if (m > 0) for (let i = 0; i < a.length; i++) a[i] /= m;
  return a;
}
/** Noise that loops seamlessly: the end cross-fades into the start. */
function loopNoise(sec: number, lp: number): Float32Array {
  const n = lowpass(noise(sec + 0.1, 100, 0.001), lp);
  const len = Math.floor(sec * SR), fade = Math.floor(0.1 * SR);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = n[i];
  for (let i = 0; i < fade; i++) { const k = i / fade; out[i] = n[i] * k + n[len + i] * (1 - k); }
  let m = 0; for (let i = 0; i < len; i++) m = Math.max(m, Math.abs(out[i]));
  for (let i = 0; i < len; i++) out[i] /= m || 1;
  return out;
}
const TAU = Math.PI * 2;

const SYNTH: Record<SoundName, () => Float32Array> = {
  // drone swarm: four small rotors beating against each other (1 s loop, whole cycles)
  buzz: () => { const n = loopNoise(1, 2400); return loopBuf(1, t => Math.sin(TAU * 180 * t) * 0.3 + Math.sin(TAU * 187 * t) * 0.3 + Math.sign(Math.sin(TAU * 90 * t)) * 0.12 + n[Math.floor(t * SR)] * 0.35); },
  // gunship: heavy blade chop over a turbine whine
  rotor: () => { const n = loopNoise(1, 700); return loopBuf(1, t => n[Math.floor(t * SR)] * (0.55 + 0.45 * Math.pow(Math.max(0, Math.sin(TAU * 12 * t)), 6)) + Math.sin(TAU * 440 * t) * 0.08); },
  // air-raid style wail (rate rises with setRate)
  siren: () => loopBuf(1, t => Math.sin(TAU * (520 * t + 40 * Math.sin(TAU * 2 * t) / (TAU * 2) * TAU)) * 0.7 + Math.sin(TAU * 1040 * t) * 0.15),
  jet: () => { const a = lowpass(noise(3, 100, 0.2), t => 600 + 3000 * Math.exp(-Math.pow((t - 1.2) * 2.2, 2))); for (let i = 0; i < a.length; i++) { const t = i / SR; a[i] *= Math.exp(-Math.pow((t - 1.2) * 1.4, 2)); } return mix(3, [a, 1]); },
  lock_beep: () => mix(0.09, [tone(0.08, 1800, 1800, 0.06, 'sq'), 0.4]),
  lock_tone: () => loopBuf(0.5, t => Math.sign(Math.sin(TAU * 2400 * t)) * 0.3),
  missile: () => mix(1.4, [highpass(noise(0.08, 0.02), 900), 0.8], [lowpass(noise(1.3, 0.5, 0.03), t => 3000 * Math.exp(-t * 1.5) + 400), 1]),
  stinger: () => mix(1.1, [tone(1, 220, 220, 0.5, 'saw'), 0.3], [tone(1, 277, 277, 0.5, 'saw'), 0.25], [tone(1, 330, 330, 0.5, 'saw'), 0.25], [tone(0.8, 440, 440, 0.35), 0.4, 0.08]),
  fury: () => mix(1.6, [tone(1.5, 55, 110, 0.7, 'saw'), 0.6], [lowpass(noise(1.4, 0.5, 0.2), 1200), 0.5], [tone(1.2, 220, 440, 0.5), 0.3, 0.2]),
  wave_start: () => mix(1.8, [tone(1.6, 98, 98, 0.9, 'saw'), 0.5], [tone(1.6, 147, 147, 0.9, 'saw'), 0.35], [lowpass(noise(1.6, 0.6, 0.1), 400), 0.4]),
  wave_clear: () => mix(1.4, [tone(0.4, 392, 392, 0.3), 0.5], [tone(0.5, 523, 523, 0.35), 0.5, 0.18], [tone(0.9, 659, 659, 0.5), 0.5, 0.36]),
  card: () => mix(0.25, [tone(0.2, 1200, 1600, 0.06), 0.5], [click(3000, 0.02), 0.6]),
  // studio intro: deep cinematic bass hum with a slow swell
  intro_hum: () => { const a = loopBuf(4.5, t => (Math.sin(TAU * 41 * t) + Math.sin(TAU * 41.6 * t) * 0.8 + Math.sin(TAU * 82 * t) * 0.25) * Math.min(1, t / 1.2) * Math.min(1, (4.5 - t) / 1.2)); return mix(4.5, [a, 1], [lowpass(noise(4.4, 2, 1), 300), 0.25]); },
  boss_horn: () => mix(3, [tone(2.8, 49, 46, 1.6, 'saw'), 0.6], [tone(2.8, 73.5, 69, 1.6, 'saw'), 0.4], [lowpass(noise(2.8, 1.2, 0.3), 250), 0.5]),
  beam: () => loopBuf(1, t => Math.sin(TAU * 110 * t) * 0.4 + Math.sin(TAU * 220 * t + Math.sin(TAU * 6 * t) * 2) * 0.3 + Math.sign(Math.sin(TAU * 55 * t)) * 0.15),
  revive: () => mix(0.8, [tone(0.6, 300, 900, 0.3), 0.5], [tone(0.5, 450, 1200, 0.25), 0.3, 0.1]),
  click: () => mix(0.06, [click(2500, 0.03), 1]),
  // karambit: a short air swish (band-passed noise sweeping down) and a dull cut thud
  knife_swing: () => mix(0.22, [lowpass(highpass(noise(0.22, 0.07, 0.03), 900), t => 5200 - t * 14000), 1]),
  knife_hit: () => mix(0.2, [lowpass(noise(0.18, 0.04), 1400), 0.9], [tone(0.12, 180, 90, 0.05), 0.6], [click(3200, 0.015), 0.4]),
  grenade_blast: grenadeBlast,
  spoon: () => mix(0.3, [tone(0.22, 4100, 3700, 0.05), 0.5], [tone(0.18, 6300, 6000, 0.03), 0.25], [click(2500, 0.02), 0.8]),
  // every weapon has its own report (calibre, barrel, action): no two share a recipe
  // AK-47 (7.62x39): a deep, round thump with a heavier blast than 5.56
  carbine: () => mix(0.8, [gunshot({ crack: 1.05, blast: 1.05, blastDecay: 0.017, thump: 3.1, thumpDecay: 0.034, thumpHz: 96, tail: 0.27, tailLen: 0.65, slap: 0.26, bright: 0.9 }), 1], [tone(0.05, 180, 120, 0.012), 0.25]),
  // pump 12-gauge: a wide boom, long tail
  shotgun: () => gunshot(SHOTGUN),
  // enemy carbine (5.56): sharp, bright, short
  enemy_rifle: () => lowpass(gunshot({ crack: 1.35, blast: 0.8, blastDecay: 0.011, thump: 2.0, thumpDecay: 0.022, thumpHz: 175, tail: 0.18, tailLen: 0.42, slap: 0.2, bright: 1.15 }), 5200),
  // gunner belt-fed (7.62 NATO): heavy and chesty
  lmg: () => lowpass(gunshot({ crack: 0.9, blast: 1.1, blastDecay: 0.02, thump: 3.4, thumpDecay: 0.04, thumpHz: 112, tail: 0.3, tailLen: 0.5, slap: 0.3, bright: 0.85 }), 4300),
  // enemy shotgun at range: duller crack, broad mid boom
  enemy_shotgun: () => lowpass(gunshot({ crack: 0.45, blast: 1.25, blastDecay: 0.03, thump: 3.0, thumpDecay: 0.055, thumpHz: 92, tail: 0.32, tailLen: 0.7, slap: 0.35, bright: 0.65 }), 2800),
  // AH-64 30 mm chain gun: a low cannon thud with a metallic ring
  chaingun: () => mix(0.6, [lowpass(gunshot({ crack: 0.7, blast: 1.3, blastDecay: 0.03, thump: 4, thumpDecay: 0.06, thumpHz: 70, tail: 0.35, tailLen: 0.45, slap: 0.4, bright: 0.7 }), 3200), 1], [tone(0.16, 920, 860, 0.05), 0.18, 0.01]),
  // 155 mm howitzer: a huge, slow boom with a rolling echo
  // DShK 12.7 mm: a deep, slow-cycling boom with a long rolling tail
  dushka: () => mix(1.1, [lowpass(gunshot({ crack: 0.9, blast: 1.6, blastDecay: 0.035, thump: 5, thumpDecay: 0.09, thumpHz: 52, tail: 0.5, tailLen: 0.85, slap: 0.5, bright: 0.55 }), 2600), 1.2], [tone(0.35, 70, 38, 0.18), 0.5]),
  // M2 Browning .50 BMG: slower than the DShK (about 9 rounds a second), the heaviest report of all,
  // a hard sharp crack over a deep chest punch and a long rolling tail
  m2: () => mix(1.4, [lowpass(gunshot({ crack: 1.15, blast: 1.85, blastDecay: 0.04, thump: 6, thumpDecay: 0.1, thumpHz: 44, tail: 0.6, tailLen: 1.05, slap: 0.65, bright: 0.62 }), 3000), 1.25], [tone(0.42, 58, 30, 0.2), 0.6], [tone(0.05, 2400, 1900, 0.012), 0.12]),
  // tank coax 7.62: fast, dry and tight (muffled by the turret)
  coax: () => mix(0.5, [lowpass(gunshot({ crack: 0.8, blast: 0.95, blastDecay: 0.014, thump: 2.6, thumpDecay: 0.03, thumpHz: 128, tail: 0.2, tailLen: 0.35, slap: 0.18, bright: 0.8 }), 3800), 1], [tone(0.06, 640, 520, 0.02), 0.12]),
  // RPG-7: a sharp booster pop, then the sustainer's ripping roar fading downrange
  rpg_launch: () => mix(2.0, [highpass(noise(0.04, 0.008, 0.0002), 1500), 1.5], [tone(0.25, 140, 60, 0.07), 1.2], [lowpass(noise(1.8, 0.6, 0.06), t => 3200 * Math.exp(-t * 1.1) + 400), 0.9, 0.05], [tone(1.5, 760, 420, 0.6, 'saw'), 0.05, 0.08]),
  // AI teammate's M4 (5.56): crisp, high and light, different from the player's AK
  bot_rifle: () => mix(0.6, [gunshot({ crack: 1.25, blast: 0.85, blastDecay: 0.012, thump: 2.2, thumpDecay: 0.025, thumpHz: 150, tail: 0.22, tailLen: 0.5, slap: 0.22, bright: 1.05 }), 1]),
  // rocket launch: ignition crack, rushing exhaust and a falling whistle
  rocket_whistle: () => mix(2.2, [highpass(noise(0.05, 0.01, 0.0005), 1800), 1.1], [lowpass(noise(1.6, 0.55, 0.02), t => 2400 * Math.exp(-t * 1.6) + 260), 1], [tone(1.7, 1900, 720, 0.7), 0.14, 0.08]),
  // chat message: two soft ticks
  chat: () => mix(0.25, [tone(0.05, 1320, 1320, 0.03), 0.25], [tone(0.06, 1760, 1760, 0.03), 0.2, 0.08]),
  tank_fire: () => mix(3.0, [lowpass(noise(0.4, 0.06, 0.0005), t => 2600 * Math.exp(-t * 12) + 140), 1.4], [tone(1.4, 48, 24, 0.45), 1.6], [lowpass(noise(2.6, 0.8, 0.05), t => 700 * Math.exp(-t * 1.2) + 90), 0.7, 0.18]),
  // missile / shell / crash: the large blast, deeper and longer than a grenade
  explosion_big: () => mix(3.2, [highpass(noise(0.08, 0.012, 0.0002), 1200), 1.6], [lowpass(noise(3, 0.7, 0.01), t => 1700 * Math.exp(-t * 1.6) + 70), 1.3], [tone(1.6, 52, 22, 0.55), 1.8], [lowpass(noise(1.2, 0.3, 0.05), 3200), 0.25, 0.35]),
  // diesel engine idle (rate follows the revs): firing pulses at 46 Hz + harmonics + intake noise
  engine: () => { const n = loopNoise(1, 900); return loopBuf(1, t => { const ph = (t * 46) % 1; const pulse = Math.exp(-ph * 7); return pulse * 0.9 + Math.sin(TAU * 92 * t) * 0.25 + Math.sin(TAU * 138 * t) * 0.12 + n[Math.floor(t * SR)] * 0.35; }); },
  // tank: tracks clanking over the drive sprockets, under a low engine growl
  tank_tracks: () => { const n = loopNoise(1, 1600); return loopBuf(1, t => { const k = (t * 14) % 1; return Math.exp(-k * 18) * n[Math.floor(t * SR)] * 1.6 + Math.sin(TAU * 38 * t) * 0.35 + Math.sin(TAU * 76 * t) * 0.15; }); },
  // petrol pickup (Hilux V6): smoother, higher firing note and a whiny intake
  engine_petrol: () => { const n = loopNoise(1, 2200); return loopBuf(1, t => { const ph = (t * 78) % 1; const pulse = Math.exp(-ph * 5); return pulse * 0.55 + Math.sin(TAU * 156 * t) * 0.3 + Math.sin(TAU * 234 * t) * 0.12 + Math.sin(TAU * 468 * t) * 0.05 + n[Math.floor(t * SR)] * 0.22; }); },
  // tank power pack: a huge, slow diesel growl with turbo whine (layered under the tracks)
  tank_engine: () => { const n = loopNoise(1, 500); return loopBuf(1, t => { const ph = (t * 27) % 1; const pulse = Math.exp(-ph * 4); return pulse * 1.0 + Math.sin(TAU * 54 * t) * 0.4 + Math.sin(TAU * 27 * t) * 0.3 + Math.sin(TAU * 1480 * t) * 0.03 + n[Math.floor(t * SR)] * 0.5; }); },
  // start-ups: starter motor cranking, then the engine catching and settling
  ignite_diesel: () => mix(1.9, [crank(0.9, 9, 0.55), 1], [lowpass(noise(1.0, 0.6, 0.02), 700), 0.5, 0.85], [tone(1.0, 30, 46, 0.8, 'saw'), 0.5, 0.85]),
  ignite_petrol: () => mix(1.5, [crank(0.6, 13, 0.4), 0.9], [tone(0.25, 300, 190, 0.2, 'saw'), 0.4, 0.62], [lowpass(noise(0.8, 0.4, 0.02), 1600), 0.35, 0.62], [tone(0.7, 70, 80, 0.5, 'saw'), 0.35, 0.68]),
  ignite_tank: () => mix(2.6, [tone(1.2, 200, 1400, 999), 0.12], [crank(1.1, 6, 0.7), 1.1, 0.15], [tone(1.4, 18, 27, 1.1, 'saw'), 0.8, 1.2], [lowpass(noise(1.4, 0.9, 0.05), 420), 0.7, 1.2]),
  // 8x8 / 6x6 heavy diesel (ARX, Bogdana): slow V8 beat, deep exhaust and a turbo whistle
  engine_heavy: () => { const n = loopNoise(1, 650); return loopBuf(1, t => { const ph = (t * 34) % 1, ph2 = (t * 34 + 0.5) % 1; return Math.exp(-ph * 5) * 0.75 + Math.exp(-ph2 * 6) * 0.45 + Math.sin(TAU * 68 * t) * 0.32 + Math.sin(TAU * 34 * t) * 0.22 + Math.sin(TAU * 2210 * t) * 0.025 + n[Math.floor(t * SR)] * 0.42; }); },
  // armoured 4x4 (Spartan, Novator): turbo diesel V8, rougher than the pickup, lighter than the 8x8
  engine_armored: () => { const n = loopNoise(1, 1300); return loopBuf(1, t => { const ph = (t * 58) % 1; return Math.exp(-ph * 6) * 0.7 + Math.sin(TAU * 116 * t) * 0.24 + Math.sin(TAU * 174 * t) * 0.14 + Math.sin(TAU * 58 * t) * 0.12 + Math.sin(TAU * 1720 * t) * 0.02 + n[Math.floor(t * SR)] * 0.3; }); },
  ignite_heavy: () => mix(2.3, [crank(1.0, 7, 0.65), 1.05], [tone(1.2, 22, 34, 0.9, 'saw'), 0.7, 1.0], [lowpass(noise(1.2, 0.8, 0.04), 520), 0.6, 1.0], [tone(1.0, 400, 2200, 999), 0.05, 1.1]),
  ignite_armored: () => mix(1.8, [crank(0.75, 10, 0.5), 1], [tone(0.9, 40, 58, 0.7, 'saw'), 0.55, 0.78], [lowpass(noise(0.9, 0.5, 0.03), 900), 0.45, 0.78]),
  // M249 SAW: 5.56 at 800 rpm — sharper and lighter than the AK, with a metallic link rattle
  m249: () => mix(0.55, [highpass(noise(0.03, 0.006, 0.0002), 2400), 1.15], [lowpass(noise(0.4, 0.09, 0.002), t => 3200 * Math.exp(-t * 9) + 300), 0.85], [tone(0.07, 230, 120, 0.02), 0.6], [highpass(noise(0.05, 0.012), 5200), 0.25, 0.035]),
  // parked jet: APU whine and a low turbine hum
  jet_idle: () => { const n = loopNoise(1, 3000); return loopBuf(1, t => Math.sin(TAU * 1180 * t) * 0.08 + Math.sin(TAU * 2360 * t) * 0.04 + Math.sin(TAU * 96 * t) * 0.2 + n[Math.floor(t * SR)] * 0.25); },
  vehicle_bump: () => mix(0.5, [lowpass(noise(0.4, 0.08), 600), 1], [tone(0.25, 90, 45, 0.08), 0.9], [highpass(noise(0.1, 0.02), 2000), 0.3]),
  // blast gate: motor whine and a heavy grinding slide
  gate: () => mix(3.2, [lowpass(noise(3, 1.2, 0.4), 500), 0.9], [tone(3, 110, 160, 1.5, 'saw'), 0.15], [tone(0.4, 70, 40, 0.15), 1, 2.7]),
  // intro: a supersonic round cracking past (doppler whoosh), the page catching fire, the logo hit
  intro_bullet: () => mix(1.4, [highpass(noise(0.03, 0.004, 0.0003), 2500), 1.4], [lowpass(noise(1.1, 0.35, 0.35), t => 4800 * Math.exp(-Math.pow((t - 0.35) * 3, 2)) + 300), 1.2], [tone(0.9, 900, 220, 0.3, 'saw'), 0.12, 0.05]),
  intro_burn: () => { const base = lowpass(noise(2.4, 1.2, 0.3), 1600); for (let i = 0; i < base.length; i += 1) { if (Math.random() < 0.0009) { for (let k = 0; k < 220 && i + k < base.length; k++) base[i + k] += (Math.random() - 0.5) * Math.exp(-k / 40) * 1.6; } } return mix(2.4, [base, 1]); },
  intro_reveal: () => mix(3.0, [tone(2.4, 70, 34, 0.9), 1.5], [lowpass(noise(2.8, 0.9, 0.02), t => 900 * Math.exp(-t * 1.4) + 60), 0.9], [tone(1.8, 440, 440, 0.8), 0.06, 0.2], [tone(1.8, 660, 660, 0.8), 0.04, 0.25]),
  // radio: squelch click, band-passed static, squelch tail
  radio: () => mix(0.9, [click(2600, 0.02), 1], [highpass(lowpass(noise(0.75, 100, 0.02), 3400), 700), 0.35, 0.04], [tone(0.06, 1800, 1700, 0.02, 'sq'), 0.3, 0.8]),
  mag_out: () => mix(0.12, [click(2500, 0.03), 1], [click(1200, 0.05), 0.6, 0.04]),
  mag_in: () => mix(0.14, [click(1800, 0.04), 1], [tone(0.05, 900, 600, 0.01), 0.5, 0.02]),
  bolt: () => mix(0.22, [click(2200, 0.05), 0.9], [click(3000, 0.04), 1, 0.12]),
  pump: () => mix(0.3, [lowpass(noise(0.08, 0.03), 2500), 0.8], [click(2000, 0.04), 1, 0.07], [click(2600, 0.04), 1, 0.2]),
  shell_in: () => mix(0.1, [click(1500, 0.04), 1], [tone(0.04, 700, 500, 0.01), 0.4]),
  empty: () => click(3500, 0.03),
  draw: () => mix(0.25, [lowpass(noise(0.2, 0.06), 3000), 0.6], [click(2400, 0.03), 1, 0.15]),
  explosion: () => mix(1.8, [lowpass(noise(1.8, 0.5), t => 1400 * Math.exp(-t * 2.2) + 120), 1], [tone(0.8, 60, 28, 0.3), 1.2], [highpass(noise(0.05, 0.01), 1000), 0.5]),
  explosion_small: () => mix(1.0, [lowpass(noise(1.0, 0.25), t => 1800 * Math.exp(-t * 3) + 160), 1], [tone(0.5, 80, 35, 0.15), 1]),
  grenade_pin: () => mix(0.2, [tone(0.08, 3200, 2800, 0.02), 0.6], [click(2000, 0.04), 1, 0.08]),
  grenade_bounce: () => mix(0.15, [tone(0.12, 900, 700, 0.03), 0.8], [click(1500, 0.03), 0.6]),
  casing: () => mix(0.2, [tone(0.15, 4200, 4000, 0.04), 0.5], [tone(0.1, 5100, 5000, 0.03), 0.3, 0.06]),
  hit: () => tone(0.05, 1900, 1800, 0.015),
  crit: () => mix(0.14, [tone(0.12, 2700, 2600, 0.04), 1], [tone(0.1, 4000, 3900, 0.03), 0.5]),
  kill: () => mix(0.22, [tone(0.1, 1500, 1500, 0.05), 1], [tone(0.12, 2300, 2300, 0.05), 1, 0.08]),
  pickup: () => mix(0.3, [tone(0.08, 900, 900, 0.05), 1], [tone(0.08, 1200, 1200, 0.05), 1, 0.07], [tone(0.12, 1600, 1600, 0.06), 1, 0.14]),
  hurt: () => mix(0.3, [tone(0.25, 140, 60, 0.08), 1], [lowpass(noise(0.2, 0.05), 900), 0.6]),
  heartbeat: () => mix(0.6, [lowpass(tone(0.12, 60, 45, 0.05), 300), 1], [lowpass(tone(0.12, 55, 40, 0.05), 300), 0.8, 0.22]),
  armour_break: () => mix(0.4, [highpass(noise(0.2, 0.05), 2500), 1], [tone(0.3, 1800, 900, 0.08), 0.6]),
  whine: () => { const a = tone(0.5, 620, 620, 999, 'saw'); for (let i = 0; i < a.length; i++) a[i] *= 0.5 + 0.5 * Math.sin((i / a.length) * Math.PI * 2 * 4); return lowpass(a, 2400); },
  rocket: () => mix(0.9, [lowpass(noise(0.9, 0.4), 1800), 1], [tone(0.6, 300, 120, 0.2, 'saw'), 0.3]),
  mortar: () => mix(0.7, [tone(0.4, 70, 35, 0.12), 1], [lowpass(noise(0.6, 0.15), 900), 0.7]),
  incoming: () => { const a = tone(1.3, 1800, 700, 999); for (let i = 0; i < a.length; i++) a[i] *= Math.min(1, i / (SR * 0.3)) * 0.8; return a; },
  laser: () => { const a = tone(0.9, 300, 1400, 999, 'sq'); return lowpass(a, 3000); },
  shield_hit: () => mix(0.2, [tone(0.15, 1400, 300, 0.05, 'saw'), 0.8], [highpass(noise(0.1, 0.02), 3000), 0.5]),
  beep: () => tone(0.07, 1250, 1250, 0.05, 'sq'),
  helmet_ping: () => mix(0.25, [tone(0.2, 3300, 3200, 0.06), 1], [tone(0.15, 5200, 5100, 0.04), 0.4]),
};

/** Offline access to a synthesised sound (tools / tests). Sample rate: SOUND_RATE. */
export function renderSound(name: SoundName): Float32Array { return SYNTH[name](); }
export const SOUND_RATE = SR;
