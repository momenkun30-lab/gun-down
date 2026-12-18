// HEAT rank and FURY.
// HEAT rises with kills, crits, multi-kills and aircraft, and cools after a few quiet seconds.
// Six tiers multiply score: COLD x1, WARM x1.5, HOT x2, BLAZING x3, INFERNO x4, GUN DOWN x5.
// Every HEAT gain also charges FURY; when full, FURY gives 8 s of +50% fire rate, a bottomless
// magazine and enemies at 40% speed.

export interface HeatTier { name: string; ar: string; at: number; mul: number; color: string }

export const TIERS: HeatTier[] = [
  { name: 'COLD', ar: 'بارد', at: 0, mul: 1, color: '#9aa4ad' },
  { name: 'WARM', ar: 'دافئ', at: 120, mul: 1.5, color: '#ffd166' },
  { name: 'HOT', ar: 'ساخن', at: 300, mul: 2, color: '#ff9f1c' },
  { name: 'BLAZING', ar: 'مشتعل', at: 550, mul: 3, color: '#ff6b1a' },
  { name: 'INFERNO', ar: 'جحيم', at: 850, mul: 4, color: '#ff3b2f' },
  { name: 'GUN DOWN', ar: 'GUN DOWN', at: 1200, mul: 5, color: '#ff2a3c' },
];

export type HeatEvent = 'kill' | 'crit' | 'multi' | 'air' | 'lock' | 'boss' | 'wave' | 'explosive';

const BASE: Record<string, number> = {
  trooper: 40, rusher: 45, gunner: 90, pinwheel: 30, bulwark: 160, lobber: 120,
  gnat: 35, vulture: 260, javelin: 240, mule: 220, skybreaker: 600,
  tank: 400, atank: 450, atruck: 200,
};

export interface FeedLine { text: string; pts: number; t: number }

export class Heat {
  heat = 0;
  score = 0;
  bestTier = 0;
  fury = 0;           // 0..100
  furyActive = 0;     // seconds left
  furyDuration = 8;
  furyGain = 1;       // FURY ENGINE raises it
  readonly feed: FeedLine[] = [];
  private quiet = 0;
  private lastKillT = -9;
  private chain = 0;
  /** Tier went up (stinger) / FURY became ready / FURY started or ended. */
  onTier: (tier: number, up: boolean) => void = () => {};
  onFuryReady: () => void = () => {};
  onFury: (on: boolean) => void = () => {};

  get tier(): number { let t = 0; for (let i = 0; i < TIERS.length; i++) if (this.heat >= TIERS[i].at) t = i; return t; }
  get mul(): number { return TIERS[this.tier].mul; }
  /** 0..1 progress to the next tier. */
  get tierFrac(): number {
    const t = this.tier;
    if (t >= TIERS.length - 1) return 1;
    return (this.heat - TIERS[t].at) / (TIERS[t + 1].at - TIERS[t].at);
  }

  reset(): void {
    this.heat = 0; this.score = 0; this.bestTier = 0; this.fury = 0; this.furyActive = 0; this.furyDuration = 8; this.furyGain = 1;
    this.feed.length = 0; this.quiet = 0; this.lastKillT = -9; this.chain = 0;
  }

  /** A kill: base points by type, bonuses for crits, chains (multi-kill within 1.5 s), air. */
  kill(type: string, now: number, opts: { crit?: boolean; air?: boolean; locked?: boolean; explosive?: boolean }, label: (k: string) => string): void {
    let pts = BASE[type] ?? 40;
    this.add(pts, `${label('kill.' + type)}`);
    if (opts.crit) this.add(25, label('heat.crit'));
    if (opts.explosive) this.add(15, label('heat.explosive'));
    if (opts.air) this.add(40, label('heat.air'));
    if (opts.locked) this.add(type === 'javelin' ? 600 : 120, label('heat.lock'));
    if (now - this.lastKillT < 1.5) { this.chain++; pts = 30 * this.chain; this.add(pts, `${label('heat.multi')} x${this.chain + 1}`); } else this.chain = 0;
    this.lastKillT = now;
  }

  add(pts: number, text: string): void {
    const before = this.tier;
    this.heat = Math.min(TIERS[TIERS.length - 1].at + 400, this.heat + pts * 0.6);
    this.score += Math.round(pts * this.mul);
    this.quiet = 0;
    if (this.furyActive <= 0) {
      const was = this.fury;
      this.fury = Math.min(100, this.fury + pts * 0.07 * this.furyGain);
      if (was < 100 && this.fury >= 100) this.onFuryReady();
    }
    this.feed.unshift({ text, pts: Math.round(pts * this.mul), t: 0 });
    if (this.feed.length > 5) this.feed.length = 5;
    const after = this.tier;
    if (after > this.bestTier) this.bestTier = after;
    if (after !== before) this.onTier(after, after > before);
  }

  activateFury(): boolean {
    if (this.fury < 100 || this.furyActive > 0) return false;
    this.fury = 0;
    this.furyActive = this.furyDuration;
    this.onFury(true);
    return true;
  }

  update(dt: number): void {
    for (const f of this.feed) f.t += dt;
    while (this.feed.length && this.feed[this.feed.length - 1].t > 2.6) this.feed.pop();
    this.quiet += dt;
    // cools after 4 quiet seconds, faster the hotter it is
    if (this.quiet > 4 && this.heat > 0) {
      const before = this.tier;
      this.heat = Math.max(0, this.heat - dt * (30 + this.heat * 0.08));
      if (this.tier !== before) this.onTier(this.tier, false);
    }
    if (this.furyActive > 0) {
      this.furyActive -= dt;
      if (this.furyActive <= 0) { this.furyActive = 0; this.onFury(false); }
    }
  }
}
