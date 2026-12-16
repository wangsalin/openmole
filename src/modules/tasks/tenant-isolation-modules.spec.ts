import assert from "node:assert/strict";
import { ForbiddenException } from "@nestjs/common";
import { test } from "node:test";
import { TenantContext } from "../../common/types/authenticated-request";
import { AiCenterService } from "../ai-center/ai-center.service";
import { AppsService } from "../app-center/apps.service";
import { AuditService } from "../audit/audit.service";
import { BillingService } from "../billing/billing.service";
import { DashboardService } from "../dashboard/dashboard.service";
import { UsersService } from "../identity/users.service";
import { UsageService } from "../usage/usage.service";
import { TasksService } from "./tasks.service";

const tenantCtx: TenantContext = {
  appId: "app-1",
  tenantId: "tenant-1",
  userId: "user-1",
  isPlatform: false,
  isAppScope: false,
  roleIds: ["role-1"],
};

const superAdminCtx: TenantContext = {
  appId: "app-1",
  tenantId: null,
  userId: "sa-1",
  isPlatform: true,
  isSuperAdmin: true,
  isAppScope: false,
  roleIds: ["role-sa"],
};

const platformOperatorCtx: TenantContext = {
  appId: "app-1",
  tenantId: null,
  userId: "operator-1",
  isPlatform: true,
  isSuperAdmin: false,
  isAppScope: false,
  roleIds: ["role-operator"],
};

test("TasksService, AuditService, and DashboardService clamp query scope to tenantContext", async () => {
  const captured: Record<string, unknown> = {};
  const prisma = {
    task: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        captured.tasks = args.where;
        return [];
      },
      count: async (args: { where: Record<string, unknown> }) => {
        captured.dashTasks = args.where;
        return 1;
      },
    },
    auditLog: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        captured.audit = args.where;
        return [];
      },
      count: async () => 0,
    },
    tenant: {
      count: async (args: { where: Record<string, unknown> }) => {
        captured.dashTenant = args.where;
        return 1;
      },
    },
    order: {
      count: async (args: { where: Record<string, unknown> }) => {
        captured.dashOrders = args.where;
        return 2;
      },
      findMany: async () => [],
    },
    aiCallLog: {
      count: async (args: { where: Record<string, unknown> }) => {
        captured.dashAi = args.where;
        return 3;
      },
      findMany: async () => [],
    },
    workflow: {
      findMany: async () => [],
    },
  };

  const tasks = new TasksService(prisma as never);
  const audit = new AuditService(prisma as never);
  const dashboard = new DashboardService(prisma as never);

  await tasks.list({ appId: "app-2", tenantId: "tenant-2" }, tenantCtx);
  assert.deepEqual(captured.tasks, { appId: "app-1", tenantId: "tenant-1" });
  await assert.rejects(
    () => tasks.list({ appId: "app-2", tenantId: "tenant-2" }),
    ForbiddenException,
  );

  await audit.list({ appId: "app-2", tenantId: "tenant-2" }, tenantCtx);
  assert.deepEqual(captured.audit, { appId: "app-1", tenantId: "tenant-1" });
  await assert.rejects(
    () => audit.list({ appId: "app-2", tenantId: "tenant-2" }),
    ForbiddenException,
  );

  await dashboard.summary({ appId: "app-2", tenantId: "tenant-2" }, tenantCtx);
  assert.deepEqual(captured.dashTenant, { appId: "app-1", id: "tenant-1" });
  assert.deepEqual(captured.dashOrders, {
    appId: "app-1",
    tenantId: "tenant-1",
  });
  assert.deepEqual(captured.dashAi, { appId: "app-1", tenantId: "tenant-1" });
  assert.deepEqual(captured.dashTasks, {
    appId: "app-1",
    tenantId: "tenant-1",
  });
  await assert.rejects(
    () => dashboard.summary({ appId: "app-2", tenantId: "tenant-2" }),
    ForbiddenException,
  );
});

