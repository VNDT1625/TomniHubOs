import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import PackagePermissionDisclosure from '@/renderer/pages/hub/StoreProductDetail/PackagePermissionDisclosure';

describe('Store package permission disclosure', () => {
  afterEach(cleanup);

  it('shows each declared permission with a human explanation and risk level', () => {
    render(<PackagePermissionDisclosure permissions={['sidebar.sessions', 'model.invoke']} />);
    expect(screen.getByTestId('store-package-permissions')).toBeInTheDocument();
    expect(screen.getByText('Phiên làm việc')).toBeInTheDocument();
    expect(screen.getByText('Sử dụng mô hình AI')).toBeInTheDocument();
    expect(screen.getAllByText(/Rủi ro/)).toHaveLength(2);
  });

  it('marks an unknown permission as high risk instead of hiding it', () => {
    render(<PackagePermissionDisclosure permissions={['custom.unreviewed.permission']} />);
    expect(screen.getByTestId('store-permission-custom.unreviewed.permission')).toBeInTheDocument();
    expect(screen.getByText('Quyền chưa có mô tả riêng')).toBeInTheDocument();
    expect(screen.getByText(/Rủi ro Cao/)).toBeInTheDocument();
  });

  it('states when the package declares no additional permissions', () => {
    render(<PackagePermissionDisclosure permissions={[]} />);
    expect(screen.getByTestId('store-permissions-none')).toBeInTheDocument();
  });
});
