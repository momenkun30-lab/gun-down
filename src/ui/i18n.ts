// Localisation: English and Arabic (right-to-left). Every visible string goes through t();
// static markup carries data-i18n="key" and is refreshed by applyI18n() on a language change.

export type Lang = 'en' | 'ar';

const EN = {
  // menus
  'brand.sub': 'Airbase KESTREL · Field test',
  'start.deploy.desktop': 'Click to deploy',
  'start.deploy.touch': 'Tap to deploy',
  'start.play': 'Start game',
  'menu.settings': 'Settings',
  'menu.resume': 'Resume',
  'menu.language': 'Language',
  'menu.langToggle': 'العربية',
  'pause.title': 'PAUSED',
  'rotate.title': 'ROTATE YOUR PHONE',
  'rotate.sub': 'GUN DOWN plays in landscape',
  'boot.loading': 'Loading',
  'boot.engine': 'Starting the engine',
  'boot.physics': 'Loading physics',
  'boot.world': 'Building Airbase KESTREL',
  'boot.weapons': 'Loading weapons and hostiles',
  'boot.ready': 'Ready',
  // controls help
  'keys.move': 'Move', 'keys.look': 'Look', 'keys.sprint': 'Sprint', 'keys.jump': 'Jump',
  'keys.crouch': 'Crouch · while sprinting: slide', 'keys.pause': 'Pause',
  'keys.fire': 'Fire', 'keys.ads': 'Aim', 'keys.reload': 'Reload', 'keys.grenade': 'Grenade', 'keys.swap': 'Swap weapon',
  'keys.leftThumb': 'Left thumb', 'keys.rightThumb': 'Right thumb',
  'keys.moveTouch': 'Move · push to the edge to sprint', 'keys.lookTouch': 'Drag anywhere to look',
  // death
  'death.title': 'YOU FELL IN BATTLE',
  'death.restart': 'New game / Retry',
  'death.kills': 'Kills',
  // HUD
  'hud.health': 'HEALTH', 'hud.armour': 'ARMOUR', 'hud.ammo': 'AMMO', 'hud.reloading': 'RELOADING',
  'hud.grenades': 'GRENADES', 'hud.kills': 'KILLS', 'hud.hostiles': 'HOSTILES',
  'alert.crit': 'CRITICAL HIT!', 'alert.kill': 'ENEMY DOWN', 'alert.grenade': 'GRENADE! MOVE!',
  'alert.armour': 'ARMOUR BROKEN',
  // touch buttons
  'btn.fire': 'FIRE', 'btn.ads': 'ADS', 'btn.jump': 'JUMP', 'btn.slide': 'SLIDE', 'btn.reload': 'RELOAD',
  'btn.swap': 'SWAP', 'btn.grenade': 'GRENADE', 'btn.fury': 'FURY',
  // settings
  'set.title': 'Settings', 'set.controls': 'Controls', 'set.graphics': 'Graphics quality (reloads)', 'set.done': 'Done',
  'set.mouseSensitivity': 'Mouse look sensitivity', 'set.touchSensitivity': 'Touch look sensitivity',
  'set.padSensitivity': 'Gamepad look sensitivity', 'set.buttonScale': 'Touch button size',
  'set.buttonOpacity': 'Touch button opacity', 'set.fov': 'Field of view (vertical)',
  'set.reduceCameraMotion': 'Reduce camera motion', 'set.invertY': 'Invert look Y',
  'set.aimAssist': 'Aim assist (touch / gamepad)', 'set.autoFire': 'Auto fire on target (touch / gamepad)',
  'set.crouchToggle': 'Crouch is a toggle',
};

type Key = keyof typeof EN;

