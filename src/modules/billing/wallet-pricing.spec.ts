import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Prisma, WalletTransactionType } from '@prisma/client';
import { TenantContext } from '../../common/types/authenticated-request';
import { MAX_WALLET_POINTS } from '../../common/wallet-points-policy';
import { WalletPricingService } from './wallet-pricing.service';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'finance-user',
  isPlatform: true,
  roleIds: ['finance-role'],
};

interface HarnessOptions {
  balance?: number;
  reservedBalance?: number;
  lowBalanceThreshold?: number;
  walletExists?: boolean;
  failPlanFeatureUpdateId?: string;
  existingRechargePackage?: Record<string, unknown>;
}

function createHarness(options: HarnessOptions = {}) {
  const state = {
    balance: options.balance ?? 0,
    reservedBalance: options.reservedBalance ?? 0,
    lowBalanceThreshold: options.lowBalanceThreshold ?? 100,
    version: 0,
    pendingPoints: 0,
    walletExists: options.walletExists ?? true,
    transactions: [] as Array<Record<string, unknown>>,
    audits: [] as Array<Record<string, unknown>>,
    packageCreates: [] as Array<Record<string, unknown>>,
    existingRechargePackage: options.existingRechargePackage ?? null,
    planFeatures: [
      {
        id: 'plan-feature-a',
        planId: 'plan-a',
        featureId: 'feature-a',
        enabled: true,
        quotaType: 'count',
        quotaLimit: 100,
        resetCycle: 'monthly',
        unitPricePoints: 0,
        advancedAddonPoints: 0,
        pricingNote: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'plan-feature-b',
        planId: 'plan-a',
        featureId: 'feature-b',
        enabled: true,
        quotaType: 'count',
        quotaLimit: 50,
        resetCycle: 'monthly',
        unitPricePoints: 0,
        advancedAddonPoints: 0,
        pricingNote: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ] as Array<Record<string, unknown>>,
  };
  let transactionQueue = Promise.resolve();

  const tenant = {
    id: 'tenant-a',
    appId: 'app-a',
    name: 'Tenant A',
    status: 'active',
    contactName: 'Alice',
    email: 'tenant@example.com',
    deletedAt: null,
  };
  const wallet = () =>
    state.walletExists
      ? {
          id: 'wallet-a',
          appId: 'app-a',
          tenantId: 'tenant-a',
          balance: state.balance,
          reservedBalance: state.reservedBalance,
          version: state.version,
          lowBalanceThreshold: state.lowBalanceThreshold,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-14T00:00:00.000Z'),
        }
      : null;

  const updatePlanFeature = async ({
    where,
    data,
  }: {
    where: { id: string };
    data: Record<string, unknown>;
  }) => {
    if (where.id === options.failPlanFeatureUpdateId) {
      throw new Error('simulated pricing update failure');
    }
    const index = state.planFeatures.findIndex(
      (item) => item.id === where.id,
    );
    if (index < 0) throw new Error('plan feature not found');
    state.planFeatures[index] = {
      ...state.planFeatures[index],
      ...data,
      updatedAt: new Date(),
    };
    return state.planFeatures[index];
  };

  const tx = {
    tenantWallet: {
      findUnique: async () => wallet(),
      upsert: async () => {
        state.walletExists = true;
        return wallet();
      },
    },
    $queryRaw: async () => {
      const nextBalance = state.balance + state.pendingPoints;
      if (nextBalance < 0 || nextBalance > MAX_WALLET_POINTS) return [];
      state.balance = nextBalance;
      state.version += 1;
      return [{
        balance: state.balance,
        reservedBalance: state.reservedBalance,
        version: state.version,
      }];
    },
    walletTransaction: {
      findUnique: async ({
        where,
      }: {
        where: {
          walletId_idempotencyKey: {
            walletId: string;
            idempotencyKey: string;
          };
        };
      }) =>
        state.transactions.find(
          (entry) =>
            entry.walletId ===
              where.walletId_idempotencyKey.walletId &&
            entry.idempotencyKey ===
              where.walletId_idempotencyKey.idempotencyKey,
        ) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const duplicate = state.transactions.some(
          (entry) =>
            entry.walletId === data.walletId &&
            entry.idempotencyKey === data.idempotencyKey,
        );
        if (duplicate) {
          throw Object.assign(new Error('duplicate'), { code: 'P2002' });
        }
        const created = {
          id: `tx-${state.transactions.length + 1}`,
          ...data,
          createdAt: new Date(),
        };
        state.transactions.push(created);
        return created;
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.audits.push(data);
        return { id: 'audit-a', ...data };
      },
    },
    planFeature: {
      update: updatePlanFeature,
    },
    plan: {
      updateMany: async () => ({ count: 0 }),
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'plan-created',
        appId: 'app-a',
        ...data,
      }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'plan-a',
        appId: 'app-a',
        name: 'Starter',
        priceMonthly: new Prisma.Decimal(10),
        priceYearly: new Prisma.Decimal(100),
        ...data,
      }),
    },
  };

  const prisma = {
    tenant: {
      findUnique: async () => tenant,
      findMany: async () => [tenant],
    },
    app: {
      findUnique: async () => ({
        id: 'app-a',
        status: 'active',
        deletedAt: null,
      }),
    },
    tenantWallet: {
      findUnique: async () => wallet(),
      findMany: async () => (wallet() ? [wallet()] : []),
      count: async () => (wallet() ? 1 : 0),
    },
    walletTransaction: {
      findUnique: tx.walletTransaction.findUnique,
      findMany: async () => state.transactions,
      count: async () => state.transactions.length,
    },
    rechargePackage: {
      findUnique: async () => state.existingRechargePackage,
      findMany: async () => [],
      count: async () => 0,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.packageCreates.push(data);
        return {
          id: 'package-a',
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'package-a',
        appId: 'app-a',
        name: 'Starter',
        amount: new Prisma.Decimal(10),
        currency: 'CNY',
        basePoints: 100,
        giftRate: new Prisma.Decimal(0),
        enabled: true,
        status: 'active',
        sortOrder: 0,
        note: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...data,
      }),
    },
    plan: {
      findUnique: async () => ({
        id: 'plan-a',
        appId: 'app-a',
        name: 'Starter',
        priceMonthly: new Prisma.Decimal(10),
        priceYearly: new Prisma.Decimal(100),
      }),
      findMany: async () => [
        { id: 'plan-a', appId: 'app-a', name: 'Starter' },
      ],
      updateMany: tx.plan.updateMany,
      create: tx.plan.create,
      update: tx.plan.update,
    },
    feature: {
      findMany: async () => [
        {
          id: 'feature-a',
          featureKey: 'ai_text_generate',
          name: 'AI Text',
          module: 'ai',
        },
        {
          id: 'feature-b',
          featureKey: 'workflow_run',
          name: 'Workflow Run',
          module: 'ai',
        },
      ],
    },
    planFeature: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        state.planFeatures.find((item) => item.id === where.id) ?? null,
      findMany: async ({ where }: { where?: { id?: { in?: string[] } } } = {}) => {
        const ids = where?.id?.in;
        return ids
          ? state.planFeatures.filter((item) => ids.includes(String(item.id)))
          : state.planFeatures;
      },
      count: async () => 0,
      update: updatePlanFeature,
    },
    $queryRaw: async (query: { strings?: string[] }) => {
      const sql = query.strings?.join(' ') ?? '';
      if (sql.includes('wallet-list-count') || sql.includes('wallet-list-items')) {
        const available = state.balance - state.reservedBalance;
        const isLow = available <= state.lowBalanceThreshold;
        const lowBalanceFilter = sql.includes('<=')
          ? isLow
          : sql.includes('>')
            ? !isLow
            : true;
        if (!lowBalanceFilter) {
          return sql.includes('wallet-list-count') ? [{ total: 0 }] : [];
        }
        const row = {
          walletId: state.walletExists ? 'wallet-a' : null,
          appId: 'app-a',
          tenantId: 'tenant-a',
          tenantName: 'Tenant A',
          tenantStatus: 'active',
          contactName: 'Alice',
          email: 'tenant@example.com',
          balance: state.balance,
          reservedBalance: state.reservedBalance,
          availableBalance: available,
          version: state.version,
          lowBalanceThreshold: state.lowBalanceThreshold,
          walletCreatedAt: state.walletExists ? new Date() : null,
          walletUpdatedAt: state.walletExists ? new Date() : null,
        };
        return sql.includes('wallet-list-count') ? [{ total: 1 }] : [row];
      }
      return [];
    },
    $transaction: async <T>(
      callback: (client: typeof tx) => Promise<T>,
    ): Promise<T> => {
      const previous = transactionQueue;
      let release: () => void = () => undefined;
      transactionQueue = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      const snapshot = {
        balance: state.balance,
        version: state.version,
        transactions: [...state.transactions],
        audits: [...state.audits],
        planFeatures: state.planFeatures.map((item) => ({ ...item })),
      };
      try {
        return await callback(tx);
      } catch (error) {
        state.balance = snapshot.balance;
        state.version = snapshot.version;
        state.transactions = snapshot.transactions;
        state.audits = snapshot.audits;
        state.planFeatures = snapshot.planFeatures;
        throw error;
      } finally {
        release();
      }
    },
  };

  return {
    service: new WalletPricingService(prisma as never),
    state,
  };
}

