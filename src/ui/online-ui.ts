// Online play screens: create / join a room (code, share link, full QR with a quiet zone, copy /
// share / save buttons, scan), the two-player lobby (only Player 1 can start), and the text chat
// drawer used in the lobby and during the match (no microphone). Arabic lines right-to-left,
// English left-to-right, per message.
import { el, tap } from './screens';
import { t, tk } from './i18n';

const hasArabic = (s: string) => /[\u0600-\u06FF]/.test(s);
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

// ------------------------------------------------------------------ create / join

export class OnlineScreen {
  readonly el: HTMLDivElement;
  private body: HTMLElement;
  private status: HTMLElement;
  private code = ''; private link = ''; private qr: HTMLCanvasElement | null = null;
  onCreate: () => void = () => {};
  onJoin: (code: string) => void = () => {};
  onScan: () => void = () => {};
  onBack: () => void = () => {};

  constructor(root: HTMLElement) {
    this.el = el(root, 'online', 'overlay hidden', `
      <div class="card online-card">
        <h2 data-i18n="online.title"></h2>
        <div class="online-body"></div>
        <div class="coop-status online-status"></div>
        <div class="row"><button class="btn ghost" data-act="back" data-i18n="coop.back"></button></div>
      </div>`);
    this.body = this.el.querySelector('.online-body')!;
    this.status = this.el.querySelector('.online-status')!;
    tap(this.el, target => {
      const act = target.closest('[data-act]')?.getAttribute('data-act');
      if (act === 'back') this.onBack();
      if (act === 'create') this.onCreate();
      if (act === 'join-form') this.showJoin();
      if (act === 'join') this.onJoin((this.body.querySelector('input') as HTMLInputElement | null)?.value ?? '');
      if (act === 'scan') this.onScan();
      if (act === 'copy-code') this.copy(this.code);
      if (act === 'copy-link') this.copy(this.link);
      if (act === 'share') void this.share();
      if (act === 'save-qr') this.saveQr();
    });
    this.el.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') this.onJoin((e.target as HTMLInputElement).value); });
  }

  open(): void { this.el.classList.remove('hidden'); this.choose(); }
  close(): void { this.el.classList.add('hidden'); }

  choose(): void {
    this.setStatus('');
    this.body.innerHTML = `
      <div class="online-choice">
        <button class="btn primary big" data-act="create">${t('online.create')}</button>
        <button class="btn ghost big" data-act="join-form">${t('online.join')}</button>
      </div>`;
  }

  showJoin(prefill = ''): void {
    this.body.innerHTML = `
      <div class="online-join">
        <div class="coop-label">${t('online.enter')}</div>
        <input class="online-input" type="text" inputmode="text" autocomplete="off" spellcheck="false" maxlength="200" placeholder="GD-1234" value="${esc(prefill)}">
        <div class="row"><button class="btn primary" data-act="join">${t('online.go')}</button><button class="btn ghost" data-act="scan">${t('online.scan')}</button></div>
        <video class="scan-video hidden" playsinline muted></video>
      </div>`;
    (this.body.querySelector('input') as HTMLInputElement).focus({ preventScroll: true });
  }
  get video(): HTMLVideoElement | null { return this.body.querySelector('video'); }

  /** Host view: big code, the full QR on a white card, and the share buttons. */
  showRoom(code: string, link: string, qr: HTMLCanvasElement): void {
    this.code = code; this.link = link; this.qr = qr;
    this.body.innerHTML = `
      <div class="online-room">
        <div class="room-qr qr"></div>
        <div class="room-side">
          <div class="coop-label">${t('online.code')}</div>
          <div class="room-code" dir="ltr">${esc(code)}</div>
          <div class="room-link" dir="ltr">${esc(link)}</div>
          <div class="room-btns">
            <button class="btn ghost small" data-act="copy-code">${t('online.copyCode')}</button>
            <button class="btn ghost small" data-act="copy-link">${t('online.copyLink')}</button>
            <button class="btn ghost small" data-act="share">${t('online.share')}</button>
            <button class="btn ghost small" data-act="save-qr">${t('online.saveQr')}</button>
          </div>
        </div>
      </div>`;
    this.body.querySelector('.room-qr')!.appendChild(qr);
  }

  setStatus(s: string, err = false): void { this.status.textContent = s; this.status.classList.toggle('error', err); }

