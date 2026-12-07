/** Downloadable Social surface. Account sessions and native views are owned by the fixed Main host. */
import React from 'react';
import SocialHubPage from '@renderer/pages/social';
import { createPackageMount, type PackageAppMountOptions } from '@package-apps/shared/runtime';

const SocialPackageApp: React.FC<{ options: PackageAppMountOptions }> = () => (
  <div className='size-full min-h-0 overflow-hidden bg-bg-1 text-t-1'>
    <SocialHubPage />
  </div>
);

export const mount = createPackageMount(SocialPackageApp);