test('wallet adjustment credits points atomically and writes an audit record', async () => {
  const { service, state } = createHarness({ balance: 25 });
  state.pendingPoints = 250;

  const result = await service.adjustWallet(
    'tenant-a',
    {
      points: 250,
      note: 'Campaign credit',
      idempotencyKey: 'adjust-credit-001',
    },
    tenantContext,
  );

  assert.equal(result.transaction.type, 'adjustment');
  assert.equal(result.transaction.balanceBefore, 25);
  assert.equal(result.transaction.balanceAfter, 275);
  assert.equal(result.wallet.balance, 275);
  assert.equal(result.idempotent, false);
  assert.equal(state.audits.length, 1);
  assert.equal(
    (state.audits[0].after as Record<string, unknown>).note,
    'Campaign credit',
  );
});

test('wallet adjustment cannot make the balance negative', async () => {
  const { service, state } = createHarness({ balance: 10 });
  state.pendingPoints = -11;

  await assert.rejects(
    service.adjustWallet(
      'tenant-a',
      {
        points: -11,
        note: 'Correction',
        idempotencyKey: 'adjust-debit-001',
      },
      tenantContext,
    ),
    /insufficient/i,
  );
  assert.equal(state.transactions.length, 0);
  assert.equal(state.audits.length, 0);
  assert.equal(state.balance, 10);
});