  private copy(s: string): void {
    const done = () => this.setStatus(t('online.copied'));
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(s).then(done).catch(() => this.fallbackCopy(s, done));
    else this.fallbackCopy(s, done);
  }
  private fallbackCopy(s: string, done: () => void): void {
    const ta = document.createElement('textarea'); ta.value = s; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch { /* ignore */ }
    ta.remove();
  }
  private async share(): Promise<void> {
    const text = `GUN DOWN — GEDAREF: ZERO HOUR · ${this.code}`;
    try {
      if (navigator.share) {
        const files: File[] = [];
        if (this.qr && navigator.canShare) {
          const blob = await new Promise<Blob | null>(r => this.qr!.toBlob(r, 'image/png'));
          if (blob) { const f = new File([blob], `${this.code}.png`, { type: 'image/png' }); if (navigator.canShare({ files: [f] })) files.push(f); }
        }
        await navigator.share(files.length ? { title: 'GUN DOWN', text, url: this.link, files } : { title: 'GUN DOWN', text, url: this.link });
      } else this.copy(`${text}\n${this.link}`);
    } catch { /* cancelled */ }
  }
  private saveQr(): void {
    if (!this.qr) return;
    // a bigger copy with a white quiet zone for printing / sending
    const pad = 32, src = this.qr, c = document.createElement('canvas');
    const scale = Math.max(1, Math.floor(512 / src.width));
    c.width = src.width * scale + pad * 2; c.height = src.height * scale + pad * 2 + 40;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingEnabled = false;
    g.drawImage(src, pad, pad, src.width * scale, src.height * scale);
    g.fillStyle = '#000'; g.font = 'bold 26px sans-serif'; g.textAlign = 'center';
    g.fillText(this.code, c.width / 2, c.height - 18);
    const a = document.createElement('a');
    a.download = `gun-down-${this.code}.png`; a.href = c.toDataURL('image/png');
    document.body.appendChild(a); a.click(); a.remove();
  }
}

// ------------------------------------------------------------------ lobby

export class LobbyScreen {
  readonly el: HTMLDivElement;
  readonly chat: ChatPanel;
  private p1: HTMLElement; private p2: HTMLElement; private foot: HTMLElement; private codeEl: HTMLElement;
  private host = true;
  onStart: () => void = () => {};
  onLeave: () => void = () => {};

  constructor(root: HTMLElement) {
    this.el = el(root, 'lobby', 'overlay hidden', `
      <div class="card lobby-card">
        <div class="lobby-head"><h2 data-i18n="lobby.title"></h2><div class="lobby-code" dir="ltr"></div></div>
        <div class="lobby-grid">
          <div class="lobby-players">
            <div class="lobby-slot" data-slot="1"></div>
            <div class="lobby-slot" data-slot="2"></div>
          </div>
          <div class="lobby-chat"></div>
        </div>
        <div class="lobby-foot"></div>
      </div>`);
    this.p1 = this.el.querySelector('[data-slot="1"]')!;
    this.p2 = this.el.querySelector('[data-slot="2"]')!;
    this.foot = this.el.querySelector('.lobby-foot')!;
    this.codeEl = this.el.querySelector('.lobby-code')!;
    this.chat = new ChatPanel(this.el.querySelector('.lobby-chat')!, true);
    tap(this.el, target => {
      const act = target.closest('[data-act]')?.getAttribute('data-act');
      if (act === 'start') this.onStart();
      if (act === 'leave') this.onLeave();
    });
  }

  open(host: boolean, code: string): void {
    this.host = host;
    this.codeEl.textContent = code;
    this.set(true, true);
    this.el.classList.remove('hidden');
  }
  close(): void { this.el.classList.add('hidden'); }
  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }

  /** Slot states; only Player 1 (the host) gets the Start button, enabled once Player 2 is in. */
  set(p1In: boolean, p2In: boolean): void {
    const slot = (n: 1 | 2, on: boolean) => {
      const me = (n === 1) === this.host;
      return `<div class="slot-badge">${n}</div><div class="slot-name">${t(n === 1 ? 'lobby.p1' : 'lobby.p2')}${me ? ` <i>(${t('lobby.you')})</i>` : ''}</div>
        <div class="slot-state ${on ? 'on' : ''}"><span class="dot"></span>${on ? t('lobby.ready') : t('lobby.empty')}</div>`;
    };
    this.p1.innerHTML = slot(1, p1In); this.p2.innerHTML = slot(2, p2In);
    this.p1.classList.toggle('on', p1In); this.p2.classList.toggle('on', p2In);
    this.foot.innerHTML = this.host
      ? `<button class="btn ghost" data-act="leave">${t('lobby.leave')}</button><button class="btn primary big lobby-start" data-act="start" ${p2In ? '' : 'disabled'}>${t('lobby.start')}</button>`
      : `<button class="btn ghost" data-act="leave">${t('lobby.leave')}</button><div class="lobby-wait">${t('lobby.waitHost')}</div>`;
  }
}

// ------------------------------------------------------------------ chat

export interface ChatLine { from: 1 | 2; text: string }

