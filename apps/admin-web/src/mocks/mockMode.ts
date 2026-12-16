export type MockRoleKey =
  | 'platform_super_admin'
  | 'platform_operator'
  | 'platform_finance';

export interface MockRoleOption {
  roleKey: MockRoleKey;
  label: string;
  email: string;
  description: string;
}

export const MOCK_TOKEN_PREFIX = 'mock:';

export const MOCK_ROLE_OPTIONS: MockRoleOption[] = [
  {
    roleKey: 'platform_super_admin',
    label: '平台超级管理员',
    email: 'super@openmole.demo',
    description: '查看全部模块并体验策略、备份与平台治理页面。',
  },
  {
    roleKey: 'platform_operator',
    label: '平台运营',
    email: 'operator@openmole.demo',
    description: '体验租户、AI、知识库、工作流和运营工作台。',
  },
  {
    roleKey: 'platform_finance',
    label: '平台财务',
    email: 'finance@openmole.demo',
    description: '聚焦财务总览、钱包、订单、订阅与支付渠道。',
  },
];

export function isMockModeEnabled(
  dev: boolean,
  production: boolean,
  flag: unknown,
) {
  return dev && !production && String(flag ?? '').toLowerCase() === 'true';
}

export function isMockToken(token?: string | null) {
  return Boolean(token?.startsWith(MOCK_TOKEN_PREFIX));
}