test('wallet adjustment rejects balances above the point limit', async () => {
  const { service, state } = createHarness({
    balance: MAX_WALLET_POINTS - 10,
  });
  state.pendingPoints = 11;

  await assert.rejects(
    service.adjustWallet(
      'tenant-a',
      {
        points: 11,
        note: 'Overflow attempt',
        idempotencyKey: 'adjust-overflow-001',
      },
      tenantContext,
    ),
    /cannot exceed/,
  );
  assert.equal(state.balance, MAX_WALLET_POINTS - 10);
  assert.equal(state.transactions.length, 0);
});

test('concurrent identical adjustments are idempotent and credit only once', async () => {
  const { service, state } = createHarness({ balance: 0 });
  state.pendingPoints = 100;
  const body = {
    points: 100,
    note: 'Welcome bonus',
    idempotencyKey: 'welcome-bonus-001',
  };

  const [first, second] = await Promise.all([
    service.adjustWallet('tenant-a', body, tenantContext),
    service.adjustWallet('tenant-a', body, tenantContext),
  ]);

  assert.equal(state.balance, 100);
  assert.equal(state.transactions.length, 1);
  assert.equal(state.audits.length, 1);
  assert.deepEqual(
    [first.idempotent, second.idempotent].sort(),
    [false, true],
  );
});

test('reusing an idempotency key with different data is rejected', async () => {
  const { service, state } = createHarness({ balance: 0 });
  state.pendingPoints = 100;
  const body = {
    points: 100,
    note: 'Initial bonus',
    idempotencyKey: 'reused-adjustment-001',
  };
  await service.adjustWallet('tenant-a', body, tenantContext);

  await assert.rejects(
    service.adjustWallet(
      'tenant-a',
      { ...body, points: 200, note: 'Different bonus' },
      tenantContext,
    ),
    /different adjustment data/,
  );
  assert.equal(state.balance, 100);
  assert.equal(state.transactions.length, 1);
});

test('wallet access rejects another tenant context before mutation', async () => {
  const { service, state } = createHarness({ balance: 10 });
  state.pendingPoints = 20;

  await assert.rejects(
    service.adjustWallet(
      'tenant-a',
      {
        points: 20,
        note: 'Cross tenant attempt',
        idempotencyKey: 'cross-tenant-001',
      },
      { ...tenantContext, tenantId: 'tenant-b' },
    ),
    /outside current tenant context/,
  );
  assert.equal(state.balance, 10);
});

