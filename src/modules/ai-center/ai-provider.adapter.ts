import { BadGatewayException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiModel, AiProvider } from '@prisma/client';
import { resolveAiProviderSecret } from '../../common/ai-provider-secret';
import { fetchRemoteFile } from '../knowledge/remote-file-fetch';
import { OpenAiRequestDto } from './dto/open-ai.dto';

export interface AiProviderResult {
  output: unknown;
  requestTokens?: number;
  responseTokens?: number;
  totalTokens?: number;
  raw: unknown;
}

export interface ProviderTestResult {
  ok: boolean;
  mode: 'live' | 'mock';
  reachable: boolean;
  secretConfigured: boolean;
  httpStatus: number | null;
  latencyMs: number;
  classification: AiProviderErrorClassification | null;
  retryable: boolean;
  modelsDiscovered?: number;
  message: string;
}

export type AiProviderErrorClassification =
  | 'AI_PROVIDER_AUTH_FAILED'
  | 'AI_PROVIDER_CONFIG_INVALID'
  | 'AI_PROVIDER_TIMEOUT'
  | 'AI_PROVIDER_RATE_LIMITED'
  | 'AI_PROVIDER_UNAVAILABLE'
  | 'AI_PROVIDER_FAILED'
  | 'AI_PROVIDER_INVALID_RESPONSE';

export class AiProviderRequestError extends BadGatewayException {
  constructor(
    readonly classification: AiProviderErrorClassification,
    readonly retryable: boolean,
    readonly httpStatus: number | null = null,
  ) {
    super({
      code: classification,
      message: 'AI provider request failed',
      details: {
        retryable,
        httpStatus,
      },
    });
  }
}

export function classifyAiProviderHttpStatus(
  status: number,
): Pick<AiProviderRequestError, 'classification' | 'retryable'> {
  if (status === 401 || status === 403) {
    return {
      classification: 'AI_PROVIDER_AUTH_FAILED',
      retryable: false,
    };
  }
  if (status === 408) {
    return {
      classification: 'AI_PROVIDER_TIMEOUT',
      retryable: true,
    };
  }
  if (status === 429) {
    return {
      classification: 'AI_PROVIDER_RATE_LIMITED',
      retryable: true,
    };
  }
  if (status >= 500) {
    return {
      classification: 'AI_PROVIDER_UNAVAILABLE',
      retryable: true,
    };
  }
  return {
    classification: 'AI_PROVIDER_FAILED',
    retryable: false,
  };
}

const MAX_REDACTED_TEXT_LENGTH = 300;

