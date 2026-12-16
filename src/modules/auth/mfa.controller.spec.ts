import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  RATE_LIMIT_METADATA,
  RateLimitOptions,
} from '../../common/decorators/rate-limit.decorator';
import { MfaController } from './mfa.controller';

test('MFA public and sensitive endpoints declare bounded rate limits', () => {
  const methods = [
    MfaController.prototype.verify,
    MfaController.prototype.startRequiredEnrollment,
    MfaController.prototype.confirmRequiredEnrollment,
    MfaController.prototype.startAuthenticatedEnrollment,
    MfaController.prototype.confirmAuthenticatedEnrollment,
    MfaController.prototype.regenerateRecoveryCodes,
    MfaController.prototype.disable,
  ];

  for (const method of methods) {
    const options = Reflect.getMetadata(
      RATE_LIMIT_METADATA,
      method,
    ) as RateLimitOptions | undefined;
    assert.ok(options, `${method.name} must declare a rate limit`);
    assert.ok(options.limit > 0);
    assert.ok(options.windowSec > 0);
  }
});
