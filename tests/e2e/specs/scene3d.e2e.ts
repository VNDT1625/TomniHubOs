/**
 * Scene3D V2 E2E — verifies asset-based WebGL + Rapier rendering, playback/seek,
 * orbit controls, metaphor pattern rendering, fail-closed fallback, and HTML export
 * through the production RichUiBlock pipeline at #/test/rich-ui.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../fixtures';
import { goToGuid, navigateTo } from '../helpers';

const IGNORED_ERRORS = [
  'ResizeObserver',
  'net::ERR_',
  '[ensureWs]',
  '[httpBridge]',
  "WebSocket connection to 'ws://127.0.0.1:",
  'status of 400',
  'status of 401',
];

const METAPHOR_SCHEMA = JSON.stringify(
  {
    version: 1,
    title: 'Gradient descent 3D',
    description: 'Kiểm chứng pattern metaphor trên runtime 3D thật.',
    fallbackText: 'Bóng lăn xuống đáy thung lũng biểu diễn quá trình tối ưu gradient descent.',
    blocks: [
      {
        type: 'scene3d',
        engine: 'assets',
        pattern: 'gradient-descent',
        bindings: {
          stepCount: 5,
          learningRateLabel: 'η = 0.1',
        },
        fallbackText: 'Bóng lăn xuống đáy thung lũng biểu diễn quá trình tối ưu gradient descent.',
      },
    ],
  },
  null,
  2
);

const UNTRUSTED_SCENE_SCHEMA = JSON.stringify(
  {
    version: 1,
    title: 'Cảnh không hợp lệ',
    fallbackText: 'Fallback an toàn khi model gửi asset hoặc URL ngoài allowlist.',
    blocks: [
      {
        type: 'scene3d',
        engine: 'assets',
        assets: [
          {
            id: 'evil',
            asset: 'https://evil.example/mesh.glb',
            at: [0, 0, 0],
          },
        ],
        camera: [{ at: 0, mode: 'orbit', yawDeg: 20, pitchDeg: 15, distance: 8 }],
        fallbackText: 'Fallback an toàn khi model gửi asset hoặc URL ngoài allowlist.',
      },
    ],
  },
  null,
  2
);

test.describe('Scene3D V2 (Rich UI Playground)', () => {
  test('renders GLB + Rapier scene, plays, seeks, orbits, and exports self-contained HTML', async ({
    page,
    electronApp,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const onPageError = (err: Error) => pageErrors.push(err.message);
    const onConsole = (msg: { type: () => string; text: () => string }) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    };
    page.on('pageerror', onPageError);
    page.on('console', onConsole);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tomni-scene3d-e2e-'));
    const outHtml = path.join(tmpDir, 'scene3d-export.html');

    try {
      await goToGuid(page);
      await navigateTo(page, '#/test/rich-ui');
      await expect(page.locator('.tomni-rich-ui-playground')).toBeVisible({ timeout: 15_000 });

      const presetBtn = page.getByRole('button', { name: /Cảnh 3D mẫu|Sample 3D scene/i });
      await presetBtn.click();

      const sceneBlock = page.locator('[data-testid="rich-ui-scene3d"]');
      await expect(sceneBlock).toBeVisible({ timeout: 15_000 });

      const canvas = sceneBlock.locator('.tomni-scene3d-stage canvas');
      await expect(canvas).toBeVisible({ timeout: 25_000 });

      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThan(100);
      expect(box!.height).toBeGreaterThan(100);

      await expect(sceneBlock.locator('.tomni-scene3d-guards li').first()).toBeVisible();

      const timeLabel = sceneBlock.locator('.tomni-rich-ui-motion-controls .tomni-rich-ui-muted');
      await expect(timeLabel).toContainText('0.0s /');

      // Start playback and verify elapsed advances
      await sceneBlock.getByRole('button', { name: /^(Phát|Play)$/i }).click();
      await expect
        .poll(
          async () => {
            const text = (await timeLabel.textContent()) ?? '';
            const match = /^(\d+\.\d+)s/.exec(text.trim());
            return match ? Number(match[1]) : 0;
          },
          { timeout: 10_000 }
        )
        .toBeGreaterThan(0.1);

      await sceneBlock.getByRole('button', { name: /^(Tạm dừng|Pause)$/i }).click();

      // Seek to 2.2s and check caption update
      const range = sceneBlock.locator('.tomni-rich-ui-motion-controls input[type="range"]');
      await range.fill('2.2');
      await expect(timeLabel).toContainText('2.2s /');
      await expect(sceneBlock.locator('.tomni-scene3d-heading')).toContainText('Quỹ đạo parabol dưới trọng lực đều');

      // Orbit drag + wheel + reset view
      const stage = sceneBlock.locator('.tomni-scene3d-stage');
      const stageBox = await stage.boundingBox();
      expect(stageBox).not.toBeNull();
      const cx = stageBox!.x + stageBox!.width / 2;
      const cy = stageBox!.y + stageBox!.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 45, cy - 20, { steps: 4 });
      await page.mouse.up();
      await page.mouse.wheel(0, -100);
      await sceneBlock.getByRole('button', { name: /Đặt lại góc nhìn|Reset view/i }).click();

      // Verify WebGL drawing buffer is preserved for HTML export
      await expect
        .poll(
          async () =>
            canvas.evaluate((el) => {
              const c = el as HTMLCanvasElement;
              return c.toDataURL('image/png').length;
            }),
          { timeout: 5_000 }
        )
        .toBeGreaterThan(300);

      // Stub Save dialog and trigger Export HTML
      await electronApp.evaluate(({ dialog }, targetPath) => {
        const g = globalThis as { __tomniOrigShowSaveDialog?: typeof dialog.showSaveDialog };
        if (!g.__tomniOrigShowSaveDialog) {
          g.__tomniOrigShowSaveDialog = dialog.showSaveDialog.bind(dialog);
        }
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: targetPath });
      }, outHtml);

      await page.getByRole('button', { name: /Xuất HTML|Export HTML/i }).click();
      await expect.poll(() => fs.existsSync(outHtml), { timeout: 10_000 }).toBe(true);

      const exported = fs.readFileSync(outHtml, 'utf8');
      expect(exported).toContain('<!doctype html>');
      expect(exported).toContain('Ném xiên 3D với asset và Rapier');
      expect(exported).toContain('data:image/png;base64,');
      expect(exported).toContain('Quả bóng được ném với vận tốc ban đầu');
      expect(exported).not.toMatch(/<script\b/i);
      expect(exported).not.toMatch(/<button\b/i);
      expect(exported).not.toMatch(/<input\b/i);

      const criticalPageErrors = pageErrors.filter((e) => !IGNORED_ERRORS.some((p) => e.includes(p)));
      const criticalConsoleErrors = consoleErrors.filter((e) => !IGNORED_ERRORS.some((p) => e.includes(p)));
      expect(criticalPageErrors).toEqual([]);
      expect(criticalConsoleErrors).toEqual([]);
    } finally {
      await electronApp
        .evaluate(({ dialog }) => {
          const g = globalThis as { __tomniOrigShowSaveDialog?: typeof dialog.showSaveDialog };
          if (g.__tomniOrigShowSaveDialog) {
            dialog.showSaveDialog = g.__tomniOrigShowSaveDialog;
            delete g.__tomniOrigShowSaveDialog;
          }
        })
        .catch(() => {});
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('renders metaphor pattern and fails closed on untrusted scene3d URL', async ({ page }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const onPageError = (err: Error) => pageErrors.push(err.message);
    const onConsole = (msg: { type: () => string; text: () => string }) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    };
    page.on('pageerror', onPageError);
    page.on('console', onConsole);

    try {
      await goToGuid(page);
      await navigateTo(page, '#/test/rich-ui');
      await expect(page.locator('.tomni-rich-ui-playground')).toBeVisible({ timeout: 15_000 });

      const editor = page.locator('.tomni-rich-ui-playground__editor textarea');
      // The playground can remount right after navigation; a single fill may be
      // overwritten by React state. Retry until the textarea holds our schema.
      const fillSchema = async (value: string): Promise<void> => {
        await expect
          .poll(
            async () => {
              await editor.fill(value);
              await page.waitForTimeout(120);
              return editor.inputValue();
            },
            { timeout: 15_000, intervals: [250] }
          )
          .toBe(value);
      };
      await fillSchema(METAPHOR_SCHEMA);
      await expect(page.locator('.tomni-rich-ui-playground__status')).toHaveClass(/is-valid/);

      const sceneBlock = page.locator('[data-testid="rich-ui-scene3d"]');

      await expect(sceneBlock.locator('.tomni-scene3d-stage canvas')).toBeVisible({ timeout: 25_000 });
      await expect(sceneBlock.locator('.tomni-scene3d-guards li').first()).toBeVisible();

      await fillSchema(UNTRUSTED_SCENE_SCHEMA);
      await expect(page.locator('.tomni-rich-ui-playground__status')).toHaveClass(/is-invalid/);
      await expect(page.locator('[data-testid="rich-ui-fallback"]')).toContainText(
        'Fallback an toàn khi model gửi asset hoặc URL ngoài allowlist.'
      );

      const criticalPageErrors = pageErrors.filter((e) => !IGNORED_ERRORS.some((p) => e.includes(p)));
      const criticalConsoleErrors = consoleErrors.filter((e) => !IGNORED_ERRORS.some((p) => e.includes(p)));
      expect(criticalPageErrors).toEqual([]);
      expect(criticalConsoleErrors).toEqual([]);
    } finally {
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
    }
  });
});
