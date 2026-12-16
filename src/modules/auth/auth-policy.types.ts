export interface OAuthProviderPolicy {
  provider: string;
  enabled: boolean;
  clientId: string;
  scopes: string[];
  redirectUri?: string;
  clientSecretCiphertext?: string;
}

export type MfaPolicy = 'disabled' | 'optional' | 'required';

export interface StoredAuthPolicy {
  emailPasswordEnabled: boolean;
  registrationEnabled: boolean;
  passwordMinLength: number;
  loginLockoutThreshold: number;
  loginLockoutMinutes: number;
  sessionHours: number;
  mfaPolicy: MfaPolicy;
  oauthProviders: OAuthProviderPolicy[];
}

export interface PublicOAuthProviderPolicy {
  provider: string;
  enabled: boolean;
  clientId: string;
  scopes: string[];
  redirectUri?: string;
  clientSecretConfigured: boolean;
}

export interface PublicAuthPolicy
  extends Omit<StoredAuthPolicy, 'oauthProviders'> {
  oauthProviders: PublicOAuthProviderPolicy[];
}