test('recharge packages expose derived gift and total points', async () => {
  const { service, state } = createHarness();

  const created = await service.createRechargePackage(
    {
      appId: 'app-a',
      name: 'Starter',
      amount: 10,
      basePoints: 100,
      giftRate: 15,
    },
    tenantContext,
  );

  assert.equal(state.packageCreates.length, 1);
  assert.equal(created.giftPoints, 15);
  assert.equal(created.totalPoints, 115);
  assert.equal(created.amount, 10);
});

test('recharge packages reject totals above the wallet point limit', async () => {
  const { service, state } = createHarness();

  await assert.rejects(
    service.createRechargePackage(
      {
        appId: 'app-a',
        name: 'Oversized',
        amount: 10,
        basePoints: MAX_WALLET_POINTS,
        giftRate: 1,
      },
      tenantContext,
    ),
    /must not exceed/,
  );
  assert.equal(state.packageCreates.length, 0);
});

test('recharge package updates validate the merged point budget', async () => {
  const { service, state } = createHarness({
    existingRechargePackage: {
      id: 'package-a',
      appId: 'app-a',
      basePoints: MAX_WALLET_POINTS,
      giftRate: new Prisma.Decimal(0),
    },
  });

  await assert.rejects(
    service.updateRechargePackage(
      'package-a',
      { giftRate: 1 },
      tenantContext,
    ),
    /must not exceed/,
  );
  assert.equal(state.existingRechargePackage?.basePoints, MAX_WALLET_POINTS);
});

test('pricing updates reject negative point values before database access', async () => {
  const { service } = createHarness();

  await assert.rejects(
    service.updatePricingFeature(
      'plan-feature-a',
      { unitPricePoints: -1 },
      tenantContext,
    ),
    /non-negative integer/,
  );
});

test('pricing updates are constrained to the current app', async () => {
  const { service } = createHarness();

  await assert.rejects(
    service.updatePricingFeature(
      'plan-feature-a',
      { unitPricePoints: 2 },
      { ...tenantContext, appId: 'app-b' },
    ),
    /outside current app context/,
  );
});

test('wallet transactions use a stable paginated response', async () => {
  const { service, state } = createHarness({ balance: 100 });
  state.transactions.push({
    id: 'tx-1',
    walletId: 'wallet-a',
    appId: 'app-a',
    tenantId: 'tenant-a',
    type: WalletTransactionType.adjustment,
    points: 100,
    balanceBefore: 0,
    balanceAfter: 100,
    note: 'Seed credit',
    createdAt: new Date(),
  });

  const result = await service.walletTransactions(
    'tenant-a',
    { page: 1, pageSize: 20 },
    tenantContext,
  );

  assert.equal(result.total, 1);
  assert.equal(result.page, 1);
  assert.equal(result.pageSize, 20);
  assert.equal(result.hasMore, false);
  assert.equal(result.items.length, 1);
});

test('low balance filter is based on available wallet balance', async () => {
  const { service } = createHarness({ balance: 50 });

  const result = await service.wallets(
    { page: 1, pageSize: 20, lowBalance: true },
    tenantContext,
  );

  assert.equal(result.total, 1);
  assert.equal(result.items.length, 1);
  assert.equal(
    (result.items[0] as Record<string, unknown>).isLowBalance,
    true,
  );
});

test('wallet adjustment returns the post-update reserved balance', async () => {
  const { service, state } = createHarness({
    balance: 25,
    reservedBalance: 10,
  });
  state.pendingPoints = 5;

  const result = await service.adjustWallet(
    'tenant-a',
    {
      points: 5,
      note: 'Adjustment with active reservation',
      idempotencyKey: 'adjust-reserved-001',
    },
    tenantContext,
  );

  assert.equal(result.wallet.balance, 30);
  assert.equal(result.wallet.reservedBalance, 10);
  assert.equal(result.wallet.availableBalance, 20);
});

test('wallet list includes tenants that have no wallet yet', async () => {
  const { service } = createHarness({
    balance: 0,
    walletExists: false,
    lowBalanceThreshold: 100,
  });

  const result = await service.wallets(
    { page: 1, pageSize: 20, lowBalance: true },
    tenantContext,
  );

  assert.equal(result.total, 1);
  const item = result.items[0] as Record<string, unknown>;
  assert.equal(item.id, null);
  assert.equal(item.balance, 0);
  assert.equal(item.availableBalance, 0);
  assert.equal(item.isLowBalance, true);
});

