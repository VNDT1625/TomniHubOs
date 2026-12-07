import { describe, expect, it } from 'vitest';
import { describePackagePermission, describePackagePermissions } from '@/renderer/pages/hub/StoreProductDetail/packagePermissionPresentation';

describe('Store permission explanations', () => {
  it('explains known permissions in plain language with a risk level', () => {
    expect(describePackagePermission('sidebar.sessions')).toMatchObject({
      title: 'Phiên làm việc',
      risk: 'medium',
      riskLabel: 'Trung bình',
    });
    expect(describePackagePermission('model.invoke')).toMatchObject({
      title: 'Sử dụng mô hình AI',
      risk: 'high',
    });
    expect(describePackagePermission('mcp.server.stdio')).toMatchObject({
      title: 'Khởi chạy máy chủ MCP cục bộ',
      risk: 'high',
    });
  });

  it('fails closed for unknown permission identifiers and preserves the raw identifier', () => {
    expect(describePackagePermission('custom.unreviewed.permission')).toMatchObject({
      id: 'custom.unreviewed.permission',
      risk: 'high',
      riskLabel: 'Cao · cần xem xét',
    });
  });

  it('deduplicates permission declarations without dropping any unique permission', () => {
    expect(describePackagePermissions(['model.invoke', 'model.invoke', 'sidebar.sessions'])).toHaveLength(2);
  });
});
