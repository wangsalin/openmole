export type OAuthProviderKind = 'github' | 'oidc';

export interface OAuthProviderDefinition {
  name: string;
  kind: OAuthProviderKind;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userInfoEndpoint: string;
  emailEndpoint?: string;
  jwksUri?: string;
  issuers?: string[];
  defaultScopes: string[];
  requiredScopes: string[];
}

const definitions = new Map<string, OAuthProviderDefinition>([
  [
    'github',
    {
      name: 'github',
      kind: 'github',
      authorizationEndpoint: 'https://github.com/login/oauth/authorize',
      tokenEndpoint: 'https://github.com/login/oauth/access_token',
      userInfoEndpoint: 'https://api.github.com/user',
      emailEndpoint: 'https://api.github.com/user/emails',
      defaultScopes: ['read:user', 'user:email'],
      requiredScopes: ['read:user', 'user:email'],
    },
  ],
  [
    'google',
    {
      name: 'google',
      kind: 'oidc',
      authorizationEndpoint:
        'https://accounts.google.com/o/oauth2/v2/auth',
      tokenEndpoint: 'https://oauth2.googleapis.com/token',
      userInfoEndpoint: 'https://openidconnect.googleapis.com/v1/userinfo',
      jwksUri: 'https://www.googleapis.com/oauth2/v3/certs',
      issuers: ['accounts.google.com', 'https://accounts.google.com'],
      defaultScopes: ['openid', 'email', 'profile'],
      requiredScopes: ['openid', 'email'],
    },
  ],
]);

export const SUPPORTED_OAUTH_PROVIDERS = Object.freeze([...definitions.keys()]);

export function getOAuthProviderDefinition(
  provider: string,
): OAuthProviderDefinition | undefined {
  return definitions.get(provider.trim().toLowerCase());
}

export function isOAuthProviderSupported(provider: string) {
  return definitions.has(provider.trim().toLowerCase());
}

export function resolveOAuthScopes(
  definition: OAuthProviderDefinition,
  configuredScopes: string[],
) {
  const configured = configuredScopes
    .map((scope) => scope.trim())
    .filter(Boolean);
  return [
    ...new Set([
      ...(configured.length ? configured : definition.defaultScopes),
      ...definition.requiredScopes,
    ]),
  ];
}
