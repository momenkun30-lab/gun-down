// Online rooms: two players anywhere meet through public relays, then talk peer-to-peer over the
// same WebRTC data channels as the Wi-Fi mode (STUN candidates added).
//
// Only three short messages cross a relay: the guest's hello, the host's connection offer and the
// guest's answer. The game itself never goes through them. Every message goes out on every relay
// at once; the first copy wins and the rest are dropped, so one blocked or broken service cannot
// stop a room. Relays (all free, no account):
//   - Nostr relays on port 443 (damus, nos.lol, primal, snort): short-lived signed events
//   - MQTT over secure WebSocket on port 443: shiftr.io public
//   - ntfy.sh (HTTPS on port 443: server-sent events in, POST out)
//   - MQTT on its usual ports: HiveMQ 8884, EMQX 8084, Mosquitto 8081 (often blocked on mobile data)
//   - optionally the game's own Firebase Realtime Database (see firebase-config.ts)
// The host keeps every relay open (and reopens any that drops) until a guest links up. The guest
// repeats its hello every 3 s until the host answers, and its answer until the devices link.
//
// Room code: GD-1234. The host listens on the room's address; the guest listens on a random
// address. (The PeerJS cloud server was tried first: it hangs up on any message that is not from
// its own client library.)
import { Link } from './link';
import { FIREBASE_DB_URL } from './firebase-config';
import { fromHex, publicKey, sha256, sign, toHex } from './schnorr';

type Kind = 'hello' | 'offer' | 'answer' | 'full';
/** `n`: a fresh number on every send, so a repeated hello / answer gets through again. */
interface Msg { gd: 1; kind: Kind; from: string; code?: string; n?: string }

export type OnlineStatus = 'connecting' | 'checking' | 'found' | 'waiting' | 'guest' | 'linking' | 'open' | 'error';

/** Last signalling events (tests and the debug overlay). */
export const signalLog: string[] = [];
const note = (s: string) => { signalLog.push(`${(performance.now() / 1000).toFixed(1)} ${s}`); if (signalLog.length > 60) signalLog.shift(); };

const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const addrOf = (room: string) => room.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Normalises what a player typed, pasted or scanned (a code or a link with ?room=) to GD-1234. */
export function parseRoom(s: string): string | null {
  const t = s.trim();
  const m = /[?&]room=([A-Za-z]{2}-?\d{4})/.exec(t) ?? /\b(GD)[- ]?(\d{4})\b/i.exec(t);
  if (!m) return null;
  const raw = (m[2] ? `${m[1]}-${m[2]}` : m[1]).toUpperCase();
  return raw.includes('-') ? raw : `${raw.slice(0, 2)}-${raw.slice(2)}`;
}

/** One relay: listens on an address, sends to an address. */
interface Relay {
  readonly name: string;
  onMessage: (m: Msg) => void;
  send(to: string, m: Msg): void;
  close(): void;
  /** Called when the relay drops after it was ready. */
  onClose: () => void;
}

// ------------------------------------------------------------------ MQTT over WebSocket (3.1.1, QoS 0)

const topicFor = (addr: string) => `sdgenesis/gundown/v1/${addr}`;
const enc = new TextEncoder(), dec = new TextDecoder();

function mqttString(s: string): Uint8Array { const b = enc.encode(s); const o = new Uint8Array(b.length + 2); o[0] = b.length >> 8; o[1] = b.length & 255; o.set(b, 2); return o; }
function mqttPacket(head: number, ...parts: Uint8Array[]): Uint8Array {
  const bodyLen = parts.reduce((a, p) => a + p.length, 0);
  let len = bodyLen;
  const lenBytes: number[] = [];
  do { let d = len % 128; len = Math.floor(len / 128); if (len > 0) d |= 128; lenBytes.push(d); } while (len > 0);
  const o = new Uint8Array(1 + lenBytes.length + bodyLen); o[0] = head; o.set(lenBytes, 1);
  let at = 1 + lenBytes.length; for (const p of parts) { o.set(p, at); at += p.length; }
  return o;
}

