// QR codes for the co-op handshake: draw a code to a canvas, and scan one with the camera
// (BarcodeDetector where the browser has it, jsQR otherwise).
import qrcodegen from '../vendor/qrcodegen';
import jsQR from '../vendor/jsQR.cjs';

export function qrCanvas(text: string, px = 4): HTMLCanvasElement {
  const qr = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.LOW);
  const border = 3, n = qr.size + border * 2;
  const c = document.createElement('canvas');
  c.width = c.height = n * px;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) g.fillRect((x + border) * px, (y + border) * px, px, px);
  return c;
}

interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }

/** Opens the back camera in `video` and resolves with the first QR text that `accept` likes. */
export class Scanner {
  private stream: MediaStream | null = null;
  private stopped = false;

  async start(video: HTMLVideoElement, canvas: HTMLCanvasElement, accept: (s: string) => boolean): Promise<string> {
    this.stopped = false;
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 960 }, height: { ideal: 720 } }, audio: false });
    video.srcObject = this.stream;
    await video.play();
    const BD = (window as unknown as { BarcodeDetector?: new (o: object) => Detector }).BarcodeDetector;
    let detector: Detector | null = null;
    try { if (BD) detector = new BD({ formats: ['qr_code'] }); } catch { detector = null; }
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    return new Promise((res, rej) => {
      const tick = async () => {
        if (this.stopped) { rej(new Error('stopped')); return; }
        try {
          if (video.readyState >= 2) {
            let found: string | null = null;
            if (detector) {
              const r = await detector.detect(video);
              found = r[0]?.rawValue ?? null;
            } else {
              const w = Math.min(640, video.videoWidth), h = Math.round(w * video.videoHeight / video.videoWidth);
              canvas.width = w; canvas.height = h;
              g.drawImage(video, 0, 0, w, h);
              const img = g.getImageData(0, 0, w, h);
              found = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' })?.data ?? null;
            }
            if (found && accept(found)) { this.stop(); res(found); return; }
          }
        } catch { /* keep scanning */ }
        setTimeout(() => void tick(), 120);
      };
      void tick();
    });
  }

  stop(): void {
    this.stopped = true;
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
  }
}
