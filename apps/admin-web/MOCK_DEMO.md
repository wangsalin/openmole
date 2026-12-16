# 零后端 Mock 演示模式

该模式只用于前端开发、评审和视觉回归，不连接 API、数据库、Redis 或对象存储。

## 启动

在仓库根目录执行：

```powershell
$env:VITE_OPENMOLE_MOCK='true'
npm run admin:dev
```

打开 `http://127.0.0.1:5173/`，登录页会显示三个演示角色：

- 平台超级管理员：完整菜单、备份、认证策略和对象存储等页面。
- 平台运营：租户、AI、知识库、工作流和日常运营页面。
- 平台财务：财务总览、钱包、定价、订单、订阅与支付渠道。

演示邮箱和任意非空密码均可登录。登录页会预填对应演示账号。

## 覆盖范围

Mock 数据覆盖登录、上下文切换、动态菜单、Dashboard、租户、钱包、套餐与点数定价、AI Monitor、RAG、Workflow Studio、备份与恢复，并为其他管理页面提供安全的只读空数据。

以下写操作使用浏览器内存，刷新后恢复初始数据：

- 上下文切换与通知已读状态
- RAG 配置保存与召回测试
- 钱包调账
- 套餐与点数定价
- 备份策略、手动备份、校验与演练记录
- 支付渠道自检

未覆盖的写操作返回 `MOCK_WRITE_DISABLED`，界面会明确显示“演示模式未连接后端”。

## 隔离与安全边界

- 只有 `import.meta.env.DEV === true`、`PROD === false` 且 `VITE_OPENMOLE_MOCK=true` 时才会启用。
- 生产构建始终关闭 Mock，即使构建环境设置了该变量。
- Mock Token 带 `mock:` 前缀。切换到真实 API 模式时会被自动清除，真实 Token 也不会进入 Mock 模式。
- Mock 请求在 `fetch` 之前被拦截，不会访问后端。
- 该模式不提供真实认证、授权、计费、支付、备份或数据持久化保证，不得用于生产验收。

## 测试

前端单元测试：

```powershell
node --import tsx --test apps/admin-web/src/mocks/mockApi.spec.ts
```

独立 Playwright Smoke 会自动启动 Mock Vite 服务：

```powershell
npm run test:mock-e2e -w apps/admin-web
```
