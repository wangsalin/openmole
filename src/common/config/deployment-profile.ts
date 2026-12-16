interface DeploymentConfig {
  get(key: string): string | undefined;
}

export function isAiModuleEnabled(config: DeploymentConfig): boolean {
  const profile = config.get('OPENMOLE_PROFILE')?.trim() || 'full';
  if (profile !== 'full' && profile !== 'core') {
    throw new Error('OPENMOLE_PROFILE must be full or core');
  }
  return profile === 'full';
}

export function resolveJwtSecret(config: DeploymentConfig): string {
  const secret = config.get('JWT_SECRET');
  const trimmedSecret = secret?.trim() ?? '';
  if (
    config.get('NODE_ENV') === 'production' &&
    Buffer.byteLength(trimmedSecret, 'utf8') < 32
  ) {
    throw new Error('Set a unique JWT_SECRET of at least 32 UTF-8 bytes in production');
  }
  return trimmedSecret ? secret! : 'change-me';
}
