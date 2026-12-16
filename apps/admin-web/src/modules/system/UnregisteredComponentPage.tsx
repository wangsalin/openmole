import { CircleAlert, Wrench } from 'lucide-react';
import React from 'react';
import type { NavItem } from '../../shared/config/navigation';

export function UnregisteredComponentPage({
  item,
  isPlatformSuperAdmin,
  locale,
}: {
  item: NavItem;
  isPlatformSuperAdmin: boolean;
  locale: 'zh-CN' | 'en-US';
}) {
  const english = locale === 'en-US';
  return (
    <section className="panel unregistered-component" role="status">
      <CircleAlert size={28} aria-hidden="true" />
      <div>
        <h1>
          {english
            ? 'Page component is not registered'
            : '页面组件尚未注册'}
        </h1>
        <p>
          {english
            ? `The menu "${item.label}" is available, but this build does not include its frontend component.`
            : `菜单“${item.label}”已授权，但当前前端构建没有包含对应页面组件。`}
        </p>
        {isPlatformSuperAdmin ? (
          <dl className="unregistered-component-diagnostics">
            <div>
              <dt>{english ? 'Route' : '路由'}</dt>
              <dd>
                <code>{item.path}</code>
              </dd>
            </div>
            <div>
              <dt>{english ? 'Component key' : '组件键'}</dt>
              <dd>
                <code>{item.componentKey || '(empty)'}</code>
              </dd>
            </div>
            <div>
              <dt>{english ? 'Module' : '模块'}</dt>
              <dd>
                <code>{item.moduleId || '(unmapped)'}</code>
              </dd>
            </div>
          </dl>
        ) : null}
        <p className="unregistered-component-hint">
          <Wrench size={15} aria-hidden="true" />
          <span>
            {english
              ? 'Register the component key in the admin frontend or disable this menu record.'
              : '请在前端组件注册表中登记该组件键，或停用这条菜单记录。'}
          </span>
        </p>
      </div>
    </section>
  );
}
