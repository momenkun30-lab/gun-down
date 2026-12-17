package com.sdgenesis.gundown;

import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

/**
 * GUN DOWN: full-screen immersive landscape, screen kept on, hardware-accelerated WebView.
 * Sound and the intro narration start without a tap, and a small bridge (window.GDNative) speaks
 * English lines through the phone's text-to-speech engine (WebViews have no Web Speech API).
 */
public class MainActivity extends BridgeActivity {
    private static MainActivity current;
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;

    /** The same voice as a Capacitor plugin (always reachable from the page as Capacitor.nativePromise('GDVoice', 'speak')). */
    @CapacitorPlugin(name = "GDVoice")
    public static class GDVoicePlugin extends Plugin {
        @PluginMethod
        public void speak(PluginCall call) {
            MainActivity a = current;
            boolean ok = a != null && a.say(call.getString("text", ""), call.getFloat("pitch", 0.72f), call.getFloat("rate", 0.9f));
            JSObject r = new JSObject();
            r.put("ok", ok);
            call.resolve(r);
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        current = this;
        registerPlugin(GDVoicePlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
        hideSystemBars();
        tts = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS) {
                tts.setLanguage(Locale.US);
                pickDeepVoice();
                ttsReady = true;
            }
        });
        WebView web = getBridge().getWebView();
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new NativeBridge(), "GDNative");
    }

    /** Prefers an offline US/UK English male voice when the engine offers one. */
    private void pickDeepVoice() {
        try {
            Voice best = null;
            for (Voice v : tts.getVoices()) {
                String l = v.getLocale().toString().toLowerCase(Locale.ROOT);
                String n = v.getName().toLowerCase(Locale.ROOT);
                if (!l.startsWith("en")) continue;
                if (v.isNetworkConnectionRequired()) continue;
                boolean male = n.contains("male") && !n.contains("female") || n.contains("iom") || n.contains("iol") || n.contains("tpd");
                if (best == null || male) best = v;
                if (male) break;
            }
            if (best != null) tts.setVoice(best);
        } catch (Exception ignored) { }
    }

    private class NativeBridge {
        @JavascriptInterface
        public boolean ttsReady() { return ttsReady; }

        @JavascriptInterface
        public boolean speak(String text, float pitch, float rate) { return say(text, pitch, rate); }
    }

    boolean say(String text, float pitch, float rate) {
        if (tts == null || text == null || text.isEmpty()) return false;
        tts.setPitch(Math.max(0.5f, Math.min(2f, pitch)));
        tts.setSpeechRate(Math.max(0.5f, Math.min(2f, rate)));
        if (ttsReady) return tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "gd-intro") == TextToSpeech.SUCCESS;
        // the engine is still starting: try again shortly
        getWindow().getDecorView().postDelayed(() -> { if (ttsReady) tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "gd-intro"); }, 700);
        return true;
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    @Override
    public void onDestroy() {
        if (tts != null) { tts.stop(); tts.shutdown(); }
        if (current == this) current = null;
        super.onDestroy();
    }

    private void hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.hide(WindowInsetsCompat.Type.systemBars());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