class MqttRelay implements Relay {
  onMessage: (m: Msg) => void = () => {};
  onClose: () => void = () => {};
  private buf = new Uint8Array(0);
  private ping = 0;
  private shut = false;
  private constructor(readonly name: string, private ws: WebSocket) {
    ws.onmessage = ev => this.data(new Uint8Array(ev.data as ArrayBuffer));
    ws.onclose = e => { note(`${name} closed ${e.code}`); clearInterval(this.ping); if (!this.shut) this.onClose(); };
    ws.onerror = () => {};
    this.ping = window.setInterval(() => this.raw(new Uint8Array([0xc0, 0])), 25000);
  }

  /** Connects and subscribes to `addr`; rejects if the broker cannot be reached in time. */
  static open(name: string, url: string, addr: string, user?: string, pass?: string, timeoutMs = 20000): Promise<MqttRelay> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try { ws = new WebSocket(url, 'mqtt'); } catch { reject(new Error(`${name}-unreachable`)); return; }
      ws.binaryType = 'arraybuffer';
      const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error(`${name}-timeout`)); }, timeoutMs);
      ws.onerror = () => { clearTimeout(timer); reject(new Error(`${name}-unreachable`)); };
      ws.onopen = () => {
        // CONNECT: protocol "MQTT" level 4, clean session, keep-alive 60 s (+ user name / password)
        const flags = 0x02 | (user ? 0x80 : 0) | (pass ? 0x40 : 0);
        const vh = new Uint8Array([...mqttString('MQTT'), 4, flags, 0, 60]);
        const parts = [vh, mqttString(`gd${rid()}`)];
        if (user) parts.push(mqttString(user));
        if (pass) parts.push(mqttString(pass));
        ws.send(mqttPacket(0x10, ...parts).buffer as ArrayBuffer);
      };
      ws.onmessage = ev => {
        const b = new Uint8Array(ev.data as ArrayBuffer);
        if (b[0] === 0x20) {           // CONNACK
          if (b[3] !== 0) { clearTimeout(timer); ws.close(); reject(new Error(`${name}-refused-${b[3]}`)); return; }
          ws.send(mqttPacket(0x82, new Uint8Array([0, 1]), mqttString(topicFor(addr)), new Uint8Array([0])).buffer as ArrayBuffer);
        } else if (b[0] === 0x90) {    // SUBACK
          clearTimeout(timer);
          note(`${name} ready`);
          resolve(new MqttRelay(name, ws));
        }
      };
    });
  }

  private raw(b: Uint8Array): void { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(b.slice().buffer as ArrayBuffer); }
  send(to: string, m: Msg): void {
    note(`${this.name} out ${m.kind} -> ${to}`);
    this.raw(mqttPacket(0x30, mqttString(topicFor(to)), enc.encode(JSON.stringify(m))));
  }

  /** Splits the byte stream into packets and hands on PUBLISH payloads. */
  private data(chunk: Uint8Array): void {
    const b = new Uint8Array(this.buf.length + chunk.length); b.set(this.buf); b.set(chunk, this.buf.length);
    let at = 0;
    while (at + 2 <= b.length) {
      let len = 0, mul = 1, i = at + 1, ok = false;
      while (i < b.length && i < at + 5) { const d = b[i++]; len += (d & 127) * mul; mul *= 128; if (!(d & 128)) { ok = true; break; } }
      if (!ok || i + len > b.length) break;
      const type = b[at] >> 4, qos = (b[at] >> 1) & 3, body = b.subarray(i, i + len);
      if (type === 3) {
        const tl = (body[0] << 8) | body[1];
        const payload = body.subarray(2 + tl + (qos > 0 ? 2 : 0));
        try { const m = JSON.parse(dec.decode(payload)) as Msg; if (m?.gd === 1) { note(`${this.name} in ${m.kind} ${m.from}`); this.onMessage(m); } } catch { /* not ours */ }
      }
      at = i + len;
    }
    this.buf = b.slice(at);
  }
  close(): void { this.shut = true; clearInterval(this.ping); try { this.raw(new Uint8Array([0xe0, 0])); this.ws.close(); } catch { /* ignore */ } }
}

