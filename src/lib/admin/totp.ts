import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * TOTP (RFC 6238 over RFC 4226 HOTP, HMAC-SHA1, 30-second steps, 6 digits):
 * what every authenticator app speaks. Pure apart from `generateTotpSecret`.
 */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;

export function base32Encode(bytes: Uint8Array) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string) {
  const clean = input.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new Error("Invalid base32 secret.");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** 20 random bytes (160 bits, RFC 4226's recommendation), base32 for the authenticator app. */
export function generateTotpSecret() {
  return base32Encode(randomBytes(20));
}

export function hotp(secret: Uint8Array, counter: bigint, digits = TOTP_DIGITS) {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(counter);
  const digest = createHmac("sha1", secret).update(message).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = ((digest[offset]! & 0x7f) << 24) | (digest[offset + 1]! << 16) | (digest[offset + 2]! << 8) | digest[offset + 3]!;
  return String(binary % 10 ** digits).padStart(digits, "0");
}

export function totpStep(timeMs: number, period = TOTP_PERIOD_SECONDS) {
  return BigInt(Math.floor(timeMs / 1000 / period));
}

export function totp(secretBase32: string, timeMs: number, digits = TOTP_DIGITS) {
  return hotp(base32Decode(secretBase32), totpStep(timeMs), digits);
}

export type TotpCheck = { ok: true; step: bigint } | { ok: false };

/**
 * Accepts the code for the current step or one either side (clock drift), and
 * refuses any step at or before `lastUsedStep`, so a code that worked once —
 * or an earlier one seen over a shoulder — never works again.
 */
export function verifyTotp(secretBase32: string, code: string, timeMs: number, lastUsedStep: bigint | null = null, window = 1): TotpCheck {
  if (!/^\d{6}$/.test(code)) return { ok: false };
  const secret = base32Decode(secretBase32);
  const current = totpStep(timeMs);
  for (let delta = -window; delta <= window; delta++) {
    const step = current + BigInt(delta);
    if (step < BigInt(0) || (lastUsedStep !== null && step <= lastUsedStep)) continue;
    const expected = Buffer.from(hotp(secret, step));
    if (timingSafeEqual(expected, Buffer.from(code))) return { ok: true, step };
  }
  return { ok: false };
}

const MAX_DRIFT_STEPS = (12 * 3600) / TOTP_PERIOD_SECONDS;

/**
 * How far off the code's clock is, in seconds (negative: behind), when the
 * code is right for this secret but for another time within twelve hours;
 * null when it belongs to no such time. Only for explaining a refusal during
 * enrolment, where the person already sees the secret: it never admits anyone.
 */
export function totpDriftSeconds(secretBase32: string, code: string, timeMs: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const secret = base32Decode(secretBase32);
  const current = totpStep(timeMs);
  for (let distance = 2; distance <= MAX_DRIFT_STEPS; distance++) {
    for (const delta of [-distance, distance]) {
      const step = current + BigInt(delta);
      if (step >= BigInt(0) && hotp(secret, step) === code) return delta * TOTP_PERIOD_SECONDS;
    }
  }
  return null;
}

/**
 * The link authenticator apps read. Spaces are %20, not the "+" that
 * URLSearchParams writes: apps show the issuer as it is spelled here.
 */
export function otpauthUri({ secret, account, issuer }: { secret: string; account: string; issuer: string }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`;
}
