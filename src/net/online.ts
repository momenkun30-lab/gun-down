// Online rooms: two players anywhere meet through a public signalling server (the PeerJS cloud
// server, spoken to directly over its WebSocket protocol), then talk peer-to-peer over the same
// WebRTC data channels as the Wi-Fi mode (STUN candidates added).
//
// Room code: GD-1234. The host registers the peer id derived from the code; the guest connects
// with a random id and says hello; the host answers with its connection offer, the guest replies
// with its answer, the data channels open, and the signalling socket is closed.
import { Link } from './link';

const SERVER = 'wss://0.peerjs.com/peerjs';
const KEY = 'peerjs';
const PREFIX = 'sdgenesis-gundown-v1-';
type Kind = 'hello' | 'offer' | 'answer' | 'full';
interface Envelope { type: string; src?: string; dst?: string; payload?: { gd?: number; kind?: Kind; code?: string; msg?: string } }

export type OnlineStatus = 'connecting' | 'waiting' | 'guest' | 'linking' | 'open' | 'error';

/** Last signalling events (tests and the debug overlay). */
export const signalLog: string[] = [];
const note = (s: string) => { signalLog.push(`${(performance.now() / 1000).toFixed(1)} ${s}`); if (signalLog.length > 40) signalLog.shift(); };

const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const peerIdFor = (room: string) => PREFIX + room.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Normalises what a player typed, pasted or scanned (a code or a link with ?room=) to GD-1234. */
export function parseRoom(s: string): string | null {
  const t = s.trim();
  const m = /[?&]room=([A-Za-z]{2}-?\d{4})/.exec(t) ?? /\b(GD)[- ]?(\d{4})\b/i.exec(t);
  if (!m) return null;
  const raw = (m[2] ? `${m[1]}-${m[2]}` : m[1]).toUpperCase();
  return raw.includes('-') ? raw : `${raw.slice(0, 2)}-${raw.slice(2)}`;
}