// ------------------------------------------------------------------ ntfy.sh (HTTPS, port 443)

const ntfyTopic = (addr: string) => `sdgenesis-gundown-v1-${addr}`;

class NtfyRelay implements Relay {
  readonly name = 'ntfy';
  onMessage: (m: Msg) => void = () => {};
  onClose: () => void = () => {};
  private shut = false;
  private constructor(private es: EventSource) {
    es.onmessage = e => {
      try {
        const d = JSON.parse(String(e.data)) as { event?: string; message?: string };
        if (d.event !== 'message' || !d.message) return;
        const m = JSON.parse(d.message) as Msg;
        if (m?.gd === 1) { note(`ntfy in ${m.kind} ${m.from}`); this.onMessage(m); }
      } catch { /* not ours */ }
    };
    // EventSource reconnects by itself; only a hard close counts as a drop
    es.onerror = () => { if (es.readyState === EventSource.CLOSED && !this.shut) { note('ntfy closed'); this.onClose(); } };
  }
  static open(addr: string, timeoutMs = 20000): Promise<NtfyRelay> {
    return new Promise((resolve, reject) => {
      let es: EventSource;
      try { es = new EventSource(`https://ntfy.sh/${ntfyTopic(addr)}/sse`); } catch { reject(new Error('ntfy-unreachable')); return; }
      const timer = setTimeout(() => { es.close(); reject(new Error('ntfy-timeout')); }, timeoutMs);
      es.onopen = () => { clearTimeout(timer); note('ntfy ready'); resolve(new NtfyRelay(es)); };
      es.onerror = () => { if (es.readyState === EventSource.CLOSED) { clearTimeout(timer); reject(new Error('ntfy-unreachable')); } };
    });
  }
  send(to: string, m: Msg): void {
    note(`ntfy out ${m.kind} -> ${to}`);
    void fetch(`https://ntfy.sh/${ntfyTopic(to)}`, { method: 'POST', body: JSON.stringify(m) }).catch(() => note('ntfy send failed'));
  }
  close(): void { this.shut = true; this.es.close(); }
}

// ------------------------------------------------------------------ Firebase Realtime Database (REST + streaming)

