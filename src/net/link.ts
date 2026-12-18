// Two-phone link over WebRTC, no server: the host's connection offer and the joiner's answer are
// each packed (deflate + base64url) into a short code shown as a QR. Host candidates only, so it
// works on the same Wi-Fi or on one phone's hotspot with no internet. Two data channels:
// "rel" (reliable, ordered: events) and "snap" (unordered, no retransmits: state snapshots).

export type LinkRole = 'host' | 'join';
type Msg = [string, ...unknown[]];

const PREFIX = { offer: 'GD1H.', answer: 'GD1J.' };
/** Public STUN servers for online play (no TURN relay: see README for networks that need one). */
export const ONLINE_ICE: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302', 'stun:stun3.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:global.stun.twilio.com:3478' },
  // port 443, for networks that block the usual STUN ports
  { urls: 'stun:stun.nextcloud.com:443' },
];

async function pack(text: string): Promise<string> {
  let bytes = new TextEncoder().encode(text);
  try {
    const cs = new CompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(cs);
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  } catch { /* no CompressionStream: send it raw */ }
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function unpack(code: string): Promise<string> {
  const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  try {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return await new Response(stream).text();
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** Drops SDP lines a data-channel-only session does not need, to keep the QR small. */
function slim(sdp: string): string {
  return sdp.split('\r\n').filter(l => l && !/^a=(extmap-allow-mixed|msid-semantic|ice-options|sendrecv)/.test(l)).join('\r\n') + '\r\n';
}

export class Link {
  readonly role: LinkRole;
  private pc: RTCPeerConnection;
  private rel: RTCDataChannel | null = null;
  private snap: RTCDataChannel | null = null;
  open = false;
  onOpen: () => void = () => {};
  onClose: () => void = () => {};
  onMessage: (m: Msg) => void = () => {};
  private closed = false;

  /**
   * `online`: also gather public (STUN) candidates so two phones on different networks can meet;
   * the Wi-Fi mode keeps host candidates only (works with no internet at all).
   */
  constructor(role: LinkRole, private online = false) {
    this.role = role;
    this.pc = new RTCPeerConnection({ iceServers: online ? ONLINE_ICE : [] });
    if (role === 'host') {
      this.bind(this.pc.createDataChannel('rel', { ordered: true }));
      this.bind(this.pc.createDataChannel('snap', { ordered: false, maxRetransmits: 0 }));
    } else {
      this.pc.ondatachannel = e => this.bind(e.channel);
    }
    this.pc.onconnectionstatechange = () => {
      const st = this.pc.connectionState;
      if ((st === 'failed' || st === 'closed' || st === 'disconnected') && this.open) this.close();
    };
  }

  private bind(ch: RTCDataChannel): void {
    if (ch.label === 'rel') this.rel = ch; else this.snap = ch;
    ch.onopen = () => { if (this.rel?.readyState === 'open' && this.snap?.readyState === 'open' && !this.open) { this.open = true; this.onOpen(); } };
    ch.onclose = () => { if (this.open) this.close(); };
    ch.onmessage = e => { try { this.onMessage(JSON.parse(e.data as string) as Msg); } catch { /* ignore bad packet */ } };
  }

  /** Waits for ICE gathering: 3 s at most on Wi-Fi (host candidates are quick), 5 s online. */
  private gathered(): Promise<void> {
    if (this.pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise(res => {
      const done = () => { if (this.pc.iceGatheringState === 'complete') { this.pc.removeEventListener('icegatheringstatechange', done); res(); } };
      this.pc.addEventListener('icegatheringstatechange', done);
      // public (STUN) candidates can take a moment on mobile data
      setTimeout(res, this.online ? 5000 : 3000);
    });
  }

  /** Host step 1: my offer code. */
  async createOffer(): Promise<string> {
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await this.gathered();
    return PREFIX.offer + await pack(slim(this.pc.localDescription!.sdp));
  }

  /** Join step: takes the host's code, returns my answer code. */
  async acceptOffer(code: string): Promise<string> {
    const c = code.trim();
    if (!c.startsWith(PREFIX.offer)) throw new Error('not a host code');
    await this.pc.setRemoteDescription({ type: 'offer', sdp: await unpack(c.slice(PREFIX.offer.length)) });
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    await this.gathered();
    return PREFIX.answer + await pack(slim(this.pc.localDescription!.sdp));
  }

  /** Host step 2: takes the joiner's answer code. */
  async acceptAnswer(code: string): Promise<void> {
    const c = code.trim();
    if (!c.startsWith(PREFIX.answer)) throw new Error('not a join code');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: await unpack(c.slice(PREFIX.answer.length)) });
  }

  send(type: string, ...args: unknown[]): void { if (this.rel?.readyState === 'open') this.rel.send(JSON.stringify([type, ...args])); }
  sendSnap(type: string, ...args: unknown[]): void { if (this.snap?.readyState === 'open' && this.snap.bufferedAmount < 64000) this.snap.send(JSON.stringify([type, ...args])); }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const was = this.open;
    this.open = false;
    try { this.rel?.close(); this.snap?.close(); this.pc.close(); } catch { /* ignore */ }
    if (was) this.onClose();
  }
}

export function isLinkCode(s: string): boolean { return s.startsWith(PREFIX.offer) || s.startsWith(PREFIX.answer); }
