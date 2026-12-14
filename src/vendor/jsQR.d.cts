// Types for the vendored jsQR build (Apache-2.0, https://github.com/cozmo/jsQR).
declare function jsQR(data: Uint8ClampedArray, width: number, height: number, options?: { inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst' }): { data: string; binaryData: number[] } | null;
export default jsQR;
