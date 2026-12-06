/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { app, safeStorage } from 'electron';
import path from 'node:path';
import type { RepoToPackageChatEnvironment } from '@process/extensions/package-manager/repoPackaging';
import { createLocalKeyStore } from '@process/integrations/connections/wiring/localKeys';

/**
 * Host paths and key protection for `/repotopackage`. Packages and the local signing key live in the
 * app's user-data folder, never inside the repository being packaged. When the operating system
 * keystore is available the private key is stored encrypted; otherwise it is stored in a file only the
 * current user can read.
 */
export const createRepoToPackageEnvironment = (workspaceRoot: string | undefined): RepoToPackageChatEnvironment => {
  const userData = app.getPath('userData');
  return {
        workspaceRoot,
    resolveInstalledId: async source => {
      if (source.kind !== 'git') return undefined;
      const bridge = await import('@process/extensions/package-manager/packageBridge');
      const { findInstalledRepoIdentity } = await import('@process/extensions/package-manager/repoPackaging/sourceIdentity');
      const rows = await bridge.getPackageManagerService().list({ installedOnly: true });
      const installed = [];
      for (const row of rows) {
        if (row.installedTrust !== 'local-built') continue;
        const loaded = await bridge.getConnectionRuntime().loadPackage(row.manifest.id);
        if (loaded?.trust === 'local-built' && loaded.adapter.provenance?.kind) {
          const provenance = loaded.adapter.provenance;
          installed.push({ id: loaded.packageId, provenance: { kind: provenance.kind, url: provenance.url, subdirectory: provenance.subdirectory } });
        }
      }
      return findInstalledRepoIdentity(source, installed);
    },
    outputDirectory: path.join(userData, 'tomny-packages'),
    // The package manager reads the same key store, so packaging and verification can never use different keys.
    keyStore: createLocalKeyStore(userData, safeStorage),
  };
};
