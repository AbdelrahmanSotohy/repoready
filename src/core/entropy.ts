/** Shannon entropy in bits per character. */
export function shannonEntropy(text: string): number {
  if (text.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const p = count / text.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

export const BASE64_THRESHOLD = 4.5;
export const HEX_THRESHOLD = 3.0;

/** True when a token looks random enough to be worth a manual look. */
export function isHighEntropy(token: string): boolean {
  if (/^[0-9a-f]+$/i.test(token)) {
    return token.length >= 32 && /\d/.test(token) && /[a-f]/i.test(token) && shannonEntropy(token) >= HEX_THRESHOLD;
  }
  const digits = token.replace(/\D/g, "").length;
  return digits >= 3 && /[a-z]/.test(token) && /[A-Z]/.test(token) && shannonEntropy(token) >= BASE64_THRESHOLD;
}
