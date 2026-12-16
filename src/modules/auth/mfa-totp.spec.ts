import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildTotpUri,
  generateTotpCode,
  verifyTotp,
} from './mfa-totp';

test('TOTP matches the RFC 6238 SHA-1 vector and enforces one-time steps', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  const timestampMs = 59_000;
  const generated = generateTotpCode(secret, timestampMs);

  assert.equal(generated.code, '287082');
  assert.deepEqual(verifyTotp(secret, generated.code, { timestampMs }), {
    valid: true,
    step: generated.step,
  });
  assert.equal(
    verifyTotp(secret, generated.code, {
      timestampMs,
      minimumStepExclusive: generated.step,
    }).valid,
    false,
  );
  assert.equal(
    verifyTotp(secret, '000000', { timestampMs }).valid,
    false,
  );
});

test('TOTP URI includes issuer, account, algorithm, digits, and period', () => {
  const uri = buildTotpUri({
    issuer: 'OpenMole',
    accountName: 'admin@example.com',
    secret: 'JBSWY3DPEHPK3PXP',
  });

  assert.match(uri, /^otpauth:\/\/totp\/OpenMole%3Aadmin%40example.com\?/);
  assert.match(uri, /secret=JBSWY3DPEHPK3PXP/);
  assert.match(uri, /issuer=OpenMole/);
  assert.match(uri, /algorithm=SHA1/);
  assert.match(uri, /digits=6/);
  assert.match(uri, /period=30/);
});
