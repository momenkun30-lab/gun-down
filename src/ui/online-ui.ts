// Online play screens: create / join a room (code, share link, full QR with a quiet zone, copy /
// share / save buttons, scan), the two-player lobby (only Player 1 can start), and the text chat
// drawer used in the lobby and during the match (no microphone). Arabic lines right-to-left,
// English left-to-right, per message.
import { el, tap, txChoiceHtml, txQrHtml, txScreenHtml } from './screens';
import { applyI18n, t, tk, type I18nKey } from './i18n';
import { ICON, tx, txRefresh } from './tac';

const hasArabic = (s: string) => /[\u0600-\u06FF]/.test(s);
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

// ------------------------------------------------------------------ create / join

export class OnlineScreen {
  readonly el: HTMLDivElement;
  private body: HTMLElement;
  private sub: HTMLElement;
  private status: HTMLElement;
  private code = ''; private link = ''; private qr: HTMLCanvasElement | null = null;
  onCreate: () => void = () => {};
  onJoin: (code: string) => void = () => {};
  onScan: () => void = () => {};
  onBack: () => void = () => {};
  /** The key button: the online base alone, with a server check. */
  onPractice: () => void = () => {};

  constructor(root: HTMLElement) {
    this.el = el(root, 'online', 'overlay tx-screen hidden', txScreenHtml(ICON.globe, 'online.title', ''));
    this.body = this.el.querySelector('.tx-main')!;
    this.sub = this.el.querySelector('.tx-sub')!;
    this.status = this.el.querySelector('.tx-status')!;
    this.status.classList.add('online-status');
    tx(this.el);
    tap(this.el, target => {
      const act = target.closest('[data-act]')?.getAttribute('data-act');
      if (act === 'back') this.onBack();
      if (act === 'host') this.onCreate();
      if (act === 'join') { if (this.body.querySelector('.tx-input')) this.onJoin((this.body.querySelector('.tx-input') as HTMLInputElement).value); else this.showJoin(); }
      if (act === 'scan') this.onScan();
      if (act === 'paste-link') void navigator.clipboard?.readText().then(v => { const i = this.body.querySelector('.tx-input') as HTMLInputElement | null; if (i && v) { i.value = v.trim(); i.dispatchEvent(new Event('input')); } }).catch(() => {});
      if (act === 'copy-code') this.copy(this.code);
      if (act === 'copy-link') this.copy(this.link);
      if (act === 'share') void this.share();
      if (act === 'save-qr') this.saveQr();
      if (act === 'practice') this.onPractice();
    });
    this.el.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') this.onJoin((e.target as HTMLInputElement).value); });
  }

  open(): void { this.el.classList.remove('hidden'); this.choose(); requestAnimationFrame(() => txRefresh(this.el)); }
  close(): void { this.el.classList.add('hidden'); }

  private render(sub: I18nKey, html: string, idle: I18nKey): void {
    this.sub.innerHTML = `<span>${t(sub)}</span>`;
    this.body.innerHTML = html;
    this.idle = idle;
    applyI18n(this.body);
    tx(this.body);
    this.body.querySelectorAll('input').forEach(i => i.addEventListener('pointerdown', e => e.stopPropagation()));
    this.setStatus('');
    requestAnimationFrame(() => txRefresh(this.el));
  }
  private idle: I18nKey = 'online.ready';

  choose(): void {
    this.render('online.sub', txChoiceHtml('online.join') + `<button class="tx-practice" data-tx="cut:10;corners:tl,br;accent:1" data-act="practice" title="${t('online.practiceSub')}"><span class="pk">${ICON.keyPlain}</span><b data-i18n="online.practice"></b></button>`, 'online.ready');
  }

  showJoin(prefill = ''): void {
    this.render('online.enter', `
      <div class="tx-joinbox" data-tx="cut:16;corners:all">
        <div class="tx-code-lbl center" dir="ltr"><span class="ki">${ICON.key}</span><span>ROOM CODE</span><span class="ar-only"> / <span data-i18n="online.code"></span></span></div>
        <div class="tx-field big"><i class="qc tl"></i><i class="qc tr"></i><i class="qc bl"></i><i class="qc br"></i>
          <input class="tx-input online-input" type="text" inputmode="text" dir="ltr" autocomplete="off" spellcheck="false" maxlength="200" placeholder="GD-1234" value="${esc(prefill)}"></div>
        <div class="tx-join-row">
          <button class="tx-btn steel small" data-tx="cut:9;accent:1" data-act="paste-link"><span class="pi">${ICON.clip}</span><span data-i18n="online.pasteLink"></span></button>
          <div class="tx-hint" data-i18n="online.hint"></div>
        </div>
        <div class="tx-join-btns">
          <button class="tx-btn red big" data-tx="cut:16;accent:1" data-act="join"><span class="pi">${ICON.enter}</span><span data-i18n="online.go"></span></button>
          <button class="tx-btn cyan big" data-tx="cut:16;accent:1" data-act="scan"><span class="pi">${ICON.qr}</span><span data-i18n="online.scan"></span></button>
        </div>
        <div class="tx-scan online-scan"><i class="qc tl"></i><i class="qc tr"></i><i class="qc bl"></i><i class="qc br"></i><video class="scan-video hidden" playsinline muted></video></div>
      </div>`, 'online.searching');
    (this.body.querySelector('input') as HTMLInputElement).focus({ preventScroll: true });
  }
  get video(): HTMLVideoElement | null { return this.body.querySelector('video'); }

  /** Host view: big code, the share link, four share buttons and the full QR on a white card. */
  showRoom(code: string, link: string, qr: HTMLCanvasElement): void {
    this.code = code; this.link = link; this.qr = qr;
    this.render('online.created', `
      <div class="tx-split online-room">
        ${txQrHtml().replace('class="tx-qr"', 'class="tx-qr room-qr"')}
        <div class="tx-side room-side">
          <div class="tx-code-lbl center" dir="ltr"><span class="ki">${ICON.key}</span><span>ROOM CODE</span><span class="ar-only"> / <span data-i18n="online.code"></span></span></div>
          <div class="room-codebox" data-tx="cut:12;corners:all"><span class="room-code" dir="ltr">${esc(code)}</span></div>
          <div class="room-link" dir="ltr"><span>${esc(link)}</span>${ICON.link}</div>
          <div class="room-btns">
            <button class="tx-btn steel" data-tx="cut:10;accent:1" data-act="copy-link"><span class="pi">${ICON.link}</span><span data-i18n="online.copyLink"></span></button>
            <button class="tx-btn steel" data-tx="cut:10;accent:1" data-act="copy-code"><span class="pi">${ICON.clip}</span><span data-i18n="online.copyCode"></span></button>
            <button class="tx-btn steel" data-tx="cut:10;accent:1" data-act="share"><span class="pi">${ICON.share}</span><span data-i18n="online.share"></span></button>
            <button class="tx-btn steel" data-tx="cut:10;accent:1" data-act="save-qr"><span class="pi">${ICON.download}</span><span data-i18n="online.saveQr"></span></button>
          </div>
        </div>
      </div>`, 'online.waiting');
    this.body.querySelector('.qr-white')!.appendChild(qr);
  }

  setStatus(s: string, err = false): void {
    this.status.innerHTML = `<i class="dot"></i><span></span>`;
    (this.status.querySelector('span') as HTMLElement).textContent = s || t(this.idle);
    this.status.classList.toggle('error', err);
    this.status.classList.toggle('live', !err && this.idle === 'online.waiting');
  }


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
