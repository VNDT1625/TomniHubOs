import { Alert, Card, Tag } from '@arco-design/web-react';
import React from 'react';
import { describePackagePermissions } from './packagePermissionPresentation';

type PackagePermissionDisclosureProps = {
  permissions: readonly string[];
  compact?: boolean;
};

const PackagePermissionDisclosure: React.FC<PackagePermissionDisclosureProps> = ({ permissions, compact = false }) => {
  const entries = describePackagePermissions(permissions);
  if (entries.length === 0) {
    return (
      <Alert
        type='success'
        content='Gói không yêu cầu quyền bổ sung được khai báo.'
        data-testid='store-permissions-none'
      />
    );
  }

  return (
    <Card bordered data-testid='store-package-permissions'>
      <div className='mb-3'>
        <h3 className='m-0'>{compact ? 'Quyền ứng dụng yêu cầu' : 'Quyền ứng dụng yêu cầu trước khi cài'}</h3>
        <p className='mt-1 mb-0 text-sm text-t-secondary'>
          Cài đặt không đồng nghĩa với cấp quyền truy cập AI riêng. Quyền chưa có mô tả sẽ được đánh dấu rủi ro cao.
        </p>
      </div>
      <div className='flex flex-col gap-3'>
        {entries.map((entry) => (
          <div
            key={entry.id}
            className='flex flex-col gap-1 border-b border-line pb-3 last:border-b-0 last:pb-0'
            data-testid={`store-permission-${entry.id}`}
          >
            <div className='flex flex-wrap items-center gap-2'>
              <strong>{entry.title}</strong>
              <Tag color={entry.risk === 'high' ? 'red' : entry.risk === 'medium' ? 'orange' : 'green'}>
                Rủi ro {entry.riskLabel}
              </Tag>
            </div>
            <p className='m-0 text-sm'>{entry.description}</p>
            <code className='text-xs text-t-secondary'>{entry.id}</code>
          </div>
        ))}
      </div>
    </Card>
  );
};

export default PackagePermissionDisclosure;
