import type { AuthSession } from '../types';

export type MfaPolicy = 'disabled' | 'optional' | 'required';
export type MfaMethod = 'totp' | 'recovery_code';

export interface MfaRequiredResponse {
  mfaRequired: true;
  enrollmentRequired: boolean;
  challengeToken: string;
  expiresAt: string;
  methods: MfaMethod[];
}

export interface MfaStatus {
  enabled: boolean;
  enrolledAt: string | null;
  recoveryCodesRemaining: number;
  policy: MfaPolicy;
}

export interface MfaEnrollmentStart {
  secret: string;
  otpauthUri: string;
  issuer: string;
  accountName: string;
  expiresAt: string;
}

export interface MfaEnrollmentConfirmation {
  userId: string;
  recoveryCodes: string[];
}

export type MfaLoginEnrollmentResponse = AuthSession & {
  recoveryCodes: string[];
};

export interface VerifyMfaPayload {
  challengeToken: string;
  code: string;
  method?: MfaMethod;
}

export interface VerifySensitiveMfaPayload {
  currentPassword: string;
  code: string;
  method?: MfaMethod;
}