export function redactSensitiveText(
  value?: string | null,
  extraSecrets: Array<string | undefined | null> = [],
): string | null {
  if (value === undefined || value === null) return null;
  let sanitized = String(value);
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 4) {
      sanitized = sanitized.split(secret).join('[REDACTED]');
    }
  }
  sanitized = sanitized
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]')
    .replace(/\bAIza[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/\bom_[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]')
    .replace(
      /\b(api[_-]?key|secret|token|password|authorization)\b(\s*[:=]\s*)(["']?)[^\s,;'"&]+\3/gi,
      '$1$2[REDACTED]',
    );
  if (sanitized.length > MAX_REDACTED_TEXT_LENGTH) {
    return `${sanitized.slice(0, MAX_REDACTED_TEXT_LENGTH)}...`;
  }
  return sanitized;
}

@Injectable()
export class AiProviderAdapter {
  constructor(private readonly config: ConfigService) {}

  resolveSecretStatus(secretRef?: string | null): {
    hasSecretRef: boolean;
    secretConfigured: boolean;
  } {
    const hasSecretRef = Boolean(secretRef && secretRef.trim());
    const secret = this.resolveSecret(secretRef);
    return {
      hasSecretRef,
      secretConfigured: Boolean(secret && secret.trim()),
    };
  }

  async testConnection(
    provider: Pick<AiProvider, 'providerKey' | 'name' | 'baseUrl' | 'secretRef' | 'status'>,
    options?: { timeoutMs?: number; fetchFn?: typeof fetch },
  ): Promise<ProviderTestResult> {
    const { secretConfigured } = this.resolveSecretStatus(provider.secretRef);
    const secret = this.resolveSecret(provider.secretRef);

    if (provider.status !== 'active') {
      return {
        ok: false,
        mode: 'mock',
        reachable: false,
        secretConfigured,
        httpStatus: null,
        latencyMs: 0,
        classification: 'AI_PROVIDER_CONFIG_INVALID',
        retryable: false,
        message: `Provider is ${provider.status}; skipped live connectivity check`,
      };
    }

    if (!secret) {
      return {
        ok: true,
        mode: 'mock',
        reachable: false,
        secretConfigured: false,
        httpStatus: null,
        latencyMs: 0,
        classification: 'AI_PROVIDER_CONFIG_INVALID',
        retryable: false,
        message: provider.secretRef
          ? 'Secret reference is not resolved in environment; mock preflight passed'
          : 'No secretRef configured; mock preflight passed',
      };
    }

    const baseUrl = (provider.baseUrl ?? 'https://api.openai.com/v1').replace(
      /\/+$/,
      '',
    );
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(baseUrl);
    } catch {
      return {
        ok: false,
        mode: 'live',
        reachable: false,
        secretConfigured: true,
        httpStatus: null,
        latencyMs: 0,
        classification: 'AI_PROVIDER_CONFIG_INVALID',
        retryable: false,
        message: 'Invalid provider baseUrl',
      };
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return {
        ok: false,
        mode: 'live',
        reachable: false,
        secretConfigured: true,
        httpStatus: null,
        latencyMs: 0,
        classification: 'AI_PROVIDER_CONFIG_INVALID',
        retryable: false,
        message: 'Provider baseUrl must use HTTP or HTTPS',
      };
    }
    if (parsedUrl.protocol === 'http:' && !this.insecureHttpAllowed()) {
      return {
        ok: false,
        mode: 'live',
        reachable: false,
        secretConfigured: true,
        httpStatus: null,
        latencyMs: 0,
        classification: 'AI_PROVIDER_CONFIG_INVALID',
        retryable: false,
        message:
          'Provider baseUrl must use HTTPS unless AI_ALLOW_INSECURE_HTTP=true',
      };
    }

    if (
      parsedUrl.hostname === '169.254.169.254' ||
      parsedUrl.hostname === 'metadata.google.internal'
    ) {
      return {
        ok: false,
        mode: 'live',
        reachable: false,
        secretConfigured: true,
        httpStatus: null,
        latencyMs: 0,
        classification: 'AI_PROVIDER_CONFIG_INVALID',
        retryable: false,
        message: 'Blocked metadata host in provider baseUrl',
      };
    }

    const startedAt = Date.now();
    const timeoutMs = options?.timeoutMs ?? 5000;
    const fetchFn = options?.fetchFn ?? fetch;
    try {
      const requestUrl = `${baseUrl}/models`;
      const init: RequestInit = {
        method: 'GET',
        headers: {
          authorization: `Bearer ${secret}`,
        },
      };
      const response = options?.fetchFn
        ? await fetchFn(requestUrl, {
            ...init,
            signal: AbortSignal.timeout(timeoutMs),
          })
        : await fetchRemoteFile(requestUrl, {
            timeoutMs,
            maxBytes: 2 * 1024 * 1024,
            init,
          });
      const latencyMs = Date.now() - startedAt;
      const payload = await response.json().catch(() => undefined);

      if (!response.ok) {
        const rawMessage =
          this.extractProviderError(payload) ??
          (response.statusText || `HTTP ${response.status}`);
        const classification = classifyAiProviderHttpStatus(response.status);
        return {
          ok: false,
          mode: 'live',
          reachable: false,
          secretConfigured: true,
          httpStatus: response.status,
          latencyMs,
          classification: classification.classification,
          retryable: classification.retryable,
          message:
            redactSensitiveText(`Connectivity check failed: ${rawMessage}`, [secret]) ??
            'Connectivity check failed',
        };
      }

      const modelsDiscovered = Array.isArray(payload?.data)
        ? payload.data.length
        : undefined;
      return {
        ok: true,
        mode: 'live',
        reachable: true,
        secretConfigured: true,
        httpStatus: response.status,
        latencyMs,
        classification: null,
        retryable: false,
        ...(modelsDiscovered !== undefined ? { modelsDiscovered } : {}),
        message: 'Provider connectivity check succeeded',
      };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      const rawMessage =
        error instanceof Error ? error.message : 'Connectivity check failed';
      const providerError = this.toProviderRequestError(error);
      return {
        ok: false,
        mode: 'live',
        reachable: false,
        secretConfigured: true,
        httpStatus: null,
        latencyMs,
        classification: providerError.classification,
        retryable: providerError.retryable,
        message:
          redactSensitiveText(`Connectivity check error: ${rawMessage}`, [secret]) ??
          'Connectivity check error',
      };
    }
  }

  async callOpenAiCompatible(input: {
    kind: 'chat' | 'generate';
    provider: AiProvider;
    model: AiModel;
    body: OpenAiRequestDto;
  }, options: {
    timeoutMs?: number;
    fetchFn?: typeof fetch;
  } = {}): Promise<AiProviderResult> {
    const baseUrl = (input.provider.baseUrl ?? 'https://api.openai.com/v1').replace(
      /\/+$/,
      '',
    );
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(baseUrl);
    } catch {
      throw new AiProviderRequestError(
        'AI_PROVIDER_CONFIG_INVALID',
        false,
      );
    }
    if (
      !['http:', 'https:'].includes(parsedUrl.protocol) ||
      (parsedUrl.protocol === 'http:' && !this.insecureHttpAllowed())
    ) {
      throw new AiProviderRequestError(
        'AI_PROVIDER_CONFIG_INVALID',
        false,
      );
    }
    const apiKey = this.resolveSecret(input.provider.secretRef);
    if (!apiKey) {
      throw new AiProviderRequestError(
        'AI_PROVIDER_CONFIG_INVALID',
        false,
      );
    }

    const timeoutMs = Math.max(1_000, options.timeoutMs ?? 30_000);
    const requestUrl = `${baseUrl}/chat/completions`;
    const init: RequestInit = {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: input.body.model ?? input.model.modelKey,
        messages: this.buildMessages(input.kind, input.body),
      }),
    };
    let response: Response;
    try {
      response = options.fetchFn
        ? await options.fetchFn(requestUrl, {
            ...init,
            signal: AbortSignal.timeout(timeoutMs),
          })
        : await fetchRemoteFile(requestUrl, {
            timeoutMs,
            maxBytes: 4 * 1024 * 1024,
            init,
          });
    } catch (error) {
      throw this.toProviderRequestError(error);
    }

    if (!response.ok) {
      const classification = classifyAiProviderHttpStatus(response.status);
      throw new AiProviderRequestError(
        classification.classification,
        classification.retryable,
        response.status,
      );
    }

    let payload: {
      choices?: Array<{ message?: Record<string, unknown> }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
    };
    try {
      payload = (await response.json()) as typeof payload;
    } catch {
      throw new AiProviderRequestError(
        'AI_PROVIDER_INVALID_RESPONSE',
        false,
        response.status,
      );
    }

    if (!Array.isArray(payload.choices)) {
      throw new AiProviderRequestError(
        'AI_PROVIDER_INVALID_RESPONSE',
        false,
        response.status,
      );
    }

    return {
      output:
        input.kind === 'chat'
          ? payload.choices[0]?.message ?? { role: 'assistant', content: '' }
          : { text: payload.choices[0]?.message?.content ?? '' },
      requestTokens: payload.usage?.prompt_tokens,
      responseTokens: payload.usage?.completion_tokens,
      totalTokens: payload.usage?.total_tokens,
      raw: payload,
    };
  }

  private toProviderRequestError(error: unknown) {
    if (error instanceof AiProviderRequestError) return error;
    const message =
      error instanceof Error ? error.message.toLowerCase() : '';
    if (
      message.includes('timed out') ||
      message.includes('timeout') ||
      message.includes('abort')
    ) {
      return new AiProviderRequestError(
        'AI_PROVIDER_TIMEOUT',
        true,
      );
    }
    return new AiProviderRequestError(
      'AI_PROVIDER_UNAVAILABLE',
      true,
    );
  }

  private resolveSecret(secretRef?: string | null) {
    return resolveAiProviderSecret(
      secretRef,
      (key) => this.config?.get<string>(key) ?? process.env[key],
    );
  }

  private insecureHttpAllowed() {
    return (
      this.config
        ?.get<string>('AI_ALLOW_INSECURE_HTTP')
        ?.trim()
        .toLowerCase() === 'true'
    );
  }

  private buildMessages(kind: 'chat' | 'generate', body: OpenAiRequestDto) {
    if (body.messages?.length) return body.messages;
    const content = body.input ?? '';
    return [
      {
        role: 'user',
        content: kind === 'generate' ? content : content || 'Hello',
      },
    ];
  }

  private extractProviderError(payload: unknown) {
    if (!payload || typeof payload !== 'object') return undefined;
    const error = (payload as { error?: { message?: unknown } }).error;
    return typeof error?.message === 'string' ? error.message : undefined;
  }
}
