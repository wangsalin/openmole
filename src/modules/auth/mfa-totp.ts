import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const DEFAULT_STEP_SECONDS = 30;
const DEFAULT_DIGITS = 6;

export interface TotpVerification {
  valid: boolean;
  step: number;
}

export function generateTotpSecret(byteLength = 20) {
  if (!Number.isInteger(byteLength) || byteLength < 20 || byteLength > 64) {
    throw new Error('TOTP secret length must be between 20 and 64 bytes');
  }
  return encodeBase32(randomBytes(byteLength));
}

export function generateTotpCode(
  secret: string,
  timestampMs = Date.now(),
  stepSeconds = DEFAULT_STEP_SECONDS,
  digits = DEFAULT_DIGITS,
) {
  const step = Math.floor(timestampMs / (stepSeconds * 1000));
  return { code: hotp(secret, step, digits), step };
}

export function verifyTotp(
  secret: string,
  code: string,
  options?: {
    timestampMs?: number;
    window?: number;
    stepSeconds?: number;
    digits?: number;
    minimumStepExclusive?: number | null;
  },
): TotpVerification {
  const normalized = code.replace(/\s+/g, '');
  const digits = options?.digits ?? DEFAULT_DIGITS;
  if (!new RegExp(`^\\d{${digits}}$`).test(normalized)) {
    return { valid: false, step: -1 };
  }

  const timestampMs = options?.timestampMs ?? Date.now();
  const stepSeconds = options?.stepSeconds ?? DEFAULT_STEP_SECONDS;
  const window = options?.window ?? 1;
  const currentStep = Math.floor(timestampMs / (stepSeconds * 1000));
  const minimumStep = options?.minimumStepExclusive ?? null;
  for (let offset = -window; offset <= window; offset += 1) {
    const step = currentStep + offset;
    if (step < 0 || (minimumStep !== null && step <= minimumStep)) continue;
    const expected = hotp(secret, step, digits);
    if (safeEqual(expected, normalized)) {
      return { valid: true, step };
    }
  }
  return { valid: false, step: -1 };
}

export function buildTotpUri(input: {
  issuer: string;
  accountName: string;
  secret: string;
  digits?: number;
  period?: number;
}) {
  const issuer = input.issuer.trim() || 'OpenMole';
  const accountName = input.accountName.trim() || 'account';
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  const parameters = new URLSearchParams({
    secret: input.secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(input.digits ?? DEFAULT_DIGITS),
    period: String(input.period ?? DEFAULT_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${parameters.toString()}`;
}

function hotp(secret: string, step: number, digits: number) {
  const key = decodeBase32(secret);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

function encodeBase32(value: Buffer) {
  let bits = 0;
  let accumulator = 0;
  let output = '';
  for (const byte of value) {
    accumulator = (accumulator << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(accumulator >>> (bits - 5)) & 0x1f];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(accumulator << (5 - bits)) & 0x1f];
  }
  return output;
}

function decodeBase32(value: string) {
  const normalized = value.toUpperCase().replace(/[\s=-]+/g, '');
  let bits = 0;
  let accumulator = 0;
  const output: number[] = [];
  for (const character of normalized) {
    const index = BASE32_ALPHABET.indexOf(character);
    if (index < 0) throw new Error('Invalid TOTP secret');
    accumulator = (accumulator << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((accumulator >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

function safeEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}