class FirebaseRelay implements Relay {
  readonly name = 'firebase';
  onMessage: (m: Msg) => void = () => {};
  onClose: () => void = () => {};
  private shut = false;
  private seenKeys = new Set<string>();
  private constructor(private db: string, private addr: string, private es: EventSource) {
    const take = (key: string, v: unknown) => {
      if (this.seenKeys.has(key) || !v || typeof v !== 'object') return;
      this.seenKeys.add(key);
      const m = v as Msg & { t?: number };
      if (typeof m.t === 'number' && Date.now() - m.t > 120000) return;   // left over from an old room
      if (m.gd === 1) { note(`firebase in ${m.kind} ${m.from}`); this.onMessage(m); }
      void fetch(`${db}/gd/${addr}/${key}.json`, { method: 'DELETE' }).catch(() => {});
    };
    const onEv = (e: MessageEvent) => {
      try {
        const d = JSON.parse(String(e.data)) as { path: string; data: unknown };
        if (d.path === '/') { if (d.data && typeof d.data === 'object') for (const [k, v] of Object.entries(d.data as Record<string, unknown>)) take(k, v); }
        else take(d.path.replace(/^\//, '').split('/')[0], d.data);
      } catch { /* ignore */ }
    };
    es.addEventListener('put', onEv as EventListener);
    es.addEventListener('patch', onEv as EventListener);
    es.addEventListener('cancel', () => { if (!this.shut) { note('firebase cancelled (rules?)'); this.onClose(); } });
    es.onerror = () => { if (es.readyState === EventSource.CLOSED && !this.shut) { note('firebase closed'); this.onClose(); } };
  }
  static async open(db: string, addr: string, timeoutMs = 20000): Promise<FirebaseRelay> {
    // clear this address's old mail first
    await fetch(`${db}/gd/${addr}.json`, { method: 'DELETE' }).catch(() => {});
    return new Promise((resolve, reject) => {
      let es: EventSource;
      try { es = new EventSource(`${db}/gd/${addr}.json`); } catch { reject(new Error('firebase-unreachable')); return; }
      const timer = setTimeout(() => { es.close(); reject(new Error('firebase-timeout')); }, timeoutMs);
      es.onopen = () => { clearTimeout(timer); note('firebase ready'); resolve(new FirebaseRelay(db, addr, es)); };
      es.onerror = () => { if (es.readyState === EventSource.CLOSED) { clearTimeout(timer); reject(new Error('firebase-unreachable')); } };
    });
  }
  send(to: string, m: Msg): void {
    note(`firebase out ${m.kind} -> ${to}`);
    void fetch(`${this.db}/gd/${to}.json`, { method: 'POST', body: JSON.stringify({ ...m, t: { '.sv': 'timestamp' } }) }).catch(() => note('firebase send failed'));
  }
  close(): void { this.shut = true; this.es.close(); void fetch(`${this.db}/gd/${this.addr}.json`, { method: 'DELETE' }).catch(() => {}); }
}

// ------------------------------------------------------------------ Nostr relays (WebSocket, port 443)

/** Ephemeral event kind: relays pass it on to subscribers and do not store it. */
const NOSTR_KIND = 25050;
const nostrTag = (addr: string) => `sdgenesis-gundown-v1-${addr}`;
let nostrKey: { sk: Uint8Array; pk: string } | null = null;
function nostrIdentity(): { sk: Uint8Array; pk: string } {
  if (!nostrKey) {
    let sk = crypto.getRandomValues(new Uint8Array(32));
    while (sk[0] === 0 || sk[0] === 0xff) sk = crypto.getRandomValues(new Uint8Array(32));   // safely inside the curve order
    nostrKey = { sk, pk: publicKey(sk) };
  }
  return nostrKey;
}

class NostrRelay implements Relay {
  onMessage: (m: Msg) => void = () => {};
  onClose: () => void = () => {};
  private shut = false;
  private constructor(readonly name: string, private ws: WebSocket) {
    ws.onmessage = e => {
      try {
        const d = JSON.parse(String(e.data)) as unknown[];
        if (d[0] === 'EVENT') {
          const ev = d[2] as { content: string };
          const m = JSON.parse(ev.content) as Msg;
          if (m?.gd === 1) { note(`${name} in ${m.kind} ${m.from}`); this.onMessage(m); }
        } else if (d[0] === 'OK' && d[2] === false) note(`${name} refused: ${String(d[3]).slice(0, 60)}`);
        else if (d[0] === 'NOTICE' || d[0] === 'CLOSED') note(`${name} ${d[0]} ${String(d[d.length - 1]).slice(0, 60)}`);
      } catch { /* ignore */ }
    };
    ws.onclose = e => { note(`${name} closed ${e.code}`); if (!this.shut) this.onClose(); };
    ws.onerror = () => {};
  }
  static open(name: string, url: string, addr: string, timeoutMs = 20000): Promise<NostrRelay> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try { ws = new WebSocket(url); } catch { reject(new Error(`${name}-unreachable`)); return; }
      const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error(`${name}-timeout`)); }, timeoutMs);
      ws.onerror = () => { clearTimeout(timer); reject(new Error(`${name}-unreachable`)); };
      ws.onopen = () => {
        ws.send(JSON.stringify(['REQ', `gd${rid()}`, { kinds: [NOSTR_KIND], '#t': [nostrTag(addr)], since: Math.floor(Date.now() / 1000) - 30 }]));
        // ready once the relay has said "end of stored events" (or soon anyway)
        const ready = () => { clearTimeout(timer); note(`${name} ready`); resolve(new NostrRelay(name, ws)); };
        const t2 = setTimeout(ready, 2500);
        ws.onmessage = e => { try { if ((JSON.parse(String(e.data)) as unknown[])[0] === 'EOSE') { clearTimeout(t2); ready(); } } catch { /* ignore */ } };
      };
    });
  }
  send(to: string, m: Msg): void {
    note(`${this.name} out ${m.kind} -> ${to}`);
    void (async () => {
      const { sk, pk } = nostrIdentity();
      const created_at = Math.floor(Date.now() / 1000), tags = [['t', nostrTag(to)]], content = JSON.stringify(m);
      const id = toHex(await sha256(new TextEncoder().encode(JSON.stringify([0, pk, created_at, NOSTR_KIND, tags, content]))));
      const sig = await sign(fromHex(id), sk);
      if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(['EVENT', { id, pubkey: pk, created_at, kind: NOSTR_KIND, tags, content, sig }]));
    })().catch(e => note(`${this.name} sign failed ${(e as Error).message}`));
  }
  close(): void { this.shut = true; try { this.ws.close(); } catch { /* ignore */ } }
}

