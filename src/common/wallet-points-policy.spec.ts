import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { validate } from 'class-validator';
import {
  AdjustWalletDto,
  CreateRechargePackageDto,
} from '../modules/billing/dto/wallet-pricing.dto';
import {
  calculateRechargePointBreakdown,
  MAX_RECHARGE_GIFT_RATE,
  MAX_WALLET_POINTS,
  rechargePointBudgetIsValid,
} from './wallet-points-policy';

test('recharge point calculations preserve the current floor rounding rule', () => {
  assert.deepEqual(calculateRechargePointBreakdown(100, 15), {
    giftPoints: 15,
    totalPoints: 115,
  });
  assert.deepEqual(calculateRechargePointBreakdown(1_000, 0.29), {
    giftPoints: 2,
    totalPoints: 1_002,
  });
});

test('recharge package point budgets reject overflow and invalid rates', () => {
  assert.equal(rechargePointBudgetIsValid(100, 15), true);
  assert.equal(
    rechargePointBudgetIsValid(MAX_WALLET_POINTS, 0),
    true,
  );
  assert.equal(
    rechargePointBudgetIsValid(MAX_WALLET_POINTS, 1),
    false,
  );
  assert.equal(
    rechargePointBudgetIsValid(1, MAX_RECHARGE_GIFT_RATE + 1),
    false,
  );
});

test('wallet and recharge DTOs reject point values above the shared limit', async () => {
  const packageBody = Object.assign(new CreateRechargePackageDto(), {
    appId: 'app-a',
    name: 'Oversized',
    amount: 10,
    basePoints: MAX_WALLET_POINTS + 1,
    giftRate: MAX_RECHARGE_GIFT_RATE + 1,
  });
  const packageErrors = await validate(packageBody);
  assert.deepEqual(
    packageErrors.map((error) => error.property).sort(),
    ['basePoints', 'giftRate'],
  );

  const adjustment = Object.assign(new AdjustWalletDto(), {
    points: MAX_WALLET_POINTS + 1,
    note: 'Oversized adjustment',
    idempotencyKey: 'oversized-adjustment',
  });
  const adjustmentErrors = await validate(adjustment);
  assert.deepEqual(
    adjustmentErrors.map((error) => error.property),
    ['points'],
  );
});

test('wallet point bounds migration protects balances, reservations, and packages', () => {
  const migration = readFileSync(
    resolve(
      process.cwd(),
      'prisma/migrations/20261214340000_add_wallet_point_bounds/migration.sql',
    ),
    'utf8',
  );
  assert.match(migration, /tenant_wallets_points_within_limit/);
  assert.match(migration, /wallet_reservations_points_within_limit/);
  assert.match(migration, /wallet_transactions_points_within_limit/);
  assert.match(migration, /recharge_packages_points_within_limit/);
  assert.match(migration, /1000000000/);
});
