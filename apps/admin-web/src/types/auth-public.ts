export interface PublicOAuthProvider {
  provider: string;
  clientId: string;
  scopes: string[];
  redirectUri?: string;
}

export interface PublicLoginConfig {
  emailPasswordEnabled: boolean;
  registrationEnabled: boolean;
  passwordMinLength: number;
  mfaPolicy: MfaPolicy;
  oauthProviders: PublicOAuthProvider[];
}

export interface ForgotPasswordResponse {
  ok: boolean;
}

export interface ResetPasswordResponse {
  ok: boolean;
}

export interface VerifyEmailResponse {
  ok: boolean;
  verifiedAt: string;
}

export interface ResendEmailVerificationResponse {
  ok: boolean;
  alreadyVerified: boolean;
  expiresAt?: string;
}

export interface SelfRegistrationResponse {
  ok: boolean;
  verificationRequired: boolean;
}
import type { MfaPolicy } from './mfa';
