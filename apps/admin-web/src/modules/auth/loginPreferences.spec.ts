import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  readRememberedLoginIdentifier,
  REMEMBERED_LOGIN_IDENTIFIER_KEY,
  saveRememberedLoginIdentifier,
} from './loginPreferences';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
    removeItem(key: string) {
      values.delete(key);
    },
  };
}

test('remembered login stores only a trimmed identifier', () => {
  const storage = memoryStorage();
  saveRememberedLoginIdentifier('  user@example.com  ', true, storage);
  assert.equal(
    storage.values.get(REMEMBERED_LOGIN_IDENTIFIER_KEY),
    'user@example.com',
  );
  assert.equal(readRememberedLoginIdentifier(storage), 'user@example.com');

  saveRememberedLoginIdentifier('13800138000', false, storage);
  assert.equal(storage.values.has(REMEMBERED_LOGIN_IDENTIFIER_KEY), false);
  assert.equal(readRememberedLoginIdentifier(storage), '');
});

test('remembered login tolerates blocked or unavailable storage', () => {
  const blockedStorage = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
    removeItem() {
      throw new Error('blocked');
    },
  };
  assert.equal(readRememberedLoginIdentifier(blockedStorage), '');
  assert.doesNotThrow(() =>
    saveRememberedLoginIdentifier('user@example.com', true, blockedStorage),
  );
  assert.equal(readRememberedLoginIdentifier(null), '');
});
