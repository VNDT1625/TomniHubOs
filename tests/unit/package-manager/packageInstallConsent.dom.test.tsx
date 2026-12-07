import { afterEach, describe, expect, it, vi } from 'vitest';

const { confirmMock } = vi.hoisted(() => ({ confirmMock: vi.fn() }));

vi.mock('@arco-design/web-react', () => ({
  Modal: { confirm: confirmMock },
  Alert: () => null,
  Card: () => null,
  Tag: () => null,
}));

import { requestPackageInstallPermissionConsent } from '@/renderer/pages/hub/StoreProductDetail/packageInstallConsent';

const translate = (key: string): string => key;

describe('Store install permission consent', () => {
  afterEach(() => confirmMock.mockReset());

  it('does not interrupt installation when no permissions are declared', async () => {
    await expect(requestPackageInstallPermissionConsent([], translate as never)).resolves.toBe(true);
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('requires an explicit confirmation before installing a package with permissions', async () => {
    const result = requestPackageInstallPermissionConsent(['model.invoke'], translate as never);
    expect(confirmMock).toHaveBeenCalledTimes(1);
    const options = confirmMock.mock.calls[0]?.[0] as {
      title: string;
      content: React.ReactNode;
      onOk: () => void;
      onCancel: () => void;
    };
    expect(options.title).toContain('quyền');
    expect(options.content).toBeTruthy();

    options.onOk();
    await expect(result).resolves.toBe(true);
  });

  it('cancels installation when the user rejects the requested permissions', async () => {
    const result = requestPackageInstallPermissionConsent(['model.invoke'], translate as never);
    const options = confirmMock.mock.calls[0]?.[0] as { onCancel: () => void };
    options.onCancel();
    await expect(result).resolves.toBe(false);
  });
});
