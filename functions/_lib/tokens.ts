// One-tap check-in tokens: "<trainer_id>.<YYYYMM>.<hex HMAC-SHA256 of 'trainer_id.YYYYMM'>".
// The pipeline's jobs/checkins.py makes the same tokens with CHECKIN_SECRET.

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const yyyymm = (d: Date) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

export async function makeCheckinToken(trainerId: string, month: string, secret: string): Promise<string> {
  return `${trainerId}.${month}.${await hmacHex(secret, `${trainerId}.${month}`)}`;
}

/** Constant-time comparison of two equal-length hex strings. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Valid for the month it was issued and the next (emails go out on the 1st). Returns the trainer id. */
export async function verifyCheckinToken(token: string, secret: string, now = new Date()): Promise<string | null> {
  const m = /^([0-9a-f-]{36})\.(\d{6})\.([0-9a-f]{64})$/.exec(token);
  if (!m) return null;
  const [, tid, month, sig] = m;
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  if (month !== yyyymm(now) && month !== yyyymm(prev)) return null;
  return safeEqual(await hmacHex(secret, `${tid}.${month}`), sig) ? tid : null;
}
