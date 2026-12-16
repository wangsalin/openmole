import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Gauge,
  KeyRound,
  Network,
  RefreshCw,
} from 'lucide-react';
import { AiProviderTestResult } from '../../types/ai';
import './aiRuntime.css';

const classificationLabels: Record<string, string> = {
  AI_PROVIDER_AUTH_FAILED: '认证失败',
  AI_PROVIDER_CONFIG_INVALID: '配置不完整',
  AI_PROVIDER_TIMEOUT: '连接超时',
  AI_PROVIDER_RATE_LIMITED: '上游限流',
  AI_PROVIDER_UNAVAILABLE: '上游不可用',
  AI_PROVIDER_FAILED: '请求失败',
  AI_PROVIDER_INVALID_RESPONSE: '响应格式异常',
};

export function ProviderTestPanel({
  result,
}: {
  result: AiProviderTestResult;
}) {
  const healthy = result.ok && result.reachable;
  return (
    <section className="provider-test-panel">
      <div
        className={
          healthy
            ? 'provider-test-hero provider-test-success'
            : 'provider-test-hero provider-test-warning'
        }
      >
        {healthy ? (
          <CheckCircle2 size={28} />
        ) : (
          <AlertTriangle size={28} />
        )}
        <div>
          <strong>
            {healthy ? '连通检查通过' : '连通检查未通过'}
          </strong>
          <p>{result.message}</p>
        </div>
      </div>
      <div className="provider-test-metrics">
        <div>
          <Network size={17} />
          <span>检查模式</span>
          <strong>{result.mode === 'live' ? '真实连接' : '模拟预检'}</strong>
        </div>
        <div>
          <Clock3 size={17} />
          <span>响应耗时</span>
          <strong>{result.latencyMs} ms</strong>
        </div>
        <div>
          <Gauge size={17} />
          <span>HTTP 状态</span>
          <strong>{result.httpStatus ?? '未发起请求'}</strong>
        </div>
        <div>
          <KeyRound size={17} />
          <span>密钥状态</span>
          <strong>{result.secretConfigured ? '已配置' : '未配置'}</strong>
        </div>
      </div>
      <dl className="provider-test-details">
        <div>
          <dt>稳定错误分类</dt>
          <dd>
            {result.classification
              ? classificationLabels[result.classification] ??
                result.classification
              : '无错误'}
          </dd>
        </div>
        <div>
          <dt>可重试</dt>
          <dd>
            <span
              className={
                result.retryable
                  ? 'provider-retryable'
                  : 'provider-not-retryable'
              }
            >
              <RefreshCw size={14} />
              {result.retryable ? '建议稍后重试' : '需要修复配置'}
            </span>
          </dd>
        </div>
        <div>
          <dt>发现模型</dt>
          <dd>
            {result.modelsDiscovered === undefined
              ? '未返回模型目录'
              : `${result.modelsDiscovered} 个`}
          </dd>
        </div>
        <div>
          <dt>Base URL</dt>
          <dd>
            <code>{result.baseUrl ?? '使用默认地址'}</code>
          </dd>
        </div>
      </dl>
      <p className="provider-test-footnote">
        密钥只显示配置状态，接口不会返回或展示密钥原值。
      </p>
    </section>
  );
}
