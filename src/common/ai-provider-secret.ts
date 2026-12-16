export const AI_PROVIDER_SECRET_REF_PATTERN =
  /^(?:env:)?(?:AI_PROVIDER_[A-Z0-9_]+|OPENAI_API_KEY|DEEPSEEK_API_KEY|MINIMAX_API_KEY|ANTHROPIC_API_KEY|GOOGLE_API_KEY|GEMINI_API_KEY|MOONSHOT_API_KEY|DASHSCOPE_API_KEY|ZHIPU_API_KEY)$/;

export function isAllowedAiProviderSecretRef(
  secretRef?: string | null,
): secretRef is string {
  return Boolean(secretRef && AI_PROVIDER_SECRET_REF_PATTERN.test(secretRef));
}

export function resolveAiProviderSecret(
  secretRef: string | null | undefined,
  readValue: (key: string) => string | undefined = (key) => process.env[key],
) {
  if (!isAllowedAiProviderSecretRef(secretRef)) return undefined;
  const key = secretRef.startsWith('env:') ? secretRef.slice(4) : secretRef;
  return readValue(key);
}
