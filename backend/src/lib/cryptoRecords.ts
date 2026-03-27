import crypto from "node:crypto";

const ALGO = "aes-256-gcm";

function getKey(): Buffer {
  const b64 = process.env.RECORD_ENCRYPTION_KEY;
  if (!b64) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("RECORD_ENCRYPTION_KEY is required in production");
    }
    return crypto.scryptSync("dev-only-key-change-in-prod", "salt", 32);
  }
  const buf = Buffer.from(b64, "base64");
  if (buf.length !== 32) {
    throw new Error("RECORD_ENCRYPTION_KEY must be 32 bytes base64-encoded");
  }
  return buf;
}

export function encryptRecordPayload(plain: string): { ciphertext: string; iv: string; authTag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: enc.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
  };
}

export function decryptRecordPayload(ciphertext: string, ivB64: string, authTagB64: string): string {
  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(authTagB64, "base64");
  const decipher = crypto.createDecipheriv(ALGO, getKey(), iv);
  decipher.setAuthTag(authTag);
  const dec = Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64")), decipher.final()]);
  return dec.toString("utf8");
}
