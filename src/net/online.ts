// Online rooms: two players anywhere meet through public relays, then talk peer-to-peer over the
// same WebRTC data channels as the Wi-Fi mode (STUN candidates added).
//
// Relays (all at once; the first message through wins, duplicates are dropped):
//   - two public MQTT brokers over secure WebSocket (HiveMQ, EMQX): a tiny MQTT 3.1.1 client below
//   - the PeerJS cloud server (its WebSocket protocol, spoken directly)
// Only three short messages cross a relay: the guest's hello, the host's connection offer and the
// guest's answer. The game itself never goes through them.
//
// Room code: GD-1234. The host listens on the room's address; the guest listens on a random
// address, says hello, gets the offer, answers; the data channels open and the relays close.
import { Link } from './link';

const PREFIX = 'sdgenesis-gundown-v1-';
type Kind = 'hello' | 'offer' | 'answer' | 'full';
interface Msg { gd: 1; kind: Kind; from: string; code?: string }

export type OnlineStatus = 'connecting' | 'waiting' | 'guest' | 'linking' | 'open' | 'error';

/** Last signalling events (tests and the debug overlay). */
export const signalLog: string[] = [];
const note = (s: string) => { signalLog.push(`${(performance.now() / 1000).toFixed(1)} ${s}`); if (signalLog.length > 60) signalLog.shift(); };

const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const addrOf = (room: string) => room.toLowerCase().replace(/[^a-z0-9]/g, '');
export const peerIdFor = (room: string) => PREFIX + addrOf(room);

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
}

// ------------------------------------------------------------------ MQTT over WebSocket (3.1.1, QoS 0)

const MQTT_BROKERS = ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt'];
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
  private buf = new Uint8Array(0);
  private ping = 0;
  private constructor(readonly name: string, private ws: WebSocket) {
    ws.onmessage = ev => this.data(new Uint8Array(ev.data as ArrayBuffer));
    ws.onclose = e => { note(`${name} closed ${e.code}`); clearInterval(this.ping); };
    this.ping = window.setInterval(() => this.raw(new Uint8Array([0xc0, 0])), 25000);
  }

  /** Connects and subscribes to `addr`; rejects if the broker cannot be reached in time. */
  static open(url: string, addr: string, timeoutMs = 20000): Promise<MqttRelay> {
    const name = `mqtt:${new URL(url).hostname.split('.').slice(-2, -1)[0] ?? url}`;
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try { ws = new WebSocket(url, 'mqtt'); } catch { reject(new Error(`${name}-unreachable`)); return; }
      ws.binaryType = 'arraybuffer';
      const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error(`${name}-timeout`)); }, timeoutMs);
      ws.onerror = () => { clearTimeout(timer); reject(new Error(`${name}-unreachable`)); };
      ws.onopen = () => {
        // CONNECT: protocol "MQTT" level 4, clean session, keep-alive 60 s
        const vh = new Uint8Array([...mqttString('MQTT'), 4, 0x02, 0, 60]);
        ws.send(mqttPacket(0x10, vh, mqttString(`gd${rid()}`)).buffer as ArrayBuffer);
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
  close(): void { clearInterval(this.ping); try { this.raw(new Uint8Array([0xe0, 0])); this.ws.close(); } catch { /* ignore */ } }
}

// ------------------------------------------------------------------ PeerJS cloud server

const PEERJS = 'wss://0.peerjs.com/peerjs';
interface PeerEnvelope { type: string; src?: string; dst?: string; payload?: Msg & { msg?: string } }

class PeerRelay implements Relay {
  readonly name = 'peerjs';
  onMessage: (m: Msg) => void = () => {};
  private hb = 0;
  private constructor(private ws: WebSocket) {
    this.hb = window.setInterval(() => this.raw({ type: 'HEARTBEAT' }), 5000);
    ws.onmessage = ev => {
      try {
        const e = JSON.parse(String(ev.data)) as PeerEnvelope;
        if (e.type === 'HEARTBEAT') return;
        note(`peerjs in ${e.type} ${e.payload?.kind ?? e.payload?.msg ?? ''}`);
        if (e.payload?.gd === 1) this.onMessage(e.payload);
      } catch { /* ignore */ }
    };
    ws.onclose = e => { note(`peerjs closed ${e.code}`); clearInterval(this.hb); };
  }