/** Minimal client for the PeerJS signalling protocol. */
class Signal {
  private ws: WebSocket;
  private hb = 0;
  onMessage: (e: Envelope) => void = () => {};
  onClose: () => void = () => {};

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.hb = window.setInterval(() => this.raw({ type: 'HEARTBEAT' }), 5000);
    ws.onmessage = ev => {
      try {
        const m = JSON.parse(String(ev.data)) as Envelope;
        if (m.type !== 'HEARTBEAT') note(`in ${m.type} ${m.src ?? ''} ${m.payload?.kind ?? m.payload?.msg ?? ''}`);
        this.onMessage(m);
      } catch { /* ignore */ }
    };
    ws.onclose = e => { note(`closed ${e.code}`); clearInterval(this.hb); this.onClose(); };
  }

  /** Connects as `id`; resolves when the server confirms (OPEN), rejects if the id is taken. */
  static open(id: string, timeoutMs = 12000): Promise<Signal> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${SERVER}?key=${KEY}&id=${encodeURIComponent(id)}&token=${rid()}&version=1.5.4`);
      const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error('signal-timeout')); }, timeoutMs);
      ws.onerror = () => { clearTimeout(timer); reject(new Error('signal-unreachable')); };
      ws.onmessage = ev => {
        let m: Envelope; try { m = JSON.parse(String(ev.data)) as Envelope; } catch { return; }
        note(`open-phase ${m.type} ${m.payload?.msg ?? ''}`);
        if (m.type === 'OPEN') { clearTimeout(timer); resolve(new Signal(ws)); }
        else if (m.type === 'ID-TAKEN') { clearTimeout(timer); ws.close(); reject(new Error('id-taken')); }
        else if (m.type === 'ERROR') { clearTimeout(timer); ws.close(); reject(new Error(m.payload?.msg ?? 'signal-error')); }
      };
    });
  }

  private raw(o: object): void { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o)); }
  send(dst: string, type: 'OFFER' | 'ANSWER' | 'CANDIDATE', kind: Kind, code = ''): void {
    note(`out ${type} ${kind} -> ${dst}`);
    this.raw({ type, dst, payload: { gd: 1, kind, code } });
  }
  close(): void { clearInterval(this.hb); try { this.ws.close(); } catch { /* ignore */ } }
}

export class OnlineRoom {
  code = '';
  link: Link | null = null;
  private sig: Signal | null = null;
  private guest = '';
  private closed = false;
  onStatus: (s: OnlineStatus, detail?: string) => void = () => {};
  /** The data channels are open: hand the link to the lobby. */
  onLink: (l: Link) => void = () => {};

  /** Host: reserves a free GD-#### code and waits for a guest. */
  async host(): Promise<string> {
    this.onStatus('connecting');
    for (let tries = 0; tries < 6; tries++) {
      const code = `GD-${String(1000 + Math.floor(Math.random() * 9000))}`;
      try {
        this.sig = await Signal.open(peerIdFor(code));
        this.code = code;
        break;
      } catch (e) {
        if ((e as Error).message !== 'id-taken') { this.onStatus('error', (e as Error).message); throw e; }
      }
    }
    if (!this.sig) { this.onStatus('error', 'no-code'); throw new Error('no-code'); }
    this.sig.onMessage = m => void this.hostMessage(m);
    this.sig.onClose = () => { if (!this.link?.open && !this.closed) this.onStatus('error', 'signal-closed'); };
    this.onStatus('waiting');
    return this.code;
  }

  private async hostMessage(m: Envelope): Promise<void> {
    const p = m.payload;
    if (!p?.gd || !m.src) return;
    if (p.kind === 'hello') {
      if (this.guest && this.guest !== m.src && this.link?.open) { this.sig?.send(m.src, 'CANDIDATE', 'full'); return; }
      this.guest = m.src;
      this.onStatus('guest');
      this.link?.close();
      const l = (this.link = new Link('host', true));
      l.onOpen = () => this.opened(l);
      const offer = await l.createOffer();
      this.sig?.send(m.src, 'OFFER', 'offer', offer);
      this.onStatus('linking');
    } else if (p.kind === 'answer' && m.src === this.guest && this.link && p.code) {
      try { await this.link.acceptAnswer(p.code); } catch (e) { this.onStatus('error', (e as Error).message); }
    }
  }

  /** Guest: finds the room and links up. */
  async join(code: string): Promise<void> {
    this.code = code;
    this.onStatus('connecting');
    this.sig = await Signal.open(`${PREFIX}guest-${rid()}`);
    const host = peerIdFor(code);
    let answered = false;
    this.sig.onMessage = async m => {
      const p = m.payload;
      if (m.type === 'EXPIRE' || (m.type === 'ERROR' && !answered)) { this.onStatus('error', 'room-not-found'); return; }
      if (!p?.gd || m.src !== host) return;
      if (p.kind === 'full') { this.onStatus('error', 'room-full'); return; }
      if (p.kind === 'offer' && p.code) {
        answered = true;
        this.onStatus('linking');
        this.link?.close();
        const l = (this.link = new Link('join', true));
        l.onOpen = () => this.opened(l);
        try { this.sig?.send(host, 'ANSWER', 'answer', await l.acceptOffer(p.code)); } catch (e) { this.onStatus('error', (e as Error).message); }
      }
    };
    this.sig.send(host, 'CANDIDATE', 'hello');
    // if nobody answers, the room does not exist (or the host left)
    setTimeout(() => { if (!answered && !this.closed && !this.link?.open) this.onStatus('error', 'room-not-found'); }, 15000);
    setTimeout(() => { if (!this.closed && !this.link?.open && answered) this.onStatus('error', 'p2p-failed'); }, 30000);
  }

  private opened(l: Link): void {
    this.onStatus('open');
    this.sig?.close(); this.sig = null;
    this.onLink(l);
  }

  /** Leaves (the link, if open, is handed over and stays open). */
  close(keepLink = false): void {
    this.closed = true;
    this.sig?.close(); this.sig = null;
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
