import { apiRequest } from '../../api';
import {
  ForgotPasswordResponse,
  PublicLoginConfig,
  ResendEmailVerificationResponse,
  ResetPasswordResponse,
  SelfRegistrationResponse,
  VerifyEmailResponse,
} from '../../types/auth-public';

export function getPublicLoginConfig() {
  return apiRequest<PublicLoginConfig>('/auth/config');
}

export function forgotPassword(email: string) {
  return apiRequest<ForgotPasswordResponse>('/auth/password/forgot', {
    method: 'POST',
    body: JSON.stringify({ email }),
    token: '',
  });
}

export function registerAccount(payload: {
  email: string;
  password: string;
  workspaceName: string;
  displayName?: string;
}) {
  return apiRequest<SelfRegistrationResponse>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
    token: '',
  });
}

export function resetPassword(token: string, newPassword: string) {
  return apiRequest<ResetPasswordResponse>('/auth/password/reset', {
    method: 'POST',
    body: JSON.stringify({ token, newPassword }),
    token: '',
  });
}

export function verifyEmail(token: string) {
  return apiRequest<VerifyEmailResponse>('/auth/email/verify', {
    method: 'POST',
    body: JSON.stringify({ token }),
    token: '',
  });
}

export function resendEmailVerification() {
  return apiRequest<ResendEmailVerificationResponse>('/auth/email/resend', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}