test('low balance filter uses each wallet threshold and supports false', async () => {
  const low = createHarness({
    balance: 150,
    lowBalanceThreshold: 200,
  });
  const lowResult = await low.service.wallets(
    { page: 1, pageSize: 20, lowBalance: true },
    tenantContext,
  );
  assert.equal(lowResult.total, 1);
  assert.equal(
    (lowResult.items[0] as Record<string, unknown>).lowBalanceThreshold,
    200,
  );

  const normal = createHarness({
    balance: 150,
    lowBalanceThreshold: 100,
  });
  const normalResult = await normal.service.wallets(
    { page: 1, pageSize: 20, lowBalance: false },
    tenantContext,
  );
  assert.equal(normalResult.total, 1);
  assert.equal(
    (normalResult.items[0] as Record<string, unknown>).isLowBalance,
    false,
  );
});

test('pricing batch updates all rows and returns hydrated records', async () => {
  const { service, state } = createHarness();

  const result = await service.updatePricingFeaturesBatch(
    {
      items: [
        {
          id: 'plan-feature-a',
          unitPricePoints: 3,
          advancedAddonPoints: 1,
          pricingNote: 'Text generation costs three points.',
        },
        {
          id: 'plan-feature-b',
          unitPricePoints: 8,
          advancedAddonPoints: 2,
          pricingNote: 'Workflow execution costs eight points.',
        },
      ],
    },
    tenantContext,
  );

  assert.equal(result.updated, 2);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].featureKey, 'ai_text_generate');
  assert.equal(result.items[1].featureKey, 'workflow_run');
  assert.equal(state.audits.length, 1);
  assert.equal(
    state.planFeatures.find((item) => item.id === 'plan-feature-a')
      ?.unitPricePoints,
    3,
  );
});

test('pricing batch requires notes and rejects duplicate ids', async () => {
  const { service } = createHarness();

  await assert.rejects(
    service.updatePricingFeaturesBatch(
      {
        items: [
          {
            id: 'plan-feature-a',
            unitPricePoints: 3,
            advancedAddonPoints: 0,
            pricingNote: '',
          },
        ],
      },
      tenantContext,
    ),
    /requires a pricing note/,
  );

  await assert.rejects(
    service.updatePricingFeaturesBatch(
      {
        items: [
          {
            id: 'plan-feature-a',
            unitPricePoints: 3,
            advancedAddonPoints: 0,
            pricingNote: 'Duplicate row',
          },
          {
            id: 'plan-feature-a',
            unitPricePoints: 4,
            advancedAddonPoints: 0,
            pricingNote: 'Duplicate row',
          },
        ],
      },
      tenantContext,
    ),
    /duplicate/,
  );
});

test('pricing batch rolls back every row when a later update fails', async () => {
  const { service, state } = createHarness({
    failPlanFeatureUpdateId: 'plan-feature-b',
  });
  const before = state.planFeatures.map((item) => ({ ...item }));

  await assert.rejects(
    service.updatePricingFeaturesBatch(
      {
        items: [
          {
            id: 'plan-feature-a',
            unitPricePoints: 3,
            advancedAddonPoints: 0,
            pricingNote: 'First row',
          },
          {
            id: 'plan-feature-b',
            unitPricePoints: 5,
            advancedAddonPoints: 0,
            pricingNote: 'Second row',
          },
        ],
      },
      tenantContext,
    ),
    /simulated pricing update failure/,
  );

  assert.deepEqual(
    state.planFeatures.map((item) => item.unitPricePoints),
    before.map((item) => item.unitPricePoints),
  );
  assert.equal(state.audits.length, 0);
});

test('pricing batch rejects rows outside the current app', async () => {
  const { service } = createHarness();

  await assert.rejects(
    service.updatePricingFeaturesBatch(
      {
        items: [
          {
            id: 'plan-feature-a',
            unitPricePoints: 3,
            advancedAddonPoints: 0,
            pricingNote: 'Cross app attempt',
          },
        ],
      },
      { ...tenantContext, appId: 'app-b' },
    ),
    /outside current app context/,
  );
});
