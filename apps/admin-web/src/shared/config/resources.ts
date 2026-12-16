import { runResourceAction, updateResource } from '../../api';
import { ActiveContext } from '../../types';

export interface FieldConfig {
  key: string;
  label: string;
  required?: boolean;
  type?:
    | 'text'
    | 'email'
    | 'select'
    | 'textarea'
    | 'model-chain'
    | 'checkbox'
    | 'password'
    | 'date'
    | 'datetime-local';
  options?: Array<{ label: string; value: string }>;
  placeholder?: string;
  defaultValue?: string;
  readOnly?: boolean;
  help?: string;
  minLength?: number;
}

export interface ResourceActionConfig {
  label: string;
  tone?: 'danger' | 'primary';
  permission?: string;
  run(row: Record<string, unknown>, context?: ActiveContext): Promise<unknown>;
}

export interface ResourceConfig {
  endpoint: string;
  allowEdit?: boolean;
  createPermission?: string;
  editPermission?: string;
  columns?: string[];
  filters?: FieldConfig[];
  fields: FieldConfig[];
  createTitle: string;
  editTitle: string;
  transform?(values: Record<string, string>, mode: 'create' | 'edit'): Record<string, unknown>;
  actions?: ResourceActionConfig[];
}

export interface OperationsConfig {
  columns: string[];
  filters: FieldConfig[];
  statuses?: Record<string, string>;
}

export const statusOptions = [
  { label: '启用', value: 'active' },
  { label: '停用', value: 'disabled' },
  { label: '未启用', value: 'inactive' },
  { label: '归档', value: 'archived' },
];

export const tenantStatusOptions = [
  { label: '待审核', value: 'pending_review' },
  { label: '启用', value: 'active' },
  { label: '驳回', value: 'rejected' },
  { label: '停用', value: 'disabled' },
  { label: '逾期', value: 'overdue' },
  { label: '过期', value: 'expired' },
];

export const operationsConfigs: Record<string, OperationsConfig> = {
  '/admin/v1/orders': {
    columns: ['orderNo', 'tenantId', 'planId', 'amount', 'currency', 'status', 'paidAt', 'createdAt'],
    filters: [],
    statuses: { pending: '待支付', paid: '已支付', cancelled: '已取消', refunded: '已退款', failed: '失败' },
  },
  '/admin/v1/subscriptions': {
    columns: ['tenantId', 'planId', 'status', 'startAt', 'endAt', 'autoRenew', 'createdAt'],
    filters: [],
    statuses: { active: '生效中', trialing: '试用中', expired: '已到期', cancelled: '已取消', past_due: '已逾期' },
  },
  '/admin/v1/tasks': {
    columns: ['taskType', 'tenantId', 'status', 'createdAt', 'startedAt', 'finishedAt', 'errorMessage'],
    filters: [{ key: 'taskType', label: '任务类型', placeholder: '完整任务类型' }],
    statuses: { pending: '等待中', running: '运行中', succeeded: '已完成', failed: '失败', cancelled: '已取消' },
  },
  '/admin/v1/audit-logs': {
    columns: ['action', 'resource', 'resourceId', 'userId', 'tenantId', 'createdAt'],
    filters: [
      { key: 'action', label: '操作', placeholder: '完整操作标识' },
      { key: 'resource', label: '资源', placeholder: '完整资源标识' },
      { key: 'userId', label: '操作人 ID' },
      { key: 'from', label: '开始时间', type: 'datetime-local' },
      { key: 'to', label: '结束时间', type: 'datetime-local' },
    ],
  },
};

export const tenantOperationTabs = [
  {
    key: 'subscriptions',
    label: '订阅',
    endpoint: '/admin/v1/subscriptions',
    columns: ['planId', 'status', 'startAt', 'endAt', 'autoRenew', 'createdAt'],
  },
  {
    key: 'orders',
    label: '订单',
    endpoint: '/admin/v1/orders',
    columns: ['orderNo', 'planId', 'status', 'amount', 'currency', 'createdAt'],
  },
  {
    key: 'ledger',
    label: '用量流水',
    endpoint: '/admin/v1/usage/ledger',
    columns: ['featureKey', 'metric', 'quantity', 'costAmount', 'chargeAmount', 'occurredAt'],
  },
  {
    key: 'quotas',
    label: '额度',
    endpoint: '/admin/v1/usage/quotas',
    columns: ['featureKey', 'metric', 'limit', 'used', 'periodStart', 'periodEnd'],
  },
  {
    key: 'audit',
    label: '审计',
    endpoint: '/admin/v1/audit-logs',
    columns: ['action', 'resource', 'userId', 'createdAt'],
  },
] as const;