const AR: Record<Key, string> = {
  'brand.sub': 'قاعدة KESTREL الجوية · اختبار ميداني',
  'start.deploy.desktop': 'اضغط لبدء اللعب',
  'start.deploy.touch': 'ابدأ اللعب',
  'start.play': 'ابدأ اللعب',
  'menu.settings': 'الإعدادات',
  'menu.resume': 'استمرار',
  'menu.language': 'اللغة',
  'menu.langToggle': 'English',
  'pause.title': 'إيقاف مؤقت',
  'rotate.title': 'أدِر هاتفك',
  'rotate.sub': 'تُلعب GUN DOWN بالوضع الأفقي',
  'boot.loading': 'جارٍ التحميل',
  'boot.engine': 'تشغيل المحرك',
  'boot.physics': 'تحميل الفيزياء',
  'boot.world': 'بناء قاعدة KESTREL',
  'boot.weapons': 'تحميل الأسلحة والأعداء',
  'boot.ready': 'جاهز',
  'keys.move': 'الحركة', 'keys.look': 'النظر', 'keys.sprint': 'الركض', 'keys.jump': 'القفز',
  'keys.crouch': 'الانحناء · أثناء الركض: انزلاق', 'keys.pause': 'إيقاف مؤقت',
  'keys.fire': 'إطلاق', 'keys.ads': 'تصويب', 'keys.reload': 'إعادة التلقيم', 'keys.grenade': 'قنبلة يدوية', 'keys.swap': 'تبديل السلاح',
  'keys.leftThumb': 'الإبهام الأيسر', 'keys.rightThumb': 'الإبهام الأيمن',
  'keys.moveTouch': 'الحركة · ادفع للحافة للركض', 'keys.lookTouch': 'اسحب في أي مكان للنظر',
  'death.title': 'لقد سقطت في المعركة',
  'death.restart': 'جيم جديد / إعادة المحاولة',
  'death.kills': 'القتلى',
  'hud.health': 'الصحة', 'hud.armour': 'الدرع', 'hud.ammo': 'الذخيرة', 'hud.reloading': 'إعادة التلقيم',
  'hud.grenades': 'قنبلة يدوية', 'hud.kills': 'القتلى', 'hud.hostiles': 'الأعداء',
  'alert.crit': 'إصابة حرجة!', 'alert.kill': 'قضيت على العدو', 'alert.grenade': 'احذر، قنبلة!',
  'alert.armour': 'تحطم الدرع',
  'btn.fire': 'إطلاق', 'btn.ads': 'تصويب', 'btn.jump': 'قفز', 'btn.slide': 'انزلاق', 'btn.reload': 'تلقيم',
  'btn.swap': 'تبديل', 'btn.grenade': 'قنبلة', 'btn.fury': 'غضب',
  'set.title': 'الإعدادات', 'set.controls': 'التحكم', 'set.graphics': 'جودة الرسومات (تُعيد التحميل)', 'set.done': 'تم',
  'set.mouseSensitivity': 'حساسية النظر بالماوس', 'set.touchSensitivity': 'حساسية النظر باللمس',
  'set.padSensitivity': 'حساسية يد التحكم', 'set.buttonScale': 'حجم أزرار اللمس',
  'set.buttonOpacity': 'شفافية أزرار اللمس', 'set.fov': 'مجال الرؤية (عمودي)',
  'set.reduceCameraMotion': 'تقليل حركة الكاميرا', 'set.invertY': 'عكس النظر العمودي',
  'set.aimAssist': 'مساعدة التصويب (لمس / يد تحكم)', 'set.autoFire': 'إطلاق تلقائي على الهدف (لمس / يد تحكم)',
  'set.crouchToggle': 'الانحناء بضغطة واحدة',
};

const TABLE: Record<Lang, Record<Key, string>> = { en: EN, ar: AR };
let lang: Lang = 'en';
const listeners: ((l: Lang) => void)[] = [];

export type I18nKey = Key;
export function t(key: Key): string { return TABLE[lang][key] ?? EN[key]; }
export function getLang(): Lang { return lang; }

/** Default: the saved choice, else Arabic when the device language is Arabic. */
export function detectLang(saved: string | null | undefined): Lang {
  if (saved === 'ar' || saved === 'en') return saved;
  return (navigator.language || '').toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

export function setLang(l: Lang): void {
  lang = l;
  document.documentElement.lang = l;
  document.body.classList.toggle('rtl', l === 'ar');
  applyI18n(document.body);
  for (const f of listeners) f(l);
}

export function onLangChange(f: (l: Lang) => void): void { listeners.push(f); }

/** Refreshes every [data-i18n] element under root; menus and cards switch direction. */
export function applyI18n(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n as Key); });
  root.querySelectorAll<HTMLElement>('.card, .hud-alert').forEach(el => { el.dir = lang === 'ar' ? 'rtl' : 'ltr'; });
}
