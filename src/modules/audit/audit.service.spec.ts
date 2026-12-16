import assert from "node:assert/strict";
import { test } from "node:test";
import { REQUIRED_PERMISSIONS_KEY } from "../../common/decorators/require-permissions.decorator";
import { TenantContext } from "../../common/types/authenticated-request";
import { AuditController } from "./audit.controller";
import { AuditService } from "./audit.service";

const superAdminContext: TenantContext = {
  appId: "app-a",
  tenantId: null,
  userId: "user-a",
  isPlatform: true,
  isSuperAdmin: true,
  roleIds: ["role-a"],
};

test("audit list recursively sanitizes snapshots while preserving safe fields", async () => {
  const service = new AuditService({
    auditLog: {
      findMany: async () => [
        {
          id: "audit-a",
          action: "tenant.update",
          before: {
            name: "Previous",
            Password: "plain-password",
          },
          after: {
            name: "Current",
            nested: {
              renderedPrompt: "private prompt",
              status: "active",
            },
          },
        },
      ],
      count: async () => 1,
    },
  } as never);

  const { items, total, hasMore } = await service.list({}, superAdminContext);
  const [record] = items;

  assert.deepEqual(record.before, { name: "Previous" });
  assert.deepEqual(record.after, {
    name: "Current",
    nested: { status: "active" },
  });
  assert.equal(total, 1);
  assert.equal(hasMore, false);
});

test("audit export clamps tenant scope, sanitizes snapshots, and neutralizes CSV formulas", async () => {
  let findManyArgs: Record<string, unknown> | undefined;
  const service = new AuditService({
    auditLog: {
      findMany: async (args: Record<string, unknown>) => {
        findManyArgs = args;
        return [
          {
            id: "audit-1",
            appId: "app-a",
            tenantId: "tenant-a",
            userId: "user-a",
            action: "=HYPERLINK(\"https://evil.example\",\"open\")",
            resource: "tenant",
            resourceId: "tenant-a",
            ip: "127.0.0.1",
            userAgent: "@SUM(1,1)",
            before: {
              name: "Before",
              password: "plain-password",
            },
            after: {
              name: "After",
              nested: {
                clientSecret: "hidden-secret",
                status: "active",
              },
            },
            createdAt: new Date("2026-12-15T01:02:03.000Z"),
          },
          {
            id: "audit-2",
            appId: "app-a",
            tenantId: "tenant-a",
            userId: "user-a",
            action: "tenant.update",
            resource: "tenant",
            resourceId: "tenant-a",
            createdAt: new Date("2026-12-15T01:02:04.000Z"),
          },
        ];
      },
    },
  } as never);

  const result = await service.exportCsv(
    {
      appId: "app-b",
      tenantId: "tenant-b",
      action: "tenant.update",
      limit: 1,
      sortBy: "createdAt",
      sortOrder: "asc",
    },
    {
      appId: "app-a",
      tenantId: "tenant-a",
      userId: "user-a",
      isPlatform: false,
      roleIds: ["role-a"],
    },
  );

  assert.equal(findManyArgs?.take, 2);
  assert.deepEqual(findManyArgs?.where, {
    appId: "app-a",
    tenantId: "tenant-a",
    action: "tenant.update",
  });
  assert.equal(result.rowCount, 1);
  assert.equal(result.truncated, true);
  assert.match(result.csv, /"action","resource"/);
  assert.match(result.csv, /"'=HYPERLINK\(""https:\/\/evil\.example"",""open""\)"/);
  assert.match(result.csv, /"'@SUM\(1,1\)"/);
  assert.match(result.csv, /"Before"/);
  assert.match(result.csv, /""status"":""active""/);
  assert.doesNotMatch(result.csv, /plain-password|hidden-secret|clientSecret/);
});

test("audit export route requires the audit read permission", () => {
  assert.deepEqual(
    Reflect.getMetadata(
      REQUIRED_PERMISSIONS_KEY,
      AuditController.prototype.exportCsv,
    ),
    ["system.audit.read"],
  );
});