/** Chat log + input. `docked` = always open (lobby); otherwise a drawer with toasts while collapsed. */
export class ChatPanel {
  readonly root: HTMLElement;
  private log: HTMLElement;
  private input: HTMLInputElement;
  private toasts: HTMLElement | null = null;
  private openState: boolean;
  private unread = 0;
  me: 1 | 2 = 1;
  onSend: (text: string) => void = () => {};
  readonly lines: ChatLine[] = [];

  constructor(host: HTMLElement, private docked: boolean) {
    this.openState = docked;
    this.root = document.createElement('div');
    this.root.className = `chat ${docked ? 'docked' : 'drawer'}`;
    this.root.innerHTML = `
      ${docked ? '' : `<button class="chat-toggle" data-act="chat-toggle" aria-label="chat"><svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg><b class="chat-badge"></b></button>`}
      <div class="chat-box">
        <div class="chat-title">${t('chat.title')}</div>
        <div class="chat-log"></div>
        <form class="chat-form"><input class="chat-input" type="text" maxlength="160" autocomplete="off" placeholder="${t('chat.placeholder')}"><button class="btn primary small" type="submit">${t('chat.send')}</button></form>
      </div>`;
    host.appendChild(this.root);
    this.log = this.root.querySelector('.chat-log')!;
    this.input = this.root.querySelector('.chat-input')!;
    if (!docked) { this.toasts = document.createElement('div'); this.toasts.className = 'chat-toasts'; host.appendChild(this.toasts); }
    this.root.querySelector('form')!.addEventListener('submit', e => { e.preventDefault(); this.submit(); });
    this.input.addEventListener('input', () => { this.input.dir = hasArabic(this.input.value) ? 'rtl' : 'ltr'; });
    // keep the game's keyboard controls out of the text field
    for (const ev of ['keydown', 'keyup'] as const) this.input.addEventListener(ev, e => e.stopPropagation());
    this.root.addEventListener('pointerdown', e => e.stopPropagation());
    this.root.querySelector('[data-act="chat-toggle"]')?.addEventListener('click', () => this.toggle());
    this.apply();
  }

  private submit(): void {
    const text = this.input.value.trim();
    if (!text) return;
    this.input.value = '';
    this.add(this.me, text);
    this.onSend(text);
  }

  /** A message arrives (or is sent). */
  add(from: 1 | 2, text: string): void {
    const clean = text.slice(0, 160);
    this.lines.push({ from, text: clean });
    const row = document.createElement('div');
    row.className = `chat-line ${from === this.me ? 'mine' : 'theirs'}`;
    row.dir = hasArabic(clean) ? 'rtl' : 'ltr';
    row.innerHTML = `<b>${t(from === 1 ? 'chat.p1' : 'chat.p2')}</b><span>${esc(clean)}</span>`;
    this.log.appendChild(row);
    while (this.log.children.length > 60) this.log.firstElementChild!.remove();
    this.log.scrollTop = this.log.scrollHeight;
    if (!this.openState && from !== this.me) { this.unread++; this.toast(from, clean); this.apply(); }
  }

  /** A line from the game itself (someone left, …). */
  note(text: string): void {
    const row = document.createElement('div');
    row.className = 'chat-line note';
    row.dir = hasArabic(text) ? 'rtl' : 'ltr';
    row.textContent = text;
    this.log.appendChild(row);
    this.log.scrollTop = this.log.scrollHeight;
  }

  private toast(from: 1 | 2, text: string): void {
    if (!this.toasts) return;
    const d = document.createElement('div');
    d.className = 'chat-toast'; d.dir = hasArabic(text) ? 'rtl' : 'ltr';
    d.innerHTML = `<b>${t(from === 1 ? 'chat.p1' : 'chat.p2')}</b> ${esc(text)}`;
    this.toasts.appendChild(d);
    setTimeout(() => d.classList.add('out'), 3600);
    setTimeout(() => d.remove(), 4200);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild!.remove();
  }

  toggle(force?: boolean): void { this.openState = force ?? !this.openState; if (this.openState) this.unread = 0; this.apply(); if (this.openState && !this.docked) this.input.focus({ preventScroll: true }); }
  get isOpen(): boolean { return this.openState; }
  private apply(): void {
    this.root.classList.toggle('open', this.openState);
    const b = this.root.querySelector('.chat-badge');
    if (b) b.textContent = this.unread ? String(this.unread) : '';
  }
  show(on: boolean): void { this.root.style.display = on ? '' : 'none'; if (this.toasts) this.toasts.style.display = on ? '' : 'none'; }
  clear(): void { this.log.innerHTML = ''; this.lines.length = 0; this.unread = 0; this.apply(); }
}

/** Error key for an online failure reason. */
export function onlineError(detail?: string): string {
  const k = `online.err.${detail}`;
  const s = tk(k);
  return s === k ? t('online.err.signal') : s;
}
