// English narration for the intro: the Android app speaks through the phone's text-to-speech
// engine (a small bridge in MainActivity), browsers through the Web Speech API. Deep, slow delivery.
interface NativeBridge { speak?(text: string, pitch: number, rate: number): boolean; ttsReady?(): boolean }
const native = (): NativeBridge | undefined => (window as unknown as { GDNative?: NativeBridge }).GDNative;
interface CapBridge { isNativePlatform?(): boolean; nativePromise?(plugin: string, method: string, opts: object): Promise<{ ok?: boolean }> }
const cap = (): CapBridge | undefined => (window as unknown as { Capacitor?: CapBridge }).Capacitor;
const capVoice = (): boolean => !!cap()?.isNativePlatform?.() && typeof cap()?.nativePromise === 'function';

/** The Android app: the phone's own text-to-speech (no tap needed first). */
export const hasNativeVoice = (): boolean => typeof native()?.speak === 'function' || capVoice();
export const hasWebVoice = (): boolean => typeof window.speechSynthesis !== 'undefined';

/** The browser only lets a page speak after a tap: call this inside the tap to unlock it. */
export function primeVoice(): void {
  try { if (!hasNativeVoice() && hasWebVoice()) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch { /* ignore */ }
}

/** Speaks `text` in English; returns false when no voice is available (the caption still shows). */
export function speak(text: string): boolean {
  const n = native();
  if (n?.speak) { try { const ok = n.speak(text, 0.72, 0.9) !== false; if (ok) spoken.push(`native: ${text}`); return ok; } catch { /* fall through */ } }
  if (capVoice()) { cap()!.nativePromise!('GDVoice', 'speak', { text, pitch: 0.72, rate: 0.9 }).catch(() => {}); spoken.push(`native: ${text}`); return true; }
  if (!hasWebVoice()) return false;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US'; u.pitch = 0.55; u.rate = 0.88; u.volume = 1;
    const voices = speechSynthesis.getVoices().filter(v => v.lang.toLowerCase().startsWith('en'));
    const deep = voices.find(v => /male|daniel|david|guy|alex|fred|arthur|james|george|uk english male/i.test(v.name) && !/female/i.test(v.name));
    u.voice = deep ?? voices.find(v => v.lang === 'en-US') ?? voices[0] ?? null;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    spoken.push(`web: ${text}`);
    return true;
  } catch { return false; }
}
/** Lines handed to a voice (tests). */
export const spoken: string[] = [];
