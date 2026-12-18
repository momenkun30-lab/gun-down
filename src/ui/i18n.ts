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
  // stage 3: menu
  'menu.solo': 'Play solo', 'menu.coop': 'Wi-Fi co-op', 'menu.difficulty': 'Difficulty', 'menu.fps': 'Frame rate',
  'diff.easy': 'Easy', 'diff.medium': 'Medium', 'diff.hard': 'Hard',
  'diff.easy.d': 'Enemies 0.75x health and damage', 'diff.medium.d': 'Standard', 'diff.hard.d': 'Enemies 1.35x, faster waves',
  'menu.mainMenu': 'Main menu', 'menu.restart': 'Restart', 'intro.skip': 'Tap to skip',
  // co-op
  'coop.title': 'Wi-Fi / hotspot co-op', 'coop.host': 'Host game', 'coop.join': 'Join game', 'coop.back': 'Back',
  'coop.sameNet': 'Both phones must be on the same Wi-Fi or one phone\'s hotspot.',
  'coop.hostStep1': '1. Let your partner scan this code', 'coop.hostStep2': '2. Then scan the code on their screen',
  'coop.joinStep1': '1. Scan the host\'s code', 'coop.joinStep2': '2. Show this code to the host',
  'coop.scan': 'Scan code', 'coop.paste': 'Paste code', 'coop.copy': 'Copy code', 'coop.copied': 'Copied',
  'coop.connecting': 'Connecting…', 'coop.connected': 'Connected', 'coop.failed': 'Could not connect. Check both phones are on the same network and try again.',
  'coop.start': 'Start mission', 'coop.waiting': 'Waiting for the host to start…', 'coop.cameraDenied': 'Camera unavailable: use Paste code instead.',
  'coop.partnerDown': 'PARTNER DOWN · hold RELOAD near them to revive', 'coop.youDown': 'YOU ARE DOWN · wait for your partner',
  'coop.reviving': 'REVIVING', 'coop.lost': 'Partner disconnected',
  // waves and HUD
  'wave.label': 'WAVE', 'wave.cleared': 'WAVE CLEARED', 'wave.incoming': 'INCOMING', 'wave.health': '+25 HEALTH · GRENADES RESTOCKED',
  'wave.grenadesUnlocked': 'GRENADES UNLOCKED', 'wave.skylanceDrop': 'SKYLANCE SUPPLY DROP · find the beacon',
  'wave.skylanceGot': 'SKYLANCE ACQUIRED · hold the crosshair on an aircraft to lock',
  'drive.prompt': 'E · get in the vehicle',
  'drive.promptTouch': 'Tap the car button to get in',
  'hud.fury': 'FURY', 'hud.furyReady': 'FURY READY', 'hud.heat': 'HEAT', 'hud.score': 'SCORE', 'hud.lock': 'LOCKED', 'hud.locking': 'LOCKING',
  'boss.name': 'SKYBREAKER', 'boss.phase': 'PHASE', 'boss.beam': 'BEAM! GET UNDER COVER', 'boss.core': 'CORE EXPOSED', 'boss.down': 'SKYBREAKER DOWN',
  'alert.javelin': 'STRIKE JET! CLEAR THE CORRIDOR', 'alert.strafe': 'STRAFING RUN', 'alert.mule': 'DROPSHIP INBOUND',
  // upgrades
  'cards.title': 'FIELD UPGRADE', 'cards.sub': 'Choose one (keys 1-3 or tap)',
  // results
  'res.victory': 'AIRBASE HELD', 'res.defeat': 'MISSION FAILED', 'res.wave': 'Wave reached', 'res.kills': 'Kills',
  'res.air': 'Aircraft downed', 'res.accuracy': 'Accuracy', 'res.crit': 'Crit rate', 'res.heat': 'Best HEAT', 'res.time': 'Time', 'res.score': 'Score',
  // kills and HEAT feed
  'kill.trooper': 'TROOPER', 'kill.rusher': 'RUSHER', 'kill.gunner': 'GUNNER', 'kill.pinwheel': 'PINWHEEL', 'kill.bulwark': 'BULWARK',
  'kill.lobber': 'LOBBER', 'kill.gnat': 'GNAT', 'kill.vulture': 'VULTURE', 'kill.javelin': 'JAVELIN', 'kill.mule': 'MULE', 'kill.skybreaker': 'SKYBREAKER', 'kill.tank': 'TANK', 'kill.atank': 'ENEMY TANK', 'kill.atruck': 'TECHNICAL',
  'heat.crit': 'HEADSHOT', 'heat.explosive': 'BLAST', 'heat.air': 'AIR KILL', 'heat.lock': 'SKYLANCE LOCK', 'heat.multi': 'MULTI KILL', 'heat.wave': 'WAVE BONUS',
  'set.fpsNote': 'Frame rate cap', 'set.difficultyNote': 'Applies from the next mission',
  'btn.fire2': '', 'keys.fury': 'FURY',
  // three-option play menu, online rooms, lobby, chat, vehicles
  'play.solo': 'Solo', 'play.soloSub': 'Campaign: ten waves, two bases',
  'play.bot': 'AI teammate', 'play.botOn': 'AI teammate: ON', 'play.botOff': 'AI teammate: OFF',
  'play.wifi': 'Play with a friend via Wi-Fi', 'play.wifiSub': 'No internet required — one player opens a hotspot, the other connects to play together.',
  'play.online': 'Play online', 'play.onlineSub': 'Anywhere, over the internet · huge 3 km² base · tank and combat vehicle',
  'online.title': 'Play online', 'online.create': 'Create room', 'online.join': 'Join room', 'online.code': 'Room code',
  'online.copyCode': 'Copy code', 'online.copyLink': 'Copy link', 'online.share': 'Share', 'online.saveQr': 'Save QR',
  'online.enter': 'Enter the room code (GD-1234) or paste the link', 'online.go': 'Join', 'online.scan': 'Scan QR',
  'online.connecting': 'Connecting to the server…', 'online.waiting': 'Room open — waiting for your friend',
  'online.guest': 'Your friend is joining…', 'online.linking': 'Linking the two devices…', 'online.open': 'Connected',
  'online.practice': 'Practice ground', 'online.practiceSub': 'The big online map on your own: check the servers, try the tank, the truck and the controls',
  'practice.checking': 'Server check…', 'practice.ok': 'Servers: {ok} of {n} working — ready to play with your friend', 'practice.bad': 'No server answered — check the internet before playing with your friend',
  'practice.vehicles': 'The combat vehicle and the tank are right in front of you — walk up and press E (or the get-in button)', 'practice.badge': 'PRACTICE · big online map',
  'online.checking': 'Checking the room code…', 'online.slow': 'The connection is slow — still trying…', 'online.found': 'Room found — connecting to the host…', 'online.relays': '{n} relay servers',
  'online.err.room-not-found': 'Could not connect: check the internet, and make sure the host is still in the room (same game version on both).',
  'online.err.room-full': 'That room already has two players.',
  'online.err.p2p-failed': 'Room found, but the two networks could not link directly. Try again, or one of you switch to Wi-Fi.',
  'online.err.signal': 'Cannot reach the online server. Check the internet connection.',
  'online.copied': 'Copied', 'online.bad': 'That is not a room code',
  'lobby.title': 'Lobby', 'lobby.p1': 'Player 1 · Host', 'lobby.p2': 'Player 2 · Guest', 'lobby.ready': 'Connected',
  'lobby.empty': 'Waiting…', 'lobby.you': 'You', 'lobby.start': 'Start game', 'lobby.waitHost': 'Waiting for the host to start',
  'lobby.leave': 'Leave', 'lobby.left': 'The other player left the lobby',
  'chat.title': 'Chat', 'chat.placeholder': 'Message…', 'chat.send': 'Send', 'chat.p1': 'Player 1', 'chat.p2': 'Player 2',
  'veh.enter': 'E · get in', 'veh.enterTouch': 'Tap the car button to get in', 'veh.truck': 'COMBAT VEHICLE', 'veh.tank': 'BATTLE TANK',
  'veh.driver': 'DRIVER', 'veh.gunner': 'GUNNER', 'veh.rockets': 'ROCKETS', 'veh.reload': 'RELOADING', 'veh.cannon': 'CANNON',
  'veh.help.driver': 'W/S throttle · A/D steer · mouse aims the turret · LMB gun · RMB rockets / cannon · B camera · X gunner seat · E get out',
  'armory.take': 'E · take the bazooka (218 rockets)', 'armory.takeTouch': 'Tap the car button to take the bazooka (218 rockets)',
  'armory.door': 'ARMORY · shoot the door open', 'armory.got': 'Bazooka + 218 rockets · tanks go down in a few direct hits',
  'alert.bazookaFull': 'BAZOOKA FULL · 218 ROCKETS', 'practice.armory': 'Armory south of the road: shoot its door open, take the bazooka',
  'practice.armor': 'Enemy tanks and technicals roam outside the bases: they fire back once you shoot them or get close',
  'veh.help.gunner': 'Mouse aim · Fire: Dushka · Right click: rockets · X driver seat · E get out',
  'veh.help.tank': 'Mouse aim · Fire: machine gun · Right click: cannon · X driver seat · E get out',
  'intro.voice': 'Welcome to the gameplay. Welcome to the first Sudanese war game, presented by SD Genesis.',
  'intro.tap': 'Tap to start',
  // tactical UI (stage 5)
  'brand.tag': 'TACTICAL WAVE OPERATOR', 'menu.place': 'Airbase KESTREL · Field test',
  'pause.info': 'Wave {w}/10 · Enemies: {e}',
  'coop.sub': 'Local network · create or join a room', 'coop.choiceStatus': 'Hotspot · waiting for nearby devices',
  'coop.code': 'ROOM CODE', 'coop.scanJoin': 'SCAN TO JOIN', 'coop.scanHint': 'Scan the QR or enter the code',
  'coop.local': 'Local network · waiting for the players to connect', 'coop.copyHint': 'Tap the code to copy it',
  'online.sub': 'Internet servers · create or join a room', 'online.ready': 'Server link · ready to connect over the internet',
  'online.created': 'Room created · share the code with your friend', 'online.pasteLink': 'Paste link',
  'online.hint': 'Enter the room code or the room link', 'online.searching': 'Finding the room · connecting to the server',
  'set.tab.basic': 'Basic', 'set.tab.sens': 'Sensitivity', 'set.tab.controls': 'Controls', 'set.tab.display': 'Graphics & display',
  'set.sec.langGfx': 'Language & graphics', 'set.sec.audio': 'Music & sound', 'set.sec.sens': 'Sensitivity',
  'set.sec.touch': 'Controls & touch', 'set.sec.camera': 'Camera & field of view', 'set.sec.gfx': 'Graphics',
  'set.quality': 'Graphics quality', 'set.reloads': '(reloads)',
  'set.musicVolume': 'Music volume', 'set.musicMute': 'Mute music', 'set.sfxVolume': 'Effects volume',
  'set.customize': 'Customize HUD', 'set.customizeSub': 'Move, resize, fade or hide every touch button',
  'hud.edit.title': 'Customize HUD', 'hud.edit.size': 'Size', 'hud.edit.opacity': 'Opacity', 'hud.edit.visible': 'Visible',
  'hud.edit.save': 'Save', 'hud.edit.reset': 'Reset default', 'hud.edit.cancel': 'Cancel',
  'hud.edit.pick': 'Tap a button to select it · drag to move it', 'hud.edit.saved': 'Saved',
  'hud.edit.joystick': 'Joystick', 'hud.edit.hidden': 'Hidden',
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
  'menu.solo': 'لعب فردي', 'menu.coop': 'لعب جماعي عبر الواي فاي', 'menu.difficulty': 'مستوى الصعوبة', 'menu.fps': 'معدل الإطارات',
  'diff.easy': 'سهل', 'diff.medium': 'وسط', 'diff.hard': 'صعب',
  'diff.easy.d': 'صحة وضرر الأعداء ×0.75', 'diff.medium.d': 'قياسي', 'diff.hard.d': 'الأعداء ×1.35 وموجات أسرع',
  'menu.mainMenu': 'القائمة الرئيسية', 'menu.restart': 'إعادة', 'intro.skip': 'المس للتخطي',
  'coop.title': 'لعب جماعي عبر الواي فاي / الهوتسبوت', 'coop.host': 'إنشاء غرفة', 'coop.join': 'انضمام لغرفة', 'coop.back': 'رجوع',
  'coop.sameNet': 'يجب أن يكون الجوالان على نفس الواي فاي أو على هوتسبوت أحدهما.',
  'coop.hostStep1': '١. دع شريكك يمسح هذا الكود', 'coop.hostStep2': '٢. ثم امسح الكود الذي على شاشته',
  'coop.joinStep1': '١. امسح كود المضيف', 'coop.joinStep2': '٢. اعرض هذا الكود على المضيف',
  'coop.scan': 'مسح الكود', 'coop.paste': 'لصق الكود', 'coop.copy': 'نسخ الكود', 'coop.copied': 'تم النسخ',
  'coop.connecting': 'جارٍ الاتصال…', 'coop.connected': 'تم الاتصال', 'coop.failed': 'تعذّر الاتصال. تأكد أن الجوالين على نفس الشبكة وحاول مجدداً.',
  'coop.start': 'ابدأ المهمة', 'coop.waiting': 'بانتظار أن يبدأ المضيف…', 'coop.cameraDenied': 'الكاميرا غير متاحة: استخدم لصق الكود.',
  'coop.partnerDown': 'شريكك سقط · اضغط تلقيم مطوّلاً بجانبه لإنعاشه', 'coop.youDown': 'لقد سقطت · انتظر شريكك',
  'coop.reviving': 'جارٍ الإنعاش', 'coop.lost': 'انقطع اتصال الشريك',
  'wave.label': 'الموجة', 'wave.cleared': 'تم تطهير الموجة', 'wave.incoming': 'قادمون', 'wave.health': '+25 صحة · أُعيدت تعبئة القنابل',
  'wave.grenadesUnlocked': 'تم فتح القنابل اليدوية', 'wave.skylanceDrop': 'إسقاط إمدادات SKYLANCE · ابحث عن المنارة',
  'wave.skylanceGot': 'حصلت على SKYLANCE · ثبّت التصويب على طائرة لقفل الهدف',
  'drive.prompt': 'E · اركب السيارة',
  'drive.promptTouch': 'اضغط زر السيارة للركوب',
  'hud.fury': 'غضب', 'hud.furyReady': 'الغضب جاهز', 'hud.heat': 'الحرارة', 'hud.score': 'النقاط', 'hud.lock': 'تم القفل', 'hud.locking': 'جارٍ القفل',
  'boss.name': 'سكاي بريكر', 'boss.phase': 'المرحلة', 'boss.beam': 'شعاع! احتمِ فوراً', 'boss.core': 'النواة مكشوفة', 'boss.down': 'سقط سكاي بريكر',
  'alert.javelin': 'نفاثة هجومية! ابتعد عن الممر', 'alert.strafe': 'رشق جوي', 'alert.mule': 'طائرة إنزال قادمة',
  'cards.title': 'ترقية ميدانية', 'cards.sub': 'اختر واحدة (المفاتيح 1-3 أو المس)',
  'res.victory': 'صمدت القاعدة', 'res.defeat': 'فشلت المهمة', 'res.wave': 'الموجة', 'res.kills': 'القتلى',
  'res.air': 'طائرات أُسقطت', 'res.accuracy': 'الدقة', 'res.crit': 'نسبة الحرجة', 'res.heat': 'أعلى حرارة', 'res.time': 'الوقت', 'res.score': 'النقاط',
  'kill.trooper': 'جندي', 'kill.rusher': 'مقتحم', 'kill.gunner': 'رشاش ثقيل', 'kill.pinwheel': 'لغم دوّار', 'kill.bulwark': 'دبابة حوامة',
  'kill.lobber': 'هاون', 'kill.gnat': 'درون', 'kill.vulture': 'حوامة مسلحة', 'kill.javelin': 'نفاثة', 'kill.mule': 'طائرة إنزال', 'kill.skybreaker': 'سكاي بريكر', 'kill.tank': 'دبابة', 'kill.atank': 'دبابة عدو', 'kill.atruck': 'عربية قتالية',
  'heat.crit': 'رأسية', 'heat.explosive': 'انفجار', 'heat.air': 'إسقاط جوي', 'heat.lock': 'قفل SKYLANCE', 'heat.multi': 'قتل متعدد', 'heat.wave': 'مكافأة الموجة',
  'set.fpsNote': 'حد معدل الإطارات', 'set.difficultyNote': 'يُطبَّق من المهمة التالية',
  'btn.fire2': '', 'keys.fury': 'غضب',
  'play.solo': 'لعب فردي', 'play.soloSub': 'الحملة: عشر موجات وقاعدتين',
  'play.bot': 'زميل ذكاء اصطناعي', 'play.botOn': 'زميل ذكاء اصطناعي: مفعل', 'play.botOff': 'زميل ذكاء اصطناعي: متوقف',
  'play.wifi': 'اللعب مع صديق عبر الواي فاي', 'play.wifiSub': 'لا يحتاج إلى إنترنت — افتح نقطة اتصال (Hotspot) ودع صديقك يتصل بها لتلعبا سوياً',
  'play.online': 'اللعب عبر الإنترنت', 'play.onlineSub': 'من أي مكان عبر الإنترنت · قاعدة ضخمة ٣ كم² · دبابة وعربية قتالية',
  'online.title': 'اللعب عبر الإنترنت', 'online.create': 'إنشاء غرفة', 'online.join': 'الانضمام لغرفة', 'online.code': 'رمز الغرفة',
  'online.copyCode': 'نسخ الرمز', 'online.copyLink': 'نسخ الرابط', 'online.share': 'مشاركة', 'online.saveQr': 'حفظ الـ QR',
  'online.enter': 'اكتب رمز الغرفة (GD-1234) أو الصق الرابط', 'online.go': 'انضمام', 'online.scan': 'مسح الـ QR',
  'online.connecting': 'جارٍ الاتصال بالخادم…', 'online.waiting': 'الغرفة مفتوحة — في انتظار صديقك',
  'online.guest': 'صديقك ينضم الآن…', 'online.linking': 'جارٍ ربط الجهازين…', 'online.open': 'تم الاتصال',
  'online.practice': 'ساحة التجربة', 'online.practiceSub': 'الخريطة الكبيرة براك: افحص السيرفر وجرّب الدبابة والعربية والتحكم',
  'practice.checking': 'فحص السيرفر…', 'practice.ok': 'السيرفر: {ok} من {n} خوادم شغالة — جاهز للعب مع صديقك', 'practice.bad': 'ولا خادم رد — تحقق من الإنترنت قبل اللعب مع صديقك',
  'practice.vehicles': 'العربية القتالية والدبابة قدامك طوالي — امشي لحدها واضغط زر الركوب', 'practice.badge': 'ساحة التجربة • الخريطة الكبيرة',
  'online.checking': 'جاري التحقق من رمز الغرفة…', 'online.slow': 'الاتصال بطيء — ما زلنا نحاول…', 'online.found': 'تم العثور على الغرفة — جاري الاتصال بالمضيف…', 'online.relays': '{n} خوادم اتصال',
  'online.err.room-not-found': 'تعذر الاتصال: تحقق من الإنترنت أو تأكد أن المضيف ما زال داخل الغرفة (ونفس إصدار اللعبة عند الاثنين).',
  'online.err.room-full': 'هذه الغرفة فيها لاعبان بالفعل.',
  'online.err.p2p-failed': 'تم العثور على الغرفة لكن تعذّر ربط الشبكتين مباشرة. حاولوا مرة أخرى، أو ليتصل أحدكما بشبكة واي فاي.',
  'online.err.signal': 'تعذّر الوصول لخوادم الاتصال. تحقق من اتصال الإنترنت.',
  'online.copied': 'تم النسخ', 'online.bad': 'هذا ليس رمز غرفة',
  'lobby.title': 'صالة الانتظار', 'lobby.p1': 'اللاعب ١ · المضيف', 'lobby.p2': 'اللاعب ٢ · الضيف', 'lobby.ready': 'متصل',
  'lobby.empty': 'في الانتظار…', 'lobby.you': 'أنت', 'lobby.start': 'بدء', 'lobby.waitHost': 'في انتظار المضيف لبدء اللعبة',
  'lobby.leave': 'مغادرة', 'lobby.left': 'غادر اللاعب الآخر الصالة',
  'chat.title': 'الدردشة', 'chat.placeholder': 'اكتب رسالة…', 'chat.send': 'إرسال', 'chat.p1': 'اللاعب ١', 'chat.p2': 'اللاعب ٢',
  'veh.enter': 'E · اركب', 'veh.enterTouch': 'اضغط زر العربية لتركب', 'veh.truck': 'العربية القتالية', 'veh.tank': 'الدبابة',
  'veh.driver': 'السائق', 'veh.gunner': 'الرامي', 'veh.rockets': 'صواريخ', 'veh.reload': 'إعادة تعبئة', 'veh.cannon': 'المدفع',
  'veh.help.driver': 'W/S تسارع · A/D توجيه · الماوس يوجّه البرج · الزر الشمال رشاش · اليمين صواريخ / مدفع · B كاميرا · X مقعد الرامي · E نزول',
  'armory.take': 'E · خد البازوكا (218 صاروخ)', 'armory.takeTouch': 'اضغط زر العربية عشان تاخد البازوكا (218 صاروخ)',
  'armory.door': 'مخزن الأسلحة · اضرب الباب بالرصاص لحدي ما ينكسر', 'armory.got': 'بازوكا + 218 صاروخ · الدبابة بتقع بكم إصابة مباشرة',
  'alert.bazookaFull': 'البازوكا مليانة · 218 صاروخ', 'practice.armory': 'مخزن الأسلحة جنوب الطريق: اكسر بابه بالرصاص وخد البازوكا',
  'practice.armor': 'دبابات وعربات العدو بتلف برّه القواعد: بتضرب عليك لمن تضربها أو تقرّب منها',
  'veh.help.gunner': 'الماوس للتصويب · إطلاق: الدوشكا · الزر الأيمن: صواريخ · X مقعد السائق · E نزول',
  'veh.help.tank': 'الماوس للتصويب · إطلاق: الرشاش · الزر الأيمن: المدفع · X مقعد السائق · E نزول',
  'intro.voice': 'Welcome to the gameplay. Welcome to the first Sudanese war game, presented by SD Genesis.',
  'intro.tap': 'اضغط للبدء',
  'brand.tag': 'TACTICAL WAVE OPERATOR', 'menu.place': 'قاعدة KESTREL الجوية • اختبار ميداني',
  'pause.info': 'الموجة {w}/10 • الأعداء: {e}',
  'coop.sub': 'الشبكة المحلية • إنشاء أو انضمام إلى غرفة', 'coop.choiceStatus': 'بث نقطة الاتصال • انتظار الأجهزة المجاورة',
  'coop.code': 'كود الغرفة', 'coop.scanJoin': 'امسح للانضمام الفوري', 'coop.scanHint': 'امسح الـ QR أو أدخل الكود',
  'coop.local': 'الشبكة المحلية • في انتظار اتصال اللاعبين', 'coop.copyHint': 'المس الكود لنسخه',
  'online.sub': 'سيرفرات عبر الإنترنت • إنشاء أو انضمام إلى غرفة', 'online.ready': 'الاتصال بالخادم • جاهز للاتصال عبر الإنترنت',
  'online.created': 'تم إنشاء الغرفة • شارك الكود مع صديقك', 'online.pasteLink': 'لصق الرابط',
  'online.hint': 'أدخل رمز الغرفة أو رابط الغرفة', 'online.searching': 'البحث عن الغرفة • الاتصال بالخادم',
  'set.tab.basic': 'أساسي', 'set.tab.sens': 'الحساسية', 'set.tab.controls': 'وسائل التحكم', 'set.tab.display': 'الرسومات والعرض',
  'set.sec.langGfx': 'اللغة والرسومات', 'set.sec.audio': 'الموسيقى والصوت', 'set.sec.sens': 'الحساسية',
  'set.sec.touch': 'وسائل التحكم واللمس', 'set.sec.camera': 'الكاميرا ومجال الرؤية', 'set.sec.gfx': 'الرسومات',
  'set.quality': 'جودة الرسومات', 'set.reloads': '(تُعيد التحميل)',
  'set.musicVolume': 'صوت الموسيقى', 'set.musicMute': 'كتم الموسيقى', 'set.sfxVolume': 'صوت المؤثرات',
  'set.customize': 'تخصيص الأزرار', 'set.customizeSub': 'حرّك وكبّر وغيّر شفافية أو أخفِ أي زر لمس',
  'hud.edit.title': 'تخصيص الأزرار', 'hud.edit.size': 'الحجم', 'hud.edit.opacity': 'الشفافية', 'hud.edit.visible': 'إظهار',
  'hud.edit.save': 'حفظ', 'hud.edit.reset': 'استعادة الافتراضي', 'hud.edit.cancel': 'إلغاء',
  'hud.edit.pick': 'المس زراً لتحديده · اسحبه لتحريكه', 'hud.edit.saved': 'تم الحفظ',
  'hud.edit.joystick': 'عصا الحركة', 'hud.edit.hidden': 'مخفي',
};

const TABLE: Record<Lang, Record<Key, string>> = { en: EN, ar: AR };
let lang: Lang = 'en';
const listeners: ((l: Lang) => void)[] = [];

export type I18nKey = Key;
export function t(key: Key): string { return TABLE[lang][key] ?? EN[key]; }
/** For keys built at runtime (kill names, difficulty ids). */
export function tk(key: string): string { return (TABLE[lang] as Record<string, string>)[key] ?? (EN as Record<string, string>)[key] ?? key; }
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
  root.querySelectorAll<HTMLElement>('.card, .hud-alert, .tx-body, .pause-card, .set-pages, .set-tabs, .set-title, .he-panel').forEach(el => { el.dir = lang === 'ar' ? 'rtl' : 'ltr'; });
}
