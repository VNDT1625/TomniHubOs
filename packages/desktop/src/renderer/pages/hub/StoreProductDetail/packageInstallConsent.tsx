import { Modal } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import React from 'react';
import PackagePermissionDisclosure from './PackagePermissionDisclosure';

export const requestPackageInstallPermissionConsent = (
  permissions: readonly string[],
  t: TFunction
): Promise<boolean> => {
  if (permissions.length === 0) return Promise.resolve(true);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (approved: boolean): void => {
      if (settled) return;
      settled = true;
      resolve(approved);
    };

    Modal.confirm({
      title: 'Xác nhận quyền trước khi cài',
      content: <PackagePermissionDisclosure permissions={permissions} compact />,
      okText: t('guid.hubHome.storeDetail.install'),
      cancelText: t('common.cancel'),
      onOk: () => finish(true),
      onCancel: () => finish(false),
    });
  });
};
