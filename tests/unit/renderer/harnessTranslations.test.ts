import { describe, expect, it } from 'vitest';
import l0 from '@/renderer/services/i18n/locales/en-US/settings.json';
import l1 from '@/renderer/services/i18n/locales/vi-VN/settings.json';
import l2 from '@/renderer/services/i18n/locales/ja-JP/settings.json';
import l3 from '@/renderer/services/i18n/locales/ko-KR/settings.json';
import l4 from '@/renderer/services/i18n/locales/ru-RU/settings.json';
import l5 from '@/renderer/services/i18n/locales/tr-TR/settings.json';
import l6 from '@/renderer/services/i18n/locales/uk-UA/settings.json';
import l7 from '@/renderer/services/i18n/locales/zh-CN/settings.json';
import l8 from '@/renderer/services/i18n/locales/zh-TW/settings.json';

const locales = [['en-US', l0] as const, ['vi-VN', l1] as const, ['ja-JP', l2] as const, ['ko-KR', l3] as const, ['ru-RU', l4] as const, ['tr-TR', l5] as const, ['uk-UA', l6] as const, ['zh-CN', l7] as const, ['zh-TW', l8] as const];
const keys = Object.keys(l0.harnessCenter).sort();
describe('Harness translations', () => {
  it.each(locales)('provides complete native-language labels in %s', (locale, settings) => {
    expect(settings.tabPipeline).toBe(settings.harnessCenter.pageTitle);
    expect(Object.keys(settings.harnessCenter).sort()).toEqual(keys);
    expect(Object.values(settings.harnessCenter).every(value => typeof value === 'string' && value.trim().length > 0)).toBe(true);
    expect(settings.harnessCenter.activeStages).toContain('{{count}}');
    expect(settings.harnessCenter.version).toContain('{{revision}}');
    if (locale !== 'en-US') expect(settings.tabPipeline).not.toBe(l0.tabPipeline);
  });
});
