import { useMutation } from '@tanstack/react-query';
import { LoaderCircle, RefreshCw } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { testAiProvider } from '../../api/modules/ai-runtime';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { ActiveContext } from '../../types';
import { ProviderTestPanel } from './ProviderTestPanel';
import './aiRuntime.css';

export function ProviderTestDrawer({
  provider,
  context,
  onClose,
}: {
  provider: Record<string, unknown>;
  context?: ActiveContext;
  onClose(): void;
}) {
  const providerId =
    provider.id === null || provider.id === undefined
      ? ''
      : String(provider.id);
  const providerName = String(
    provider.name ?? provider.providerKey ?? providerId,
  );
  const mutation = useMutation({
    mutationFn: (id: string) => testAiProvider(id, context),
  });
  const startedRef = useRef('');

  useEffect(() => {
    if (!providerId || startedRef.current === providerId) return;
    startedRef.current = providerId;
    mutation.mutate(providerId);
  }, [providerId]);

  return (
    <DrawerFrame
      title="Provider 连通测试"
      subtitle={`${providerName} · ${String(provider.providerKey ?? providerId)}`}
      panelClassName="drawer-panel ai-runtime-drawer"
      role="dialog"
      ariaModal
      ariaLabel={`${providerName} 连通测试`}
      closeAriaLabel="关闭连通测试"
      closeAutoFocus
      onEscape={onClose}
      onClose={onClose}
    >
      <div className="ai-runtime-drawer-body">
        {!providerId ? (
          <p className="field-error">
            当前记录缺少 Provider ID，无法执行连通测试。
          </p>
        ) : null}
        {mutation.isPending ? (
          <div className="ai-runtime-loading" role="status">
            <LoaderCircle size={24} className="ai-runtime-spin" />
            <strong>正在执行连通检查…</strong>
            <p>将根据 Provider 配置验证认证、模型目录与上游响应。</p>
          </div>
        ) : null}
        {mutation.error ? <ErrorBanner error={mutation.error} /> : null}
        {mutation.data && !mutation.isPending && !mutation.error ? (
          <ProviderTestPanel result={mutation.data} />
        ) : null}
        <div className="ai-runtime-drawer-actions">
          <button type="button" className="ghost-button" onClick={onClose}>
            关闭
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={!providerId || mutation.isPending}
            onClick={() => {
              if (providerId) mutation.mutate(providerId);
            }}
          >
            <RefreshCw size={15} />
            {mutation.isPending
              ? '测试中…'
              : mutation.data
                ? '重新测试'
                : '开始测试'}
          </button>
        </div>
      </div>
    </DrawerFrame>
  );
}
