import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isThemePreference,
  nextThemePreference,
  resolveThemePreference,
} from './themePreferences';

test('theme preferences cycle through light, dark, and system', () => {
  assert.equal(nextThemePreference('light'), 'dark');
  assert.equal(nextThemePreference('dark'), 'system');
  assert.equal(nextThemePreference('system'), 'light');
});

test('system theme preference follows the resolved system theme', () => {
  assert.equal(resolveThemePreference('system', 'dark'), 'dark');
  assert.equal(resolveThemePreference('system', 'light'), 'light');
  assert.equal(resolveThemePreference('light', 'dark'), 'light');
  assert.equal(resolveThemePreference('dark', 'light'), 'dark');
});

test('theme preference validation rejects unknown persisted values', () => {
  assert.equal(isThemePreference('light'), true);
  assert.equal(isThemePreference('dark'), true);
  assert.equal(isThemePreference('system'), true);
  assert.equal(isThemePreference('auto'), false);
  assert.equal(isThemePreference(null), false);
});
