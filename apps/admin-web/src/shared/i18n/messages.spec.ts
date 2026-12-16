import assert from 'node:assert/strict';
import test from 'node:test';
import {
  messages,
  navigationGroupMessageKey,
  navigationMessageKey,
  translate,
} from './messages';

test('all localized messages have Chinese and English copy', () => {
  for (const [key, message] of Object.entries(messages)) {
    assert.ok(message.zh.trim(), `${key} is missing Chinese copy`);
    assert.ok(message.en.trim(), `${key} is missing English copy`);
  }
});

test('message interpolation supports localized values and preserves missing variables', () => {
  assert.equal(
    translate('zh-CN', 'overview.statusAttention', { count: 3 }),
    '今日 3 项待关注',
  );
  assert.equal(
    translate('en-US', 'overview.statusAttention', { count: 3 }),
    '3 items need attention today',
  );
  assert.equal(
    translate('en-US', 'overview.statusAttention', {}),
    '{count} items need attention today',
  );
});

test('navigation paths and groups resolve to translation keys', () => {
  assert.equal(navigationMessageKey('/'), 'nav.dashboard');
  assert.equal(navigationMessageKey('/ai/workflows'), 'nav.workflows');
  assert.equal(navigationMessageKey('/unknown'), undefined);
  assert.equal(navigationGroupMessageKey('工作台'), 'navGroup.workspace');
  assert.equal(navigationGroupMessageKey('AI 与开发者'), 'navGroup.aiDeveloper');
  assert.equal(navigationGroupMessageKey('Unknown group'), undefined);
});