// ------------------------------------------------------------------ which relays

interface RelaySpec { name: string; open: (addr: string) => Promise<Relay> }

const ALL_RELAYS: RelaySpec[] = [
  { name: 'damus', open: a => NostrRelay.open('nostr:damus', 'wss://relay.damus.io', a) },
  { name: 'noslol', open: a => NostrRelay.open('nostr:noslol', 'wss://nos.lol', a) },
  { name: 'primal', open: a => NostrRelay.open('nostr:primal', 'wss://relay.primal.net', a) },
  { name: 'snort', open: a => NostrRelay.open('nostr:snort', 'wss://relay.snort.social', a) },
  { name: 'shiftr', open: a => MqttRelay.open('mqtt:shiftr', 'wss://public.cloud.shiftr.io:443', a, 'public', 'public') },
  { name: 'ntfy', open: a => NtfyRelay.open(a) },
  { name: 'hivemq', open: a => MqttRelay.open('mqtt:hivemq', 'wss://broker.hivemq.com:8884/mqtt', a) },
  { name: 'emqx', open: a => MqttRelay.open('mqtt:emqx', 'wss://broker.emqx.io:8084/mqtt', a) },
  { name: 'mosquitto', open: a => MqttRelay.open('mqtt:mosquitto', 'wss://test.mosquitto.org:8081/mqtt', a) },
];

/** The relays in use: all of them, plus Firebase when configured; `?relays=a,b` narrows the list (tests). */
export function relaySpecs(only?: string[]): RelaySpec[] {
  const list = [...ALL_RELAYS];
  if (FIREBASE_DB_URL) { const db = FIREBASE_DB_URL.replace(/\/+$/, ''); list.unshift({ name: 'firebase', open: a => FirebaseRelay.open(db, a) }); }
  let want = only;
  if (!want) { try { const q = new URLSearchParams(location.search).get('relays'); if (q) want = q.split(','); } catch { /* ignore */ } }
  return want ? list.filter(r => want!.includes(r.name)) : list;
}

// ------------------------------------------------------------------ the relays together

class Hub {
  private relays: Relay[] = [];
  private seen = new Set<string>();
  private closed = false;
  onMessage: (m: Msg) => void = () => {};

  /**
   * Opens every relay; resolves as soon as one is ready (the others join when they are), rejects
   * if none is. A relay that drops later is reopened (2 s, 4 s, … up to 15 s apart).
   */
  static open(addr: string, specs = relaySpecs()): Promise<Hub> {
    const h = new Hub();
    return new Promise((resolve, reject) => {
      let pending = specs.length, done = false;
      if (!pending) { reject(new Error('signal')); return; }
      const settle = () => { if (--pending === 0 && !done) { done = true; if (h.relays.length) resolve(h); else reject(new Error('signal')); } };
      for (const sp of specs) {
        sp.open(addr).then(r => {
          if (h.closed) { r.close(); return; }
          h.add(r, sp, addr);
          if (!done) { done = true; resolve(h); }
          settle();
        }, e => { note(`relay failed: ${sp.name} ${(e as Error).message}`); settle(); });
      }
    });
  }

