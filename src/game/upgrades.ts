// Field upgrades: between waves the game pauses and offers 3 cards from a pool of 14.
// Each card is taken once per run.
import type { Arsenal } from '../combat/arsenal';
import type { PlayerHealth, PlayerMods } from '../combat/context';
import type { Player } from '../player/player';
import type { Heat } from './heat';
import type { Pickups } from '../combat/pickups';

export type UpgradeId = 'rapid_mag' | 'hollow_points' | 'overpressure' | 'thermite' | 'ceramic_plates' | 'field_medic' | 'magnet'
  | 'bandolier' | 'frag_belt' | 'sky_hunter' | 'afterburner' | 'fury_engine' | 'deadeye' | 'second_wind';

export interface UpgradeDef { id: UpgradeId; name: string; en: string; ar: string; icon: string }

export const UPGRADES: UpgradeDef[] = [
  { id: 'rapid_mag', name: 'RAPID MAG', en: 'Reloads 30% faster, +15% fire rate', ar: 'تلقيم أسرع 30٪ ومعدل إطلاق +15٪', icon: 'mag' },
  { id: 'hollow_points', name: 'HOLLOW POINTS', en: '+25% bullet damage', ar: 'ضرر الرصاص +25٪', icon: 'bullet' },
  { id: 'overpressure', name: 'OVERPRESSURE', en: 'Explosions +35% radius and damage', ar: 'الانفجارات أوسع وأقوى بـ35٪', icon: 'blast' },
  { id: 'thermite', name: 'THERMITE', en: 'Bullets set enemies burning', ar: 'الرصاص يُشعل الأعداء', icon: 'fire' },
  { id: 'ceramic_plates', name: 'CERAMIC PLATES', en: 'Armour soaks 90% of damage, regenerates sooner', ar: 'الدرع يمتص 90٪ ويتجدد أسرع', icon: 'shield' },
  { id: 'field_medic', name: 'FIELD MEDIC', en: '+25 max health, full heal, stronger med packs', ar: 'صحة قصوى +25، شفاء كامل، حقائب طبية أقوى', icon: 'medic' },
  { id: 'magnet', name: 'MAGNET', en: 'Pickups fly to you from 12 m', ar: 'الغنائم تنجذب إليك من 12 م', icon: 'magnet' },
  { id: 'bandolier', name: 'BANDOLIER', en: '+50% reserve ammo, refilled now', ar: 'ذخيرة احتياطية +50٪ ومُعبأة الآن', icon: 'ammo' },
  { id: 'frag_belt', name: 'FRAG BELT', en: '+2 grenade capacity, +1 restock per wave', ar: 'سعة القنابل +2، وقنبلة إضافية كل موجة', icon: 'grenade' },
  { id: 'sky_hunter', name: 'SKY HUNTER', en: '+50% damage to aircraft, Skylance locks twice as fast', ar: 'ضرر +50٪ للطائرات، وقفل Skylance أسرع مرتين', icon: 'jet' },
  { id: 'afterburner', name: 'AFTERBURNER', en: '+15% speed, slides recharge 40% faster', ar: 'سرعة +15٪ وانزلاق أسرع شحناً 40٪', icon: 'boot' },
  { id: 'fury_engine', name: 'FURY ENGINE', en: 'FURY charges 50% faster and lasts 12 s', ar: 'الغضب يُشحن أسرع 50٪ ويدوم 12 ث', icon: 'skull' },
  { id: 'deadeye', name: 'DEADEYE', en: 'Critical hits x2.5, tighter aim', ar: 'الإصابات الحرجة ×2.5 وتصويب أدق', icon: 'eye' },
  { id: 'second_wind', name: 'SECOND WIND', en: 'Once per run, survive a killing blow at 50 health', ar: 'مرة واحدة: تنجو من ضربة قاتلة بـ50 صحة', icon: 'heart' },
];

export function defaultMods(): PlayerMods {
  return { damage: 1, critMul: 1, fireRate: 1, reloadSpeed: 1, explosionRadius: 1, explosionDamage: 1, thermite: false, airDamage: 1, infiniteMag: false, magnetRange: 4 };
}

export interface UpgradeTargets { mods: PlayerMods; arsenal: Arsenal; health: PlayerHealth; player: Player; heat: Heat; pickups: Pickups }

export class Upgrades {
  readonly taken = new Set<UpgradeId>();
  /** Extra grenades restocked each wave (FRAG BELT). */
  grenadeRestock = 0;

  reset(): void { this.taken.clear(); this.grenadeRestock = 0; }

  /** Three different cards not yet taken (fewer if the pool runs out). */
  draw(n = 3): UpgradeDef[] {
    const pool = UPGRADES.filter(u => !this.taken.has(u.id));
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    return pool.slice(0, n);
  }

  apply(id: UpgradeId, t: UpgradeTargets): void {
    if (this.taken.has(id)) return;
    this.taken.add(id);
    const m = t.mods;
    switch (id) {
      case 'rapid_mag': m.reloadSpeed *= 1.3; m.fireRate *= 1.15; break;
      case 'hollow_points': m.damage *= 1.25; break;
      case 'overpressure': m.explosionRadius *= 1.35; m.explosionDamage *= 1.35; break;
      case 'thermite': m.thermite = true; break;
      case 'ceramic_plates': t.health.armourAbsorb = 0.9; t.health.regenDelay = 2.5; break;
      case 'field_medic': t.health.maxHealth += 25; t.health.heal(999, 0); t.pickups.healMul = 1.5; break;
      case 'magnet': m.magnetRange = 12; t.pickups.magnetRange = 12; break;
      case 'bandolier': t.arsenal.applyBandolier(); break;
      case 'frag_belt': t.arsenal.grenadeMax += 2; this.grenadeRestock = 1; t.arsenal.restockGrenades(2); break;
      case 'sky_hunter': m.airDamage *= 1.5; t.arsenal.lockTime = 0.4; break;
      case 'afterburner': t.player.speedMul = 1.15; t.player.slideCooldownMul = 0.6; break;
      case 'fury_engine': t.heat.furyGain = 1.5; t.heat.furyDuration = 12; break;
      case 'deadeye': m.critMul *= 1.25; t.arsenal.spreadMul = 0.6; break;
      case 'second_wind': t.health.secondWind = true; break;
    }
  }
}