test("AiCenterService blocks cross-tenant prompts/routes and derives scope from tenantContext", async () => {
  const captured: Record<string, unknown> = {};
  const prompts = [
    {
      id: "pr-1",
      appId: "app-1",
      tenantId: "tenant-1",
      promptKey: "k1",
      currentVersion: 1,
    },
    {
      id: "pr-2",
      appId: "app-1",
      tenantId: "tenant-2",
      promptKey: "k2",
      currentVersion: 1,
    },
  ];
  const routes = [
    {
      id: "rt-1",
      appId: "app-1",
      tenantId: "tenant-1",
      primaryModelId: "m1",
      fallbackModelId: null,
      status: "active",
    },
    {
      id: "rt-2",
      appId: "app-1",
      tenantId: "tenant-2",
      primaryModelId: "m1",
      fallbackModelId: null,
      status: "active",
    },
  ];
  const prisma = {
    app: {
      findUnique: async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        status: "active",
      }),
    },
    tenant: {
      findUnique: async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        appId: "app-1",
        status: "active",
      }),
    },
    prompt: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        captured.promptsWhere = args.where;
        return prompts.filter(
          (p) =>
            p.appId === args.where.appId && p.tenantId === args.where.tenantId,
        );
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        prompts.find((p) => p.id === where.id) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => data,
    },
    promptVersion: {
      findMany: async () => [],
      findUnique: async () => ({ id: "pv-1" }),
    },
    aiModelRoute: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        routes.find((r) => r.id === where.id) ?? null,
    },
  };
  const ai = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const listResult = await ai.prompts(
    { appId: "app-2", tenantId: "tenant-2" },
    tenantCtx,
  );
  assert.deepEqual(captured.promptsWhere, {
    appId: "app-1",
    tenantId: "tenant-1",
  });
  assert.deepEqual(listResult, [prompts[0]]);
  await assert.rejects(
    () => ai.prompts({ appId: "app-1", tenantId: "tenant-2" }),
    ForbiddenException,
  );

  const createdPrompt = await ai.createPrompt(
    { appId: "app-2", tenantId: "tenant-2", promptKey: "hello", name: "Hello" },
    tenantCtx,
  );
  assert.equal(createdPrompt.appId, "app-1");
  assert.equal(createdPrompt.tenantId, "tenant-1");
  await assert.rejects(
    () =>
      ai.createPrompt({
        appId: "app-2",
        tenantId: "tenant-2",
        promptKey: "x",
        name: "X",
      }),
    ForbiddenException,
  );

  await assert.rejects(
    () => ai.promptVersions("pr-2", tenantCtx),
    ForbiddenException,
  );
  await assert.rejects(() => ai.promptVersions("pr-1"), ForbiddenException);
  await assert.rejects(
    () => ai.updateRoute("rt-2", { status: "disabled" }, tenantCtx),
    ForbiddenException,
  );
});

