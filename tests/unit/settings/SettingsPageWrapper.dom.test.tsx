/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  getBuiltinSettingsNavItems,
  isSettingsPathActive,
  matchesSettingsQuery,
} from '@/renderer/pages/settings/components/SettingsPageWrapper';
import { BUILTIN_TAB_IDS } from '@/renderer/pages/settings/components/SettingsSider';

describe('getBuiltinSettingsNavItems', () => {
  it('resolves every builtin settings tab to a navigation item', () => {
    const items = getBuiltinSettingsNavItems(true, (key) => key);

    expect(items.map((item) => item.id)).toEqual(BUILTIN_TAB_IDS);
  });

  it('matches Vietnamese labels without diacritics and supports multiple search words', () => {
    expect(matchesSettingsQuery('Quyền riêng tư và bảo mật', 'bao mat')).toBe(true);
    expect(matchesSettingsQuery('Điều khiển từ xa', 'dieu khien')).toBe(true);
    expect(matchesSettingsQuery('Models & Agents', 'agents models')).toBe(true);
    expect(matchesSettingsQuery('Display', 'model')).toBe(false);
  });

  it('does not mark a partial or nested extension name as a builtin page', () => {
    expect(isSettingsPathActive('/settings/model', 'model')).toBe(true);
    expect(isSettingsPathActive('/settings/model/providers', 'model')).toBe(true);
    expect(isSettingsPathActive('/settings/model-extra', 'model')).toBe(false);
    expect(isSettingsPathActive('/settings/ext/model', 'model')).toBe(false);
  });

  it('keeps optional application settings out of the base navigation', () => {
    const ids = getBuiltinSettingsNavItems(true, (key) => key).map((item) => item.id);

    expect(ids).not.toEqual(
      expect.arrayContaining(['browser', 'company', 'knowledge', 'pet', 'testing', 'monitor', 'terminal'])
    );
  });
});
