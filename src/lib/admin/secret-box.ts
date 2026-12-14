import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for secrets the server must read back (an admin's TOTP seed).
 * The key is `ADMIN_MFA_ENCRYPTION_KEY` (32 bytes, base64) when set, else
 * derived with HKDF from `BETTER_AUTH_SECRET`, so a database copy alone never
 * yields a usable seed. Format: `v1.<iv>.<tag>.<ciphertext>`, base64url.
 */

const VERSION = "v1";

export function secretBoxKey(env: Record<string, string | undefined> = process.env) {
  const explicit = env.ADMIN_MFA_ENCRYPTION_KEY;
  if (explicit) {
    const key = Buffer.from(explicit, "base64");
    if (key.length !== 32) throw new Error("ADMIN_MFA_ENCRYPTION_KEY must be 32 bytes, base64-encoded.");
    return key;
  }
  const root = env.BETTER_AUTH_SECRET;
  if (!root || root.length < 32) throw new Error("BETTER_AUTH_SECRET must be set to derive the admin MFA key.");
  return Buffer.from(hkdfSync("sha256", root, "michaelos-admin", "admin-mfa-secret-v1", 32));
}

export function sealSecret(plaintext: string, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function openSecret(sealed: string, key: Buffer) {
  const [version, iv, tag, ciphertext] = sealed.split(".");
  if (version !== VERSION || !iv || !tag || !ciphertext) throw new Error("Unreadable sealed secret.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}