  /** Registers `addr`; rejects if the address is taken ('id-taken') or the server is unreachable. */
  static open(addr: string, timeoutMs = 20000): Promise<PeerRelay> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try { ws = new WebSocket(`${PEERJS}?key=peerjs&id=${encodeURIComponent(PREFIX + addr)}&token=${rid()}&version=1.5.4`); } catch { reject(new Error('peerjs-unreachable')); return; }
      const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error('peerjs-timeout')); }, timeoutMs);
      ws.onerror = () => { clearTimeout(timer); reject(new Error('peerjs-unreachable')); };
      ws.onmessage = ev => {
        let m: PeerEnvelope; try { m = JSON.parse(String(ev.data)) as PeerEnvelope; } catch { return; }
        if (m.type === 'OPEN') { clearTimeout(timer); note('peerjs ready'); resolve(new PeerRelay(ws)); }
        else if (m.type === 'ID-TAKEN') { clearTimeout(timer); ws.close(); reject(new Error('id-taken')); }
        else if (m.type === 'ERROR') { clearTimeout(timer); ws.close(); reject(new Error(m.payload?.msg ?? 'peerjs-error')); }
      };
    });
  }

  private raw(o: object): void { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o)); }
  send(to: string, m: Msg): void {
    note(`peerjs out ${m.kind} -> ${to}`);
    // shaped like a PeerJS offer, so the server relays it like any other
    this.raw({ type: 'OFFER', dst: PREFIX + to, payload: { ...m, type: 'data', connectionId: `dc_${m.from}`, sdp: { type: 'offer', sdp: '' } } });
  }
  close(): void { clearInterval(this.hb); try { this.raw({ type: 'LEAVE' }); this.ws.close(); } catch { /* ignore */ } }
}

// ------------------------------------------------------------------ the relays together

class Hub {
  private relays: Relay[] = [];
  private seen = new Set<string>();
  onMessage: (m: Msg) => void = () => {};

  /**
   * Opens every relay; resolves as soon as one is ready (the others join when they are), rejects
   * if none is. A host whose code is already held on PeerJS gets 'id-taken' and picks another code.
   */
  static open(addr: string, host = false): Promise<Hub> {
    const h = new Hub();
    return new Promise((resolve, reject) => {
      let pending = MQTT_BROKERS.length + 1, done = false;
      const fail = (e: unknown) => {
        const msg = (e as Error).message;
        note(`relay failed: ${msg}`);
        if (host && msg === 'id-taken' && !done) { done = true; h.close(); reject(new Error('id-taken')); return; }
        if (--pending === 0 && !done) { done = true; if (h.relays.length) resolve(h); else reject(new Error('signal')); }
      };
      const ok = (r: Relay) => {
        if (h.closed) { r.close(); return; }
        h.add(r); pending--;
        // the host waits for PeerJS (it is the only relay that can say the code is taken), or for every relay
        if (!done && (!host || r.name === 'peerjs' || pending === 0)) { done = true; resolve(h); }
      };
      for (const u of MQTT_BROKERS) MqttRelay.open(u, addr).then(ok, fail);
      PeerRelay.open(addr).then(ok, fail);
    });
  }
  private closed = false;
  /** Sent on every relay, including those that are ready later (the guest's hello). */
  private greeting: { to: string; m: Msg } | null = null;
  greet(to: string, m: Msg): void { this.greeting = { to, m }; this.send(to, m); }
  private add(r: Relay): void {
    this.relays.push(r);
    if (this.greeting) r.send(this.greeting.to, this.greeting.m);
    r.onMessage = m => {
      const key = `${m.kind}|${m.from}|${(m.code ?? '').length}`;
      if (this.seen.has(key)) return;
      this.seen.add(key);
      this.onMessage(m);
    };
  }
  get names(): string[] { return this.relays.map(r => r.name); }
  send(to: string, m: Msg): void { for (const r of this.relays) r.send(to, m); }
  close(): void { this.closed = true; for (const r of this.relays) r.close(); this.relays.length = 0; }
}

