// BIP-340 Schnorr signatures on secp256k1 (what Nostr relays require), in plain BigInt.
// Only signing is needed: a throw-away key per session signs the few room messages.
// Checked against the BIP-340 test vectors: tools/schnorr-check.ts (bundle with esbuild, run in node).

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G: [bigint, bigint] = [
  0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
];

const mod = (a: bigint, m = P) => { const r = a % m; return r >= 0n ? r : r + m; };

// Jacobian coordinates: one inversion per multiplication instead of one per step
type J = [bigint, bigint, bigint];
function dbl([x, y, z]: J): J {
  if (y === 0n || z === 0n) return [0n, 1n, 0n];
  const yy = mod(y * y), s = mod(4n * x * yy), m = mod(3n * x * x);
  const x3 = mod(m * m - 2n * s);
  return [x3, mod(m * (s - x3) - 8n * yy * yy), mod(2n * y * z)];
}
function add(a: J, b: J): J {
  if (a[2] === 0n) return b;
  if (b[2] === 0n) return a;
  const z1z1 = mod(a[2] * a[2]), z2z2 = mod(b[2] * b[2]);
  const u1 = mod(a[0] * z2z2), u2 = mod(b[0] * z1z1);
  const s1 = mod(a[1] * b[2] * z2z2), s2 = mod(b[1] * a[2] * z1z1);
  if (u1 === u2) return s1 === s2 ? dbl(a) : [0n, 1n, 0n];
  const h = mod(u2 - u1), r = mod(s2 - s1), hh = mod(h * h), hhh = mod(h * hh), v = mod(u1 * hh);
  const x3 = mod(r * r - hhh - 2n * v);
  return [x3, mod(r * (v - x3) - s1 * hhh), mod(a[2] * b[2] * h)];
}
function inv(a: bigint, m = P): bigint {
  let [lo, hi, x0, x1] = [mod(a, m), m, 1n, 0n];
  while (lo > 1n) { const q = hi / lo; [lo, hi] = [hi - q * lo, lo]; [x0, x1] = [x1 - q * x0, x0]; }
  return mod(x0, m);
}
function mul(k: bigint): [bigint, bigint] {
  let r: J = [0n, 1n, 0n], q: J = [G[0], G[1], 1n];
  while (k > 0n) { if (k & 1n) r = add(r, q); q = dbl(q); k >>= 1n; }
  const zi = inv(r[2]), zi2 = mod(zi * zi);
  return [mod(r[0] * zi2), mod(r[1] * zi2 * zi)];
}

const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const unhex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], x => parseInt(x, 16));
const num = (b: Uint8Array) => BigInt(`0x${hex(b) || '0'}`);
const bytes32 = (n: bigint) => unhex(n.toString(16).padStart(64, '0'));
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

export async function sha256(b: Uint8Array): Promise<Uint8Array> { return new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource)); }
async function tagged(tag: string, ...msg: Uint8Array[]): Promise<Uint8Array> {
  const t = await sha256(new TextEncoder().encode(tag));
  return sha256(cat(t, t, ...msg));
}

/** x-only public key (hex) of a 32-byte secret key. */
export function publicKey(secret: Uint8Array): string { return hex(bytes32(mul(num(secret))[0])); }

/** BIP-340 signature (hex, 64 bytes) of a 32-byte message. */
export async function sign(msg: Uint8Array, secret: Uint8Array, aux = crypto.getRandomValues(new Uint8Array(32))): Promise<string> {
  const d0 = num(secret);
  if (d0 <= 0n || d0 >= N) throw new Error('bad key');
  const [px, py] = mul(d0);
  const d = py % 2n === 0n ? d0 : N - d0;
  const t = bytes32(d ^ num(await tagged('BIP0340/aux', aux)));
  const pb = bytes32(px);
  const k0 = mod(num(await tagged('BIP0340/nonce', t, pb, msg)), N);
  if (k0 === 0n) throw new Error('bad nonce');
  const [rx, ry] = mul(k0);
  const k = ry % 2n === 0n ? k0 : N - k0;
  const rb = bytes32(rx);
  const e = mod(num(await tagged('BIP0340/challenge', rb, pb, msg)), N);
  return hex(cat(rb, bytes32(mod(k + e * d, N))));
}

export const toHex = hex;
export const fromHex = unhex;
