import { apiRequest } from '../../api';
import type { AuthSession } from '../../types';
import type {
  MfaEnrollmentConfirmation,
  MfaEnrollmentStart,
  MfaLoginEnrollmentResponse,
  MfaStatus,
  VerifyMfaPayload,
  VerifySensitiveMfaPayload,
} from '../../types/mfa';

export function verifyMfaLogin(payload: VerifyMfaPayload) {
  return apiRequest<AuthSession>('/auth/mfa/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
    token: '',
  });
}

export function startRequiredMfaEnrollment(challengeToken: string) {
  return apiRequest<MfaEnrollmentStart>('/auth/mfa/enrollment/challenge', {
    method: 'POST',
    body: JSON.stringify({ challengeToken }),
    token: '',
  });
}

export function confirmRequiredMfaEnrollment(
  challengeToken: string,
  code: string,
) {
  return apiRequest<MfaLoginEnrollmentResponse>(
    '/auth/mfa/enrollment/confirm',
    {
      method: 'POST',
      body: JSON.stringify({ challengeToken, code }),
      token: '',
    },
  );
}

export function getMfaStatus() {
  return apiRequest<MfaStatus>('/auth/mfa');
}

export function startMfaEnrollment(currentPassword: string) {
  return apiRequest<MfaEnrollmentStart>('/auth/mfa/setup', {
    method: 'POST',
    body: JSON.stringify({ currentPassword }),
  });
}

export function confirmMfaEnrollment(code: string) {
  return apiRequest<MfaEnrollmentConfirmation>('/auth/mfa/setup/confirm', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export function regenerateMfaRecoveryCodes(
  payload: VerifySensitiveMfaPayload,
) {
  return apiRequest<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function disableMfa(payload: VerifySensitiveMfaPayload) {
  return apiRequest<{ ok: true }>('/auth/mfa', {
    method: 'DELETE',
    body: JSON.stringify(payload),
  });
}