test("UsersService enforces tenant scope and prevents non-super-admin modification of platform or multi-tenant users", async () => {
  const memberships = [
    {
      userId: "u-t1",
      appId: "app-1",
      tenantId: "tenant-1",
      roleId: "r-t1",
      status: "active",
    },
    {
      userId: "u-t2",
      appId: "app-1",
      tenantId: "tenant-2",
      roleId: "r-t2",
      status: "active",
    },
    {
      userId: "u-shared",
      appId: "app-1",
      tenantId: "tenant-1",
      roleId: "r-t1",
      status: "active",
    },
    {
      userId: "u-shared",
      appId: "app-1",
      tenantId: null,
      roleId: "r-sa",
      status: "active",
    },
  ];
  const roles = [
    { id: "r-t1", dataScope: "tenant", roleKey: "tenant_member" },
    { id: "r-t2", dataScope: "tenant", roleKey: "tenant_member" },
    { id: "r-sa", dataScope: "platform", roleKey: "platform_super_admin" },
  ];
  const users = [
    { id: "u-t1", email: "t1@example.com", status: "active" },
    { id: "u-t2", email: "t2@example.com", status: "active" },
    { id: "u-shared", email: "shared@example.com", status: "active" },
  ];
  const prisma = {
    tenantMembership: {
      findMany: async ({
        where,
      }: {
        where: {
          appId?: string;
          tenantId?: string;
          userId?: string;
          status?: string;
        };
      }) =>
        memberships.filter(
          (m) =>
            (!where.appId || m.appId === where.appId) &&
            (!where.tenantId || m.tenantId === where.tenantId) &&
            (!where.userId || m.userId === where.userId) &&
            (!where.status || m.status === where.status),
        ),
      findFirst: async ({
        where,
      }: {
        where: {
          userId: string;
          appId: string;
          tenantId?: string;
          status?: string;
        };
      }) =>
        memberships.find(
          (m) =>
            m.userId === where.userId &&
            m.appId === where.appId &&
            (!where.tenantId || m.tenantId === where.tenantId) &&
            (!where.status || m.status === where.status),
        ) ?? null,
    },
    role: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        roles.filter((r) => where.id.in.includes(r.id)),
    },
    user: {
      findMany: async ({ where }: { where: { id?: { in: string[] } } }) =>
        users.filter((u) => !where.id || where.id.in.includes(u.id)),
      count: async ({
        where,
      }: {
        where: { id?: { in: string[] }; deletedAt?: null | { not: null } };
      }) => {
        if (
          where.deletedAt &&
          typeof where.deletedAt === "object" &&
          where.deletedAt.not === null
        ) {
          return 0;
        }
        return users.filter((u) => !where.id || where.id.in.includes(u.id))
          .length;
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        users.find((u) => u.id === where.id) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: "u-created",
        ...data,
      }),
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => ({
        id: where.id,
        ...data,
      }),
    },
  };
  const service = new UsersService(prisma as never);

  await assert.rejects(
    () =>
      service.create({ email: "a@b.com", password: "Password123!" }, tenantCtx),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.list({}, { ...tenantCtx, tenantId: null }),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.get("u-t2", tenantCtx),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      service.update("u-shared", { password: "HackedPassword1!" }, tenantCtx),
    ForbiddenException,
  );

  const updated = await service.update(
    "u-t1",
    { displayName: "Renamed" },
    tenantCtx,
  );
  assert.equal(updated.id, "u-t1");
  const saUpdated = await service.update(
    "u-shared",
    { displayName: "Platform Updated" },
    superAdminCtx,
  );
  assert.equal(saUpdated.id, "u-shared");

  const platformUsers = await service.list({}, platformOperatorCtx);
  assert.deepEqual(
    platformUsers.items.map(({ id }) => id),
    ["u-t1", "u-t2", "u-shared"],
  );
  const platformUpdated = await service.update(
    "u-t1",
    { displayName: "Operator Updated" },
    platformOperatorCtx,
  );
  assert.equal(platformUpdated.id, "u-t1");
  const platformCreated = await service.create(
    { email: "operator-created@example.com", password: "Password123!" },
    platformOperatorCtx,
  );
  assert.equal(platformCreated.id, "u-created");
  await assert.rejects(
    () =>
      service.update(
        "u-shared",
        { displayName: "Escalation" },
        platformOperatorCtx,
      ),
    ForbiddenException,
  );
});

test("AppsService, BillingService, and UsageService enforce tenant/platform boundaries and session revocation", async () => {
  let authVersionBump = 0;
  const appsPrisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        app: {
          findUniqueOrThrow: async () => ({ status: "active" }),
          update: async ({ data }: { data: { status?: string } }) => ({
            id: "app-1",
            status: data.status ?? "active",
          }),
        },
        tenantMembership: {
          findMany: async () => [{ userId: "u1" }, { userId: "u2" }],
        },
        user: {
          updateMany: async ({
            data,
          }: {
            data: { authVersion: { increment: number } };
          }) => {
            authVersionBump += data.authVersion.increment;
            return { count: 2 };
          },
        },
      }),
  };
  const appsService = new AppsService(appsPrisma as never);
  assert.throws(
    () =>
      appsService.create(
        { name: "X", appKey: "x", appType: "saas" },
        tenantCtx,
      ),
    ForbiddenException,
  );
  await assert.rejects(
    () => appsService.get("app-2", tenantCtx),
    ForbiddenException,
  );
  await appsService.update("app-1", { status: "inactive" }, superAdminCtx);
  assert.equal(authVersionBump, 1);

  const billingPrisma = {
    tenant: { findUnique: async () => ({ id: "tenant-2", appId: "app-1" }) },
  };
  const billingService = new BillingService(
    billingPrisma as never,
    {} as never,
    { get: () => undefined } as never,
  );
  await assert.rejects(
    () =>
      billingService.openSubscription(
        { tenantId: "tenant-2", planId: "plan-1" },
        tenantCtx,
      ),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      billingService.openSubscription({
        tenantId: "tenant-2",
        planId: "plan-1",
      }),
    ForbiddenException,
  );

  const usagePrisma = {
    tenant: { findUnique: async () => ({ id: "tenant-2", appId: "app-1" }) },
  };
  const usageService = new UsageService(usagePrisma as never);
  await assert.rejects(
    () =>
      usageService.checkEntitlement(
        { tenantId: "tenant-2", featureKey: "ai_text_generate" },
        tenantCtx,
      ),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      usageService.checkEntitlement(
        { tenantId: "tenant-2", featureKey: "ai_text_generate" },
        { ...tenantCtx, tenantId: null },
      ),
    ForbiddenException,
  );
});
