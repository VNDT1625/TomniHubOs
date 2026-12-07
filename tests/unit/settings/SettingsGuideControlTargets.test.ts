import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const expected = [
  "settings.about.checkUpdates",
  "settings.about.version",
  "settings.aiconfig.decisionModel",
  "settings.aiconfig.localModelLibrary",
  "settings.aiconfig.tomnyIdleTimeoutSeconds",
  "settings.billing.viewDetails",
  "settings.capabilities.assistants",
  "settings.capabilities.connectors",
  "settings.capabilities.extensions",
  "settings.capabilities.hooks",
  "settings.capabilities.plugins",
  "settings.capabilities.skills",
  "settings.close_to_tray",
  "settings.display.customCss",
  "settings.display.defaultApps",
  "settings.display.fontSize",
  "settings.display.markdownTextColors",
  "settings.display.markdownTextStyles",
  "settings.display.theme",
  "settings.display.uconDisplay",
  "settings.display.wallpaper",
  "settings.model.agents",
  "settings.model.defaultModel",
  "settings.model.providers",
  "settings.notification.enabled",
  "settings.notification.quietHours",
  "settings.notification.sound",
  "settings.personal.learning",
  "settings.pipeline.autoTitle",
  "settings.pipeline.followUps",
  "settings.pipeline.harness",
  "settings.pipeline.saveHarness",
  "settings.privacy.allowedDomains",
  "settings.privacy.auditLogMasked",
  "settings.privacy.egressStrict",
  "settings.privacy.secretMasking",
  "settings.privacy.yoloMode",
  "settings.profile.language",
  "settings.profile.offlineFirst",
  "settings.profile.trainingOptOut",
  "settings.resource.budget",
  "settings.resource.mode",
  "settings.resource.state",
  "settings.resource.systemMetrics",
  "settings.system.agentIdleTimeout",
  "settings.system.autoPreviewOfficeFiles",
  "settings.system.backgroundSleepMetrics",
  "settings.system.closeToTray",
  "settings.system.defaultWorkspace",
  "settings.system.hardwareAcceleration",
  "settings.system.promptTimeout",
  "settings.system.saveUploadToWorkspace",
  "settings.system.startOnBoot",
  "settings.webui.allowRemote",
  "settings.webui.enabled",
  "settings.webui.status"
];
function collect(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return collect(file);
    if (!entry.name.endsWith('.tsx')) return [];
    return [...readFileSync(file, 'utf8').matchAll(/data-tomny-guide=['"]([^'"]+)['"]/g)].map((match) => match[1]);
  });
}

describe('Settings Guide literal source anchors', () => {
  it('retains all mapped controls with no duplicate literal identifiers', () => {
    const targets = ['pages/settings', 'components/settings'].flatMap((dir) => collect(join(process.cwd(), 'packages/desktop/src/renderer', dir)));
    expect(new Set(targets).size).toBe(targets.length);
    expect(targets).toEqual(expect.arrayContaining(expected));
  });
});