  /** Sent on every relay, including those that become ready later (the guest's hello). */
  private greeting: { to: string; m: Msg } | null = null;
  greet(to: string, m: Msg): void { this.greeting = { to, m }; this.send(to, m); }

  private add(r: Relay, sp: RelaySpec, addr: string, tries = 0): void {
    this.relays.push(r);
    if (this.greeting) r.send(this.greeting.to, { ...this.greeting.m, n: rid() });
    r.onMessage = m => {
      const key = `${m.kind}|${m.from}|${m.n ?? (m.code ?? '').length}`;
      if (this.seen.has(key)) return;
      this.seen.add(key);
      this.onMessage(m);
    };
    r.onClose = () => {
      this.relays = this.relays.filter(x => x !== r);
      if (this.closed) return;
      const wait = Math.min(15000, 2000 * 2 ** tries);
      note(`reopen ${sp.name} in ${wait / 1000}s`);
      setTimeout(() => {
        if (this.closed) return;
        sp.open(addr).then(nr => { if (this.closed) nr.close(); else this.add(nr, sp, addr, tries + 1); }, () => { if (!this.closed) r.onClose(); });
      }, wait);
    };
  }
  get names(): string[] { return this.relays.map(r => r.name); }
  send(to: string, m: Msg): void { for (const r of this.relays) r.send(to, m); }
  close(): void { this.closed = true; for (const r of this.relays) r.close(); this.relays.length = 0; }
}

/** Test: a message from one fresh address to another through a single relay; time in ms or an error. */
export async function probeRelay(name: string): Promise<{ name: string; ok: boolean; ms?: number; error?: string }> {
  const sp = relaySpecs([name]);
  if (!sp.length) return { name, ok: false, error: 'unknown' };
  const a = `p${rid()}`, b = `p${rid()}`;
  let ha: Hub | null = null, hb: Hub | null = null;
  try {
    [ha, hb] = await Promise.all([Hub.open(a, sp), Hub.open(b, sp)]);
    const t0 = performance.now();
    const got = new Promise<number>((res, rej) => {
      hb!.onMessage = () => res(performance.now() - t0);
      setTimeout(() => rej(new Error('no delivery in 15 s')), 15000);
    });
    ha.send(b, { gd: 1, kind: 'hello', from: a, n: rid() });
    const ms = await got;
    return { name, ok: true, ms: Math.round(ms) };
  } catch (e) { return { name, ok: false, error: (e as Error).message }; }
  finally { ha?.close(); hb?.close(); }
}

export class OnlineRoom {
  code = '';
  link: Link | null = null;
  private hub: Hub | null = null;
  private me = '';
  private guest = '';
  private offer = '';
  private answered = false;
  private closed = false;
  private timers: number[] = [];
  onStatus: (s: OnlineStatus, detail?: string) => void = () => {};
  /** The data channels are open: hand the link to the lobby. */
  onLink: (l: Link) => void = () => {};
  /** Relays in use right now (status line, tests). */
  get relays(): string[] { return this.hub?.names ?? []; }

  /** Host: takes a GD-#### code and waits for a guest, every relay open. */
  async host(): Promise<string> {
    this.onStatus('connecting');
    const code = `GD-${String(1000 + Math.floor(Math.random() * 9000))}`;
    try { this.hub = await Hub.open(addrOf(code)); } catch (e) { this.onStatus('error', 'signal'); throw e; }
    this.code = code;
    this.me = addrOf(code);
    note(`host ${this.code} on ${this.hub.names.join(', ')}`);
    this.hub.onMessage = m => void this.hostMessage(m);
    this.onStatus('waiting');
    return this.code;
  }

