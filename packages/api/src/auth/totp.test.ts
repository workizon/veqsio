import { describe, expect, test } from 'bun:test';
import { base32Decode, base32Encode, generateRecoveryCodes, hashRecoveryCode, hotp, otpauthUri, verifyTotp } from './totp';

// RFC 4226 appendix D test vectors, secret "12345678901234567890"
const SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('totp', () => {
  test('base32 round-trips', () => {
    expect(base32Decode(base32Encode(Buffer.from('hello world'))).toString()).toBe('hello world');
    expect(SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });
  test('HOTP matches RFC 4226 vectors', () => {
    const exp = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
    exp.forEach((code, i) => expect(hotp(SECRET, i)).toBe(code));
  });
  test('TOTP matches RFC 6238 vector (T=59 -> 94287082 -> last 6 digits 287082)', () => {
    expect(verifyTotp(SECRET, '287082', 59_000)).toBe(1);
  });
  test('accepts one step of drift, rejects more and rejects malformed input', () => {
    const t = 1_700_000_000_000;
    const step = Math.floor(t / 30000);
    expect(verifyTotp(SECRET, hotp(SECRET, step - 1), t)).toBe(step - 1);
    expect(verifyTotp(SECRET, hotp(SECRET, step + 1), t)).toBe(step + 1);
    expect(verifyTotp(SECRET, hotp(SECRET, step - 2), t)).toBeNull();
    expect(verifyTotp(SECRET, '12345', t)).toBeNull();
    expect(verifyTotp(SECRET, 'abcdef', t)).toBeNull();
  });
  test('recovery codes are unique, hashed case-insensitively, dash-insensitive', () => {
    const codes = generateRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    expect(hashRecoveryCode(codes[0])).toBe(hashRecoveryCode(codes[0].toUpperCase().replace('-', ' ')));
  });
  test('otpauth uri', () => {
    expect(otpauthUri('ABC', 'a@b.c', 'Veqsio')).toBe('otpauth://totp/Veqsio%3Aa%40b.c?secret=ABC&issuer=Veqsio&algorithm=SHA1&digits=6&period=30');
  });
});
