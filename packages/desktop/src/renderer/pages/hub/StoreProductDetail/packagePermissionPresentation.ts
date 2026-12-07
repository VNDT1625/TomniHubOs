export type PackagePermissionRisk = 'low' | 'medium' | 'high';

export type PackagePermissionPresentation = {
  id: string;
  title: string;
  description: string;
  risk: PackagePermissionRisk;
  riskLabel: string;
};

const KNOWN_PERMISSIONS: Record<
  string,
  Omit<PackagePermissionPresentation, 'id'>
> = {
  'sidebar.sessions': {
    title: 'Phiên làm việc',
    description: 'Cho phép đọc danh sách và thông tin phiên hiển thị trong khu vực phiên làm việc của Tomny.',
    risk: 'medium',
    riskLabel: 'Trung bình',
  },
  'model.invoke': {
    title: 'Sử dụng mô hình AI',
    description: 'Cho phép gửi yêu cầu tới mô hình AI đang được cấu hình. Nội dung gửi phụ thuộc vào thao tác và dữ liệu bạn cung cấp cho ứng dụng.',
    risk: 'high',
    riskLabel: 'Cao',
  },
  'mcp.server.stdio': {
    title: 'Khởi chạy máy chủ MCP cục bộ',
    description: 'Cho phép khởi chạy một tiến trình trên máy để cung cấp công cụ. Chỉ cấp khi bạn tin tưởng nhà phát hành và nguồn gói.',
    risk: 'high',
    riskLabel: 'Cao',
  },
};

export const describePackagePermission = (permission: string): PackagePermissionPresentation => {
  const known = KNOWN_PERMISSIONS[permission];
  if (known) return { id: permission, ...known };

  return {
    id: permission,
    title: 'Quyền chưa có mô tả riêng',
    description: 'Tomny chưa có giải thích đã xác minh cho quyền này. Hãy xem xét mã quyền và chỉ tiếp tục nếu bạn hiểu, tin tưởng nguồn gói.',
    risk: 'high',
    riskLabel: 'Cao · cần xem xét',
  };
};

export const describePackagePermissions = (
  permissions: readonly string[]
): PackagePermissionPresentation[] => [...new Set(permissions)].map(describePackagePermission);
