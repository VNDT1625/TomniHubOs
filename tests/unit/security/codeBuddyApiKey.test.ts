import { describe, expect, it } from 'vitest';
import {
  requireCodeBuddyKeyBinding,
  codeBuddyKeyHeaders,
} from '@process/services/security/providerExecution/codeBuddyApiKey';
const cn = {
  platform: 'codebuddy-cn-key',
  base_url: 'https://copilot.tencent.com/v2',
  auth_type: 'api-key' as const,
  is_full_url: false,
};
const intl = { ...cn, platform: 'codebuddy-intl-key', base_url: 'https://www.codebuddy.ai/v2' };
const approved = { TOMNY_CODEBUDDY_CN_API_APPROVED: '1', TOMNY_CODEBUDDY_INTL_API_APPROVED: '1' };
describe('CodeBuddy regional API-key transport', () => {
  it('uses only the documented API-key header and the exact approved regional endpoint', () => {
    expect(codeBuddyKeyHeaders(cn, 'example-key', approved)).toEqual({ 'x-api-key': 'example-key' });
    expect(codeBuddyKeyHeaders(intl, 'other-key', approved)).toEqual({ 'x-api-key': 'other-key' });
    expect(requireCodeBuddyKeyBinding({ ...intl, base_url: intl.base_url + '/' }, approved)).toBe('codebuddy-intl-key');
  });
  it('fails closed without explicit approval or on mismatched regional or auth bindings', () => {
    expect(() => requireCodeBuddyKeyBinding(cn, {})).toThrow('CODEBUDDY_API_TRANSPORT_NOT_APPROVED');
    for (const changed of [
      { base_url: intl.base_url },
      { base_url: cn.base_url + '?redirect=bad' },
      { base_url: 'https://copilot.tencent.com.example.test/v2' },
      { is_full_url: true },
      { auth_type: 'oauth' as const },
    ])
      expect(() => requireCodeBuddyKeyBinding({ ...cn, ...changed }, approved)).toThrow(
        'CODEBUDDY_API_TRANSPORT_NOT_APPROVED'
      );
    expect(() => requireCodeBuddyKeyBinding(intl, { TOMNY_CODEBUDDY_CN_API_APPROVED: '1' })).toThrow(
      'CODEBUDDY_API_TRANSPORT_NOT_APPROVED'
    );
    for (const key of ['', 'a\nb', 'a b'])
      expect(() => codeBuddyKeyHeaders(cn, key, approved)).toThrow('PROVIDER_OAUTH_TOKEN_INVALID');
  });
});
