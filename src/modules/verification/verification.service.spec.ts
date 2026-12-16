import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { TenantContext } from '../../common/types/authenticated-request';
import { VerificationService } from './verification.service';

const platformContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  userId: 'platform-user',
  isPlatform: true,
  roleIds: ['platform-role'],
};
const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'tenant-user',
  isPlatform: false,
  roleIds: ['tenant-role'],
};

function verificationRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'verification-1',
    appId: 'app-a',
    tenantId: 'tenant-a',
    verificationType: 'company',
    legalName: 'Example Company',
    registrationNo: '91310000TEST',
    contactName: 'Alice',
    contactPhone: null,
    contactEmail: 'alice@example.test',
    status: 'pending',
    materials: [],
    submittedBy: 'tenant-user',
    submittedAt: new Date('2026-12-14T08:00:00.000Z'),
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    createdAt: new Date('2026-12-14T08:00:00.000Z'),
    updatedAt: new Date('2026-12-14T08:00:00.000Z'),
    ...overrides,
  };
}

describe('VerificationService', () => {
  it('keeps platform app-wide lists inside the active app', async () => {
    const calls: Record<string, unknown> = {};
    const prisma = {
      tenantVerification: {
        findMany: async (args: unknown) => {
          calls.findMany = args;
          return [verificationRecord()];
        },
        count: async () => 1,
        groupBy: async () => [
          { status: 'pending', _count: { _all: 1 } },
        ],
      },
      tenant: {
        findMany: async () => [
          {
            id: 'tenant-a',
            name: 'Tenant A',
            status: 'active',
            deletedAt: null,
          },
        ],
      },
    };
    const service = new VerificationService(prisma as never);
    const result = await service.list(
      { page: 1, pageSize: 20, appId: 'app-a' },
      platformContext,
    );
    assert.equal(result.items[0]?.tenant?.name, 'Tenant A');
    assert.equal(result.counts.pending, 1);
    assert.equal(
      (calls.findMany as { where: { appId: string } }).where.appId,
      'app-a',
    );
  });

  it('prevents a tenant from reviewing its own verification', async () => {
    const service = new VerificationService({
      tenantVerification: {
        findUnique: async () => verificationRecord(),
      },
    } as never);
    await assert.rejects(
      () =>
        service.approve(
          'verification-1',
          'verified',
          { sub: 'tenant-user' },
          tenantContext,
        ),
      ForbiddenException,
    );
  });

  it('creates one pending verification and writes an audit summary', async () => {
    const auditWrites: unknown[] = [];
    const prisma = {
      tenant: {
        findUnique: async () => ({
          id: 'tenant-a',
          appId: 'app-a',
          name: 'Tenant A',
          status: 'active',
          deletedAt: null,
        }),
      },
      tenantVerification: {
        findFirst: async () => null,
        create: async ({ data }: { data: Record<string, unknown> }) =>
          verificationRecord(data),
      },
    };
    const service = new VerificationService(
      prisma as never,
      {
        write: async (data: unknown) => {
          auditWrites.push(data);
        },
      } as never,
    );
    const result = await service.submit(
      {
        legalName: 'Example Company',
        registrationNo: '91310000TEST',
        verificationType: 'company',
      },
      { sub: 'tenant-user' },
      tenantContext,
    );
    assert.equal(result.tenantId, 'tenant-a');
    assert.equal(result.status, 'pending');
    assert.equal(auditWrites.length, 1);
  });

  it('uses a conditional update so concurrent reviewers cannot double approve', async () => {
    const auditWrites: Array<{ action: string }> = [];
    const prisma = {
      tenantVerification: {
        findUnique: async () => verificationRecord(),
        updateMany: async () => ({ count: 1 }),
        findUniqueOrThrow: async () =>
          verificationRecord({
            status: 'approved',
            reviewedBy: 'platform-user',
            reviewedAt: new Date('2026-12-14T09:00:00.000Z'),
          }),
      },
    };
    const service = new VerificationService(
      prisma as never,
      {
        write: async (data: { action: string }) => {
          auditWrites.push(data);
        },
      } as never,
    );
    const result = await service.approve(
      'verification-1',
      'verified',
      { sub: 'platform-user' },
      platformContext,
    );
    assert.equal(result.status, 'approved');
    assert.equal(auditWrites[0]?.action, 'tenant.verification.approve');
  });
});
