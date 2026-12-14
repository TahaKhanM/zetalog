export { sha256Hex as hashCode } from './hash';

// confirm_uni_verification checks expiry and counts attempts under a row lock.
const CODE_TTL_MS = 15 * 60 * 1000;

export type RandomInt = (maxExclusive: number) => number;

export function generateCode(random: RandomInt): string {
  return String(random(1_000_000)).padStart(6, '0');
}

export function expiresAtMs(issuedAtMs: number): number {
  return issuedAtMs + CODE_TTL_MS;
}