export class OnlineRoom {
  code = '';
  link: Link | null = null;
  private hub: Hub | null = null;
  private me = '';
  private guest = '';
  private closed = false;
  onStatus: (s: OnlineStatus, detail?: string) => void = () => {};
  /** The data channels are open: hand the link to the lobby. */
  onLink: (l: Link) => void = () => {};

  /** Host: takes a free GD-#### code and waits for a guest. */
  async host(): Promise<string> {
    this.onStatus('connecting');
    for (let tries = 0; tries < 6 && !this.hub; tries++) {
      const code = `GD-${String(1000 + Math.floor(Math.random() * 9000))}`;
      try {
        this.hub = await Hub.open(addrOf(code), true);
        this.code = code;
        this.me = addrOf(code);
      } catch (e) {
        if ((e as Error).message !== 'id-taken') { this.onStatus('error', 'signal'); throw e; }
      }
    }
    if (!this.hub) { this.onStatus('error', 'signal'); throw new Error('signal'); }
    note(`host ${this.code} on ${this.hub.names.join(', ')}`);
    this.hub.onMessage = m => void this.hostMessage(m);
    this.onStatus('waiting');
    return this.code;
  }

  private async hostMessage(m: Msg): Promise<void> {
    if (this.closed) return;
    if (m.kind === 'hello') {
      if (this.guest && this.guest !== m.from && this.link?.open) { this.hub?.send(m.from, { gd: 1, kind: 'full', from: this.me }); return; }
      this.guest = m.from;
      this.onStatus('guest');
      this.link?.close();
      const l = (this.link = new Link('host', true));
      l.onOpen = () => this.opened(l);
      const offer = await l.createOffer();
      this.hub?.send(m.from, { gd: 1, kind: 'offer', from: this.me, code: offer });
      this.onStatus('linking');
    } else if (m.kind === 'answer' && m.from === this.guest && this.link && m.code) {
      try { await this.link.acceptAnswer(m.code); } catch (e) { this.onStatus('error', (e as Error).message); }
    }
  }

  /** Guest: finds the room and links up. */
  async join(code: string): Promise<void> {
    this.code = code;
    this.onStatus('connecting');
    this.me = `g${rid()}`;
    try { this.hub = await Hub.open(this.me); } catch { this.onStatus('error', 'signal'); return; }
    if (this.closed) { this.hub.close(); return; }
    note(`guest for ${code} on ${this.hub.names.join(', ')}`);
    const host = addrOf(code);
    let answered = false;
    this.hub.onMessage = async m => {
      if (this.closed || m.from !== host) return;
      if (m.kind === 'full') { this.onStatus('error', 'room-full'); return; }
      if (m.kind === 'offer' && m.code && !answered) {
        answered = true;
        this.onStatus('linking');
        const l = (this.link = new Link('join', true));
        l.onOpen = () => this.opened(l);
        try { this.hub?.send(host, { gd: 1, kind: 'answer', from: this.me, code: await l.acceptOffer(m.code) }); } catch (e) { this.onStatus('error', (e as Error).message); }
      }
    };
    // hello through every relay (and those that are ready later); duplicates are dropped on the host
    this.hub.greet(host, { gd: 1, kind: 'hello', from: this.me });
    // if nobody answers, the room does not exist (or the host left)
    setTimeout(() => { if (!answered && !this.closed && !this.link?.open) this.onStatus('error', 'room-not-found'); }, 20000);
    setTimeout(() => { if (!this.closed && !this.link?.open && answered) this.onStatus('error', 'p2p-failed'); }, 32000);
  }

  private opened(l: Link): void {
    this.onStatus('open');
    this.hub?.close(); this.hub = null;
    this.onLink(l);
  }

  /** Leaves (the link, if open, is handed over and stays open). */
  close(keepLink = false): void {
    this.closed = true;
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
