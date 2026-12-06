import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SHARED_CAPABILITY_GROUPS, type SharedCapabilityGroup } from '@/common/types/platform/sharedCapabilityGroups';
import { usesCapabilityGroupConsent } from '@/process/omni-gateway/omniCapabilityConsentPolicy';
vi.mock('electron', () => ({ app: { getPath: () => process.cwd() } }));
import { createDesktopConsentStore } from '@/process/omni-gateway/auth/omniGatewaySecurityStore';

const representatives: Record<SharedCapabilityGroup, [string, boolean, string]> = {
  desktop: ['desktop_windows',false,'desktop_click'], // dedicated native path
  agents: ['agent_sessions',true,'agent_close'],
  browser: ['browser_read_text',true,'browser_secret_type'],
  office: ['office_insert_text',true,'office_run_api'],
  automation: ['automation_list_workflows',true,'automation_run_workflow'],
  music: ['music_get_project',true,'music_unknown'],
  knowledge: ['rtk_lookup',true,'rtk_record'],
  notifications: ['notifications_recent',true,'notifications_send'],
  search: ['web_search',true,'unknown_search'],
  workspace: ['tomny_read',true,'tomny_command'],
  packages: ['omni_package_tool_catalog',false,'omni_package_tool_call'], // separate signed-package path
  selector: ['tools_search',true,'plugin'],
  secrets: ['tomny_secret_list',true,'tomny_secret_use'],
};
describe('capability group permission policy', () => {
  it.each(Object.entries(representatives))('keeps %s routine operations separate from protected operations', (name, [allowed, expected, denied]) => {
    const group = name as SharedCapabilityGroup;
    expect(usesCapabilityGroupConsent(group, allowed)).toBe(expected);
    expect(usesCapabilityGroupConsent(group, denied)).toBe(false);
    expect(usesCapabilityGroupConsent(group, 'future_unknown_tool')).toBe(false);
  });
  it('covers all registered groups', () => {
    expect(Object.keys(representatives).sort()).toEqual(Object.keys(SHARED_CAPABILITY_GROUPS).sort());
  });
  it('persists OAuth consent per group and client, without altering legacy desktop grants', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tomny-consent-test-'));
    try {
      const agents = createDesktopConsentStore(dir, undefined, 'agents');
      const desktop = createDesktopConsentStore(dir);
      const browser = createDesktopConsentStore(dir, undefined, 'browser');
      agents.grant('client-a'); desktop.grant('client-b');
      expect(createDesktopConsentStore(dir, undefined, 'agents').has('client-a')).toBe(true);
      expect(createDesktopConsentStore(dir, undefined, 'agents').has('client-b')).toBe(false);
      expect(browser.has('client-a')).toBe(false);
      expect(createDesktopConsentStore(dir).has('client-b')).toBe(true);
      const generation = agents.revision();
      const stop = vi.fn(); agents.subscribe('client-a', stop);
      agents.revokeAll();
      expect(agents.revision()).toBe(generation+1);
      expect(stop).toHaveBeenCalledOnce();
      expect(createDesktopConsentStore(dir, undefined, 'agents').has('client-a')).toBe(false);
      expect(createDesktopConsentStore(dir).has('client-b')).toBe(true);
    } finally { rmSync(dir, {recursive:true,force:true}); }
  });
});