  private async hostMessage(m: Msg): Promise<void> {
    if (this.closed) return;
    if (m.kind === 'hello') {
      if (this.link?.open) { if (m.from !== this.guest) this.hub?.send(m.from, { gd: 1, kind: 'full', from: this.me, n: rid() }); return; }
      // the same guest again (a repeated hello, or one through another relay): the same offer again
      if (m.from === this.guest && this.offer && this.link) { this.hub?.send(m.from, { gd: 1, kind: 'offer', from: this.me, code: this.offer, n: rid() }); return; }
      this.guest = m.from;
      this.answered = false;
      this.onStatus('guest');
      this.link?.close();
      const l = (this.link = new Link('host', true));
      l.onOpen = () => this.opened(l);
      this.offer = '';
      const offer = await l.createOffer();
      if (this.link !== l) return;
      this.offer = offer;
      this.hub?.send(m.from, { gd: 1, kind: 'offer', from: this.me, code: offer, n: rid() });
      this.onStatus('linking');
    } else if (m.kind === 'answer' && m.from === this.guest && this.link && m.code && !this.answered) {
      this.answered = true;
      try { await this.link.acceptAnswer(m.code); } catch (e) { this.answered = false; note(`answer failed ${(e as Error).message}`); }
    }
  }

  /** Guest: finds the room and links up. */
  async join(code: string): Promise<void> {
    this.code = code;
    this.onStatus('checking');
    this.me = `g${rid()}`;
    try { this.hub = await Hub.open(this.me); } catch { this.onStatus('error', 'signal'); return; }
    if (this.closed) { this.hub.close(); return; }
    note(`guest for ${code} on ${this.hub.names.join(', ')}`);
    const host = addrOf(code);
    let answer = '';
    this.hub.onMessage = async m => {
      if (this.closed || m.from !== host) return;
      if (m.kind === 'full') { this.onStatus('error', 'room-full'); return; }
      if (m.kind === 'offer' && m.code && !this.link) {
        this.onStatus('found');
        const l = (this.link = new Link('join', true));
        l.onOpen = () => this.opened(l);
        try { answer = await l.acceptOffer(m.code); } catch (e) { this.onStatus('error', (e as Error).message); return; }
        this.hub?.send(host, { gd: 1, kind: 'answer', from: this.me, code: answer, n: rid() });
        this.onStatus('linking');
        // the answer again a few times, in case one copy was lost
        for (const ms of [3000, 6000, 10000]) this.later(() => { if (!this.link?.open && answer) this.hub?.send(host, { gd: 1, kind: 'answer', from: this.me, code: answer, n: rid() }); }, ms);
        this.later(() => { if (!this.closed && !this.link?.open) this.onStatus('error', 'p2p-failed'); }, 30000);
      }
    };
    // hello through every relay (and those ready later), again every 3 s until the host answers
    this.hub.greet(host, { gd: 1, kind: 'hello', from: this.me, n: rid() });
    for (let k = 1; k <= 8; k++) this.later(() => { if (!this.link) this.hub?.send(host, { gd: 1, kind: 'hello', from: this.me, n: rid() }); }, k * 3000);
    this.later(() => { if (!this.link && !this.closed) this.onStatus('error', 'room-not-found'); }, 26000);
  }

  private later(f: () => void, ms: number): void { this.timers.push(window.setTimeout(() => { if (!this.closed) f(); }, ms)); }

  private opened(l: Link): void {
    this.onStatus('open');
    for (const t of this.timers) clearTimeout(t);
    this.hub?.close(); this.hub = null;
    this.onLink(l);
  }

  /** Leaves (the link, if open, is handed over and stays open). */
  close(keepLink = false): void {
    this.closed = true;
    for (const t of this.timers) clearTimeout(t);
    this.hub?.close(); this.hub = null;
    if (!keepLink) this.link?.close();
  }
}

/** Where a shared link points: the public web build on GitHub Pages. */
export function shareUrl(code: string): string {
  // the public web build, unless this page is that build (or another copy on GitHub Pages)
  const here = location.hostname.endsWith('github.io') ? location.origin + location.pathname : PUBLIC_WEB;
  return `${here}?room=${encodeURIComponent(code)}`;
}
export const PUBLIC_WEB = 'https://momenkun30-lab.github.io/gun-down/';