function createStatusToggleActions(
  baseEndpoint: string,
  disableLabel = '停用',
  permission?: string,
): ResourceActionConfig[] {
  return [
    {
      label: disableLabel,
      tone: 'danger',
      permission,
      run: (row, context) => updateResource(`${baseEndpoint}/${String(row.id)}`, { status: 'disabled' }, context),
    },
    {
      label: '启用',
      tone: 'primary',
      permission,
      run: (row, context) => updateResource(`${baseEndpoint}/${String(row.id)}`, { status: 'active' }, context),
    },
  ];
}

export const resourceConfigs: Record<string, ResourceConfig> = {
  '/admin/v1/apps': {
    endpoint: '/admin/v1/apps',
    createPermission: 'app.create',
    editPermission: 'app.update',
    columns: ['name', 'appKey', 'appType', 'domain', 'status', 'createdAt'],
    filters: [
      { key: 'q', label: '搜索', placeholder: '应用名称 / 标识 / 域名' },
      { key: 'appType', label: '应用类型', placeholder: 'saas' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
    ],
    createTitle: '新建应用',
    editTitle: '编辑应用',
    fields: [
      { key: 'name', label: '应用名称', required: true },
      { key: 'appKey', label: '应用标识', required: true, placeholder: 'lowercase_key' },
      { key: 'appType', label: '应用类型', required: true, placeholder: 'saas' },
      { key: 'domain', label: '域名' },
      { key: 'defaultPlanId', label: '默认套餐 ID' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
      { key: 'configText', label: '应用配置 JSON', type: 'textarea', placeholder: '{"theme":"default"}' },
    ],
    transform(values) {
      return {
        name: values.name,
        appKey: values.appKey,
        appType: values.appType,
        domain: values.domain || undefined,
        defaultPlanId: values.defaultPlanId || undefined,
        status: values.status || undefined,
        config: values.configText ? JSON.parse(values.configText) : undefined,
      };
    },
    actions: [
      {
        label: '禁用',
        tone: 'danger',
        permission: 'app.update',
        run: (row, context) => runResourceAction(`/admin/v1/apps/${String(row.id)}/disable`, context),
      },
    ],
  },
  '/admin/v1/tenants': {
    endpoint: '/admin/v1/tenants',
    createPermission: 'tenant.create',
    editPermission: 'tenant.update',
    columns: ['name', 'appId', 'tenantType', 'contactName', 'email', 'industry', 'region', 'status', 'createdAt'],
    filters: [
      { key: 'appId', label: '应用 ID' },
      { key: 'status', label: '状态', type: 'select', options: tenantStatusOptions },
    ],
    createTitle: '新建租户',
    editTitle: '编辑租户',
    fields: [
      { key: 'appId', label: '应用 ID', required: true },
      { key: 'name', label: '租户名称', required: true },
      { key: 'tenantType', label: '租户类型', placeholder: 'customer' },
      { key: 'contactName', label: '联系人' },
      { key: 'phone', label: '联系电话' },
      { key: 'email', label: '联系邮箱', type: 'email' },
      { key: 'industry', label: '行业' },
      { key: 'region', label: '地区' },
      { key: 'source', label: '来源' },
      { key: 'status', label: '状态', type: 'select', options: tenantStatusOptions },
      { key: 'initializeRoles', label: '初始化租户角色', type: 'checkbox', defaultValue: 'true' },
      { key: 'ownerEmail', label: '负责人邮箱（选填）', type: 'email' },
      { key: 'ownerDisplayName', label: '负责人姓名' },
      {
        key: 'ownerPassword',
        label: '负责人初始密码',
        type: 'password',
        minLength: 8,
        help: '新账号须填写至少 8 个字符。关联已有账号时留空。',
      },
      { key: 'remark', label: '备注', type: 'textarea' },
    ],
    transform(values, mode) {
      const payload: Record<string, unknown> = {
        name: values.name,
        tenantType: values.tenantType || undefined,
        contactName: values.contactName || undefined,
        phone: values.phone || undefined,
        email: values.email || undefined,
        industry: values.industry || undefined,
        region: values.region || undefined,
        source: values.source || undefined,
        status: values.status || undefined,
        remark: values.remark || undefined,
      };
      if (mode === 'create') {
        payload.appId = values.appId.trim();
        payload.initializeRoles = values.initializeRoles === 'true';
        if (values.ownerEmail || values.ownerDisplayName || values.ownerPassword) {
          if (!values.ownerEmail?.trim()) throw new Error('请填写负责人邮箱');
          if (!payload.initializeRoles) throw new Error('指定负责人时须初始化租户角色');
          payload.owner = {
            email: values.ownerEmail.trim(),
            displayName: values.ownerDisplayName || undefined,
            password: values.ownerPassword || undefined,
          };
        }
      }
      return payload;
    },
    actions: [
      {
        label: '审核通过',
        tone: 'primary',
        permission: 'tenant.update',
        run: (row, context) => runResourceAction(`/admin/v1/tenants/${String(row.id)}/approve`, context),
      },
      {
        label: '初始化角色',
        tone: 'primary',
        permission: 'permission.role.create',
        run: (row, context) => runResourceAction(`/admin/v1/tenants/${String(row.id)}/initialize-roles`, context),
      },
      {
        label: '禁用',
        tone: 'danger',
        permission: 'tenant.update',
        run: (row, context) => runResourceAction(`/admin/v1/tenants/${String(row.id)}/disable`, context),
      },
    ],
  },
  '/admin/v1/users': {
    endpoint: '/admin/v1/users',
    createPermission: 'identity.user.create',
    editPermission: 'identity.user.update',
    columns: ['email', 'displayName', 'phone', 'status', 'lastLoginAt', 'createdAt'],
    filters: [
      { key: 'q', label: '搜索', placeholder: '邮箱 / 姓名 / 手机号' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
    ],
    createTitle: '新建用户',
    editTitle: '编辑用户',
    fields: [
      { key: 'email', label: '邮箱', required: true },
      { key: 'phone', label: '手机号' },
      { key: 'displayName', label: '显示名' },
      { key: 'password', label: '密码', type: 'password', placeholder: '编辑时留空则不修改' },
      { key: 'avatarUrl', label: '头像 URL' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
    ],
    transform(values, mode) {
      return {
        email: values.email || undefined,
        phone: values.phone || undefined,
        displayName: values.displayName || undefined,
        password: mode === 'create' || values.password ? values.password || undefined : undefined,
        avatarUrl: values.avatarUrl || undefined,
        status: values.status || undefined,
      };
    },
    actions: createStatusToggleActions(
      '/admin/v1/users',
      '禁用',
      'identity.user.update',
    ),
  },
  '/admin/v1/permission/roles': {
    endpoint: '/admin/v1/permission/roles',
    createPermission: 'permission.role.create',
    editPermission: 'permission.role.update',
    columns: ['name', 'roleKey', 'dataScope', 'isBuiltin', 'status', 'createdAt'],
    filters: [{ key: 'status', label: '状态', type: 'select', options: statusOptions }],
    createTitle: '新建角色',
    editTitle: '编辑角色',
    fields: [
      { key: 'roleKey', label: '角色标识', required: true },
      { key: 'name', label: '角色名称', required: true },
      { key: 'description', label: '描述', type: 'textarea' },
    ],
  },
  '/admin/v1/permission/permissions': {
    endpoint: '/admin/v1/permission/permissions',
    allowEdit: false,
    createPermission: 'permission.permission.create',
    columns: ['name', 'permissionKey', 'module', 'action', 'status', 'createdAt'],
    filters: [
      { key: 'module', label: '模块' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
    ],
    createTitle: '新建权限',
    editTitle: '权限详情',
    fields: [
      { key: 'permissionKey', label: '权限标识', required: true },
      { key: 'name', label: '权限名称', required: true },
      { key: 'module', label: '模块', required: true },
      { key: 'action', label: '动作', required: true },
      { key: 'description', label: '描述' },
    ],
  },
  '/admin/v1/system/dict-items': {
    endpoint: '/admin/v1/system/dict-items',
    allowEdit: false,
    createPermission: 'system.dict.create',
    columns: ['dictKey', 'itemKey', 'label', 'value', 'status', 'sortOrder'],
    filters: [
      { key: 'dictKey', label: '字典标识' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
    ],
    createTitle: '新增字典项',
    editTitle: '字典项详情',
    fields: [
      { key: 'dictKey', label: '字典标识', required: true },
      { key: 'itemKey', label: '项目标识', required: true },
      { key: 'label', label: '显示名称', required: true },
      { key: 'value', label: '项目值', required: true },
    ],
  },
  '/admin/v1/plans': {
    endpoint: '/admin/v1/plans',
    createPermission: 'billing.plan.create',
    editPermission: 'billing.plan.update',
    columns: ['name', 'appId', 'priceMonthly', 'priceYearly', 'isPublic', 'isRecommended', 'status', 'createdAt'],
    filters: [
      { key: 'appId', label: '应用 ID' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
    ],
    createTitle: '新建套餐',
    editTitle: '编辑套餐',
    fields: [
      { key: 'appId', label: '应用 ID', required: true },
      { key: 'name', label: '套餐名称', required: true },
      { key: 'description', label: '描述', type: 'textarea' },
      { key: 'priceMonthly', label: '月付价格', placeholder: '0' },
      { key: 'priceYearly', label: '年付价格', placeholder: '0' },
      { key: 'isPublic', label: '公开展示', type: 'checkbox', defaultValue: 'true' },
      { key: 'isRecommended', label: '推荐套餐', type: 'checkbox' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
    ],
    transform(values) {
      return {
        appId: values.appId,
        name: values.name,
        description: values.description || undefined,
        priceMonthly: values.priceMonthly ? Number(values.priceMonthly) : undefined,
        priceYearly: values.priceYearly ? Number(values.priceYearly) : undefined,
        isPublic: values.isPublic === 'true',
        isRecommended: values.isRecommended === 'true',
        status: values.status || undefined,
      };
    },
    actions: createStatusToggleActions(
      '/admin/v1/plans',
      '停用',
      'billing.plan.update',
    ),
  },
  '/admin/v1/features': {
    endpoint: '/admin/v1/features',
    createPermission: 'billing.feature.create',
    editPermission: 'billing.feature.update',
    columns: ['featureKey', 'name', 'module', 'isMetered', 'status', 'createdAt'],
    filters: [
      { key: 'module', label: '模块' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
    ],
    createTitle: '新建功能项',
    editTitle: '编辑功能项',
    fields: [
      { key: 'featureKey', label: '功能标识', required: true, placeholder: 'api_calls' },
      { key: 'name', label: '功能名称', required: true },
      { key: 'module', label: '所属模块', required: true, placeholder: 'billing' },
      { key: 'description', label: '描述', type: 'textarea' },
      { key: 'isMetered', label: '按量计量', type: 'checkbox' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
    ],
    transform(values) {
      return {
        featureKey: values.featureKey,
        name: values.name,
        module: values.module,
        description: values.description || undefined,
        isMetered: values.isMetered === 'true',
        status: values.status || undefined,
      };
    },
    actions: createStatusToggleActions(
      '/admin/v1/features',
      '停用',
      'billing.feature.update',
    ),
  },
  '/admin/v1/ai/providers': {
    endpoint: '/admin/v1/ai/providers',
    createPermission: 'ai.provider.create',
    editPermission: 'ai.provider.update',
    columns: ['providerKey', 'name', 'baseUrl', 'secretRef', 'status', 'createdAt'],
    filters: [{ key: 'status', label: '状态', type: 'select', options: statusOptions }],
    createTitle: '新建 AI 提供商',
    editTitle: '编辑 AI 提供商',
    fields: [
      { key: 'providerKey', label: '提供商标识', required: true, placeholder: 'deepseek' },
      { key: 'name', label: '提供商名称', required: true },
      { key: 'baseUrl', label: 'Base URL', placeholder: 'https://api.deepseek.com' },
      { key: 'secretRef', label: '密钥引用', placeholder: 'secret://ai/deepseek' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
      { key: 'configText', label: '配置 JSON', type: 'textarea', placeholder: '{"compatible":"openai"}' },
    ],
    transform(values) {
      return {
        providerKey: values.providerKey,
        name: values.name,
        baseUrl: values.baseUrl || undefined,
        secretRef: values.secretRef || undefined,
        status: values.status || undefined,
        config: values.configText ? JSON.parse(values.configText) : undefined,
      };
    },
    actions: createStatusToggleActions(
      '/admin/v1/ai/providers',
      '停用',
      'ai.provider.update',
    ),
  },
  '/admin/v1/ai/models': {
    endpoint: '/admin/v1/ai/models',
    createPermission: 'ai.model.create',
    editPermission: 'ai.model.update',
    columns: ['modelKey', 'name', 'providerId', 'modality', 'inputTokenPrice', 'outputTokenPrice', 'status', 'createdAt'],
    filters: [
      { key: 'providerId', label: '提供商 ID' },
      { key: 'modality', label: '模态', placeholder: 'text' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
    ],
    createTitle: '新建 AI 模型',
    editTitle: '编辑 AI 模型',
    fields: [
      { key: 'providerId', label: '提供商', required: true },
      { key: 'modelKey', label: '模型标识', required: true, placeholder: 'deepseek-chat' },
      { key: 'name', label: '模型名称', required: true },
      { key: 'modality', label: '模态', placeholder: 'text' },
      { key: 'inputTokenPrice', label: '输入 token 单价', placeholder: '0' },
      { key: 'outputTokenPrice', label: '输出 token 单价', placeholder: '0' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
      { key: 'configText', label: '配置 JSON', type: 'textarea', placeholder: '{"maxTokens":8192}' },
    ],
    transform(values) {
      return {
        providerId: values.providerId,
        modelKey: values.modelKey,
        name: values.name,
        modality: values.modality || undefined,
        inputTokenPrice: values.inputTokenPrice ? Number(values.inputTokenPrice) : undefined,
        outputTokenPrice: values.outputTokenPrice ? Number(values.outputTokenPrice) : undefined,
        status: values.status || undefined,
        config: values.configText ? JSON.parse(values.configText) : undefined,
      };
    },
    actions: createStatusToggleActions(
      '/admin/v1/ai/models',
      '停用',
      'ai.model.update',
    ),
  },
  '/admin/v1/ai/routes': {
    endpoint: '/admin/v1/ai/routes',
    createPermission: 'ai.route.create',
    editPermission: 'ai.route.update',
    columns: ['routeKey', 'appId', 'tenantId', 'primaryModelId', 'fallbackModelIds', 'status', 'updatedAt'],
    filters: [
      { key: 'appId', label: '应用 ID' },
      { key: 'tenantId', label: '租户 ID' },
      { key: 'routeKey', label: '路由标识' },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
    ],
    createTitle: '新建模型路由',
    editTitle: '编辑模型路由',
    fields: [
      { key: 'appId', label: '应用 ID' },
      { key: 'tenantId', label: '租户 ID' },
      { key: 'routeKey', label: '路由标识', required: true, placeholder: 'chat' },
      { key: 'primaryModelId', label: '主模型', required: true },
      {
        key: 'fallbackModelIds',
        label: '模型回退链',
        type: 'model-chain',
        help: '按从上到下的顺序回退，主模型不可用时依次尝试。',
      },
      { key: 'status', label: '状态', type: 'select', options: statusOptions },
      { key: 'configText', label: '配置 JSON', type: 'textarea', placeholder: '{"temperature":0.7}' },
    ],
    transform(values) {
      const config: Record<string, unknown> = {};
      if (values.configText?.trim()) {
        const parsed: unknown = JSON.parse(values.configText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new SyntaxError('CONFIG_JSON_OBJECT_REQUIRED');
        }
        Object.assign(config, parsed);
      }
      const rawFallbackModelIds: unknown = values.fallbackModelIds?.trim()
        ? JSON.parse(values.fallbackModelIds)
        : [];
      const primaryModelId = values.primaryModelId?.trim() ?? '';
      const fallbackModelIds = Array.isArray(rawFallbackModelIds)
        ? rawFallbackModelIds
            .filter((value): value is string => typeof value === 'string')
            .map((value) => value.trim())
            .filter(
              (value, index, all) =>
                value !== '' &&
                value !== primaryModelId &&
                all.indexOf(value) === index,
            )
        : [];
      delete config.fallbackModelIds;
      return {
        appId: values.appId || undefined,
        tenantId: values.tenantId || undefined,
        routeKey: values.routeKey,
        primaryModelId,
        fallbackModelIds,
        status: values.status || undefined,
        config,
      };
    },
    actions: createStatusToggleActions(
      '/admin/v1/ai/routes',
      '停用',
      'ai.route.update',
    ),
  },
  '/admin/v1/system/settings': {
    endpoint: '/admin/v1/system/settings',
    createPermission: 'system.setting.update',
    editPermission: 'system.setting.update',
    columns: ['key', 'scope', 'appId', 'tenantId', 'value', 'updatedAt'],
    filters: [
      { key: 'key', label: '配置键' },
      { key: 'scope', label: '作用域' },
    ],
    createTitle: '保存设置',
    editTitle: '编辑设置',
    fields: [
      { key: 'key', label: '配置键', required: true },
      { key: 'scope', label: '作用域', placeholder: 'system' },
      { key: 'valueText', label: 'JSON 值', required: true, type: 'textarea', placeholder: '{"enabled":true}' },
    ],
    transform(values) {
      return {
        key: values.key,
        scope: values.scope || 'system',
        value: values.valueText ? JSON.parse(values.valueText) : {},
      };
    },
  },
};
