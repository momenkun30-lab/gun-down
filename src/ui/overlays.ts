// Boot / start / pause / rotate overlays. Plain DOM over the canvas.

export class Overlays {
  readonly boot: HTMLElement;
  readonly start: HTMLElement;
  readonly pause: HTMLElement;
  readonly rotate: HTMLElement;
  private bar: HTMLElement;
  private status: HTMLElement;
  onStart: () => void = () => {};
  onResume: () => void = () => {};
  onSettings: () => void = () => {};

  constructor(root: HTMLElement) {
    this.boot = el(root, 'boot', `
      <div class="card">
        <div class="brand"><h1>GUN <b>DOWN</b></h1></div>
        <div class="tag">SD Genesis</div>
        <div class="progress"><i></i></div>
        <div class="status">Loading</div>
      </div>`);
    this.bar = this.boot.querySelector('.progress > i')!;
    this.status = this.boot.querySelector('.status')!;

    this.start = el(root, 'start', `
      <div class="card">
        <div class="brand"><h1>GUN <b>DOWN</b></h1></div>
        <div class="sub">Airbase KESTREL &middot; Field test</div>
        <div class="row">
          <button class="btn primary" data-act="start"><span class="only-desktop">Click to deploy</span><span class="only-touch">Tap to deploy</span></button>
          <button class="btn ghost" data-act="settings">Settings</button>
        </div>
        <div class="keys only-desktop">
          <kbd>WASD</kbd><span>Move</span>
          <kbd>Mouse</kbd><span>Look</span>
          <kbd>Shift</kbd><span>Sprint</span>
          <kbd>Space</kbd><span>Jump</span>
          <kbd>C / Ctrl</kbd><span>Crouch &middot; while sprinting: slide</span>
          <kbd>Esc</kbd><span>Pause</span>
        </div>
        <div class="keys only-touch">
          <kbd>Left thumb</kbd><span>Move &middot; push to the edge to sprint</span>
          <kbd>Right thumb</kbd><span>Drag anywhere to look</span>
          <kbd>JUMP</kbd><span>Jump</span>
          <kbd>SLIDE</kbd><span>Crouch &middot; while sprinting: slide</span>
        </div>
      </div>`);

    this.pause = el(root, 'pause', `
      <div class="card">
        <div class="brand"><h1>PAUSED</h1></div>
        <div class="sub">Airbase KESTREL</div>
        <div class="row">
          <button class="btn primary" data-act="resume">Resume</button>
          <button class="btn ghost" data-act="settings">Settings</button>
        </div>
      </div>`);

    this.rotate = el(root, 'rotate', `
      <div class="card">
        <div class="phone" aria-hidden="true"></div>
        <div class="brand" style="justify-content:center"><h1 style="font-size:32px">ROTATE YOUR PHONE</h1></div>
        <div class="tag">GUN DOWN plays in landscape</div>
      </div>`);

    for (const o of [this.start, this.pause]) {
      o.addEventListener('click', e => {
        const act = (e.target as HTMLElement).closest('[data-act]')?.getAttribute('data-act');
        if (act === 'start') this.onStart();
        else if (act === 'resume') this.onResume();
        else if (act === 'settings') this.onSettings();
        else if (o === this.start && !(e.target as HTMLElement).closest('.card')) this.onStart();
      });
    }
    this.hide(this.start); this.hide(this.pause); this.hide(this.rotate);
  }

  progress(frac: number, text: string): void {
    this.bar.style.width = `${Math.round(frac * 100)}%`;
    this.status.textContent = text;
  }

  fail(text: string): void {
    this.status.textContent = text;
    this.status.classList.add('error');
  }

  show(o: HTMLElement): void { o.classList.remove('hidden'); }
  hide(o: HTMLElement): void { o.classList.add('hidden'); }
  visible(o: HTMLElement): boolean { return !o.classList.contains('hidden'); }
}

function el(root: HTMLElement, id: string, html: string): HTMLElement {
  const d = document.createElement('div');
  d.id = id;
  d.className = 'overlay';
  d.innerHTML = html;
  root.appendChild(d);
  return d;
}
