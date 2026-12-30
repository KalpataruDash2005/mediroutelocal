import assert from 'node:assert/strict';
import test from 'node:test';
import { nextThemePref, resolveTheme } from '../src/theme.js';

test('resolveTheme respects explicit light and dark preferences', () => {
  assert.equal(resolveTheme('light', new Date('2026-12-30T22:00:00')), 'light');
  assert.equal(resolveTheme('dark', new Date('2026-12-30T11:00:00')), 'dark');
});

test('resolveTheme switches automatically between day (light) and night (dark)', () => {
  assert.equal(resolveTheme('auto', new Date('2026-12-30T06:00:00')), 'light');
  assert.equal(resolveTheme('auto', new Date('2026-12-30T14:30:00')), 'light');
  assert.equal(resolveTheme('auto', new Date('2026-12-30T18:59:00')), 'light');
  assert.equal(resolveTheme('auto', new Date('2026-12-30T19:00:00')), 'dark');
  assert.equal(resolveTheme('auto', new Date('2026-12-30T23:15:00')), 'dark');
  assert.equal(resolveTheme('auto', new Date('2026-12-30T05:59:00')), 'dark');
});

test('nextThemePref cycles auto -> light -> dark -> auto', () => {
  assert.equal(nextThemePref('auto'), 'light');
  assert.equal(nextThemePref('light'), 'dark');
  assert.equal(nextThemePref('dark'), 'auto');
});
