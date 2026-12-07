/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PackageCatalogEntry, PackageSigningKeyPolicy } from './types';
import { REVIEWED_FIRST_PARTY_APPS } from './reviewedFirstPartyCatalog';

const RELEASE_BASE_URL = 'https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1';

export const DEFAULT_PACKAGE_CATALOG_URL = RELEASE_BASE_URL + '/catalog.json';
const CALCULATOR_ARTIFACT_URL = `${RELEASE_BASE_URL}/com.tomni.calculator-1.0.0.tomni-package.json`;

export const FIRST_PARTY_PACKAGE_TRUSTED_KEYS: Readonly<Record<string, string>> = {
  'tomni-store-2026-01':
    '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAfXiwnPqWjZppEgDhGsvk8dZAGKrLuWOglARI0jO+Lls=\n-----END PUBLIC KEY-----\n',
    'tomni-store-2026-02':
    '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAi/hVs+0e8IpjBByOHNww44vumyggLsOLn4p7stxqRTI=\n-----END PUBLIC KEY-----\n',
  'tomni-store-2026-10':
    '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEASb1kUuXgQwwGdipgEpOGdmJgsC92PdhzzRVGMauHYx4=\n-----END PUBLIC KEY-----\n',
  'tomni-store-2026-12':
    '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAeAeZROV0nAQsXY7ak/3oQyfVKcaj/UDOz9kE9In3Ib8=\n-----END PUBLIC KEY-----\n',
};

export const FIRST_PARTY_PACKAGE_SIGNING_POLICIES: Readonly<Record<string, PackageSigningKeyPolicy>> = {
  'tomni-store-2026-01': {
    publicKey: FIRST_PARTY_PACKAGE_TRUSTED_KEYS['tomni-store-2026-01']!,
    publisherId: 'com.tomni',
    trust: 'signed-first-party',
  },
    'tomni-store-2026-02': {
    publicKey: FIRST_PARTY_PACKAGE_TRUSTED_KEYS['tomni-store-2026-02']!,
    publisherId: 'com.tomni',
    trust: 'signed-first-party',
  },
  'tomni-store-2026-10': {
    publicKey: FIRST_PARTY_PACKAGE_TRUSTED_KEYS['tomni-store-2026-10']!,
    publisherId: 'com.tomni',
    trust: 'signed-first-party',
  },
  'tomni-store-2026-12': {
    publicKey: FIRST_PARTY_PACKAGE_TRUSTED_KEYS['tomni-store-2026-12']!,
    publisherId: 'com.tomni',
    trust: 'signed-first-party',
  },
};

/**
 * A legacy default IDE route is not an installable Store product. Allow an IDE
 * artifact only when the catalog explicitly declares a signed first-party
 * download; Main still verifies the signed catalog, artifact and publisher.
 */
export const excludeDefaultSurfaceCatalogEntries = (
  entries: readonly PackageCatalogEntry[]
): readonly PackageCatalogEntry[] => entries.filter((entry) =>
  entry.manifest.id !== 'com.tomni.studio' && (
    entry.manifest.id !== 'com.tomni.ide' ||
    (entry.delivery === 'downloaded-package' && entry.trust === 'signed-first-party')
  )
);

/** Reviewed, immutable offline release fallback; never accepts an expired remote catalog. */
export const createFirstPartyPackageCatalog = (
  calculatorArtifactUrl = CALCULATOR_ARTIFACT_URL
): readonly PackageCatalogEntry[] => [
  ...REVIEWED_FIRST_PARTY_APPS.map((entry) => entry.manifest.id === 'com.tomni.calculator' ? { ...entry, artifactUrl: calculatorArtifactUrl } : entry),
  {
    delivery: 'bundled-package',
    trust: 'trusted-first-party',
    manifest: {
      schemaVersion: 1,
      id: 'com.tomni.theme.obsidian-book',
      publisherId: 'com.tomni',
      name: 'Retroma Obsidian Book UI',
      description: 'A bespoke high-contrast Obsidian Book UI theme package for TomniHubOS.',
      type: 'ui',
      bundleKind: 'single',
      version: '1.0.0',
      engines: { tomni: '>=0.0.0' },
      modules: [],
      contributions: {
        version: 1,
        themes: [
          {
            id: 'retroma-obsidian-book-pkg',
            name: 'Retroma Obsidian Book (Package UI)',
            css: "[data-theme='dark'] { --color-bg-1: #0e1117; --color-bg-2: #161b22; --color-bg-3: #21262d; --color-border-2: #30363d; --color-primary: #58a6ff; }",
          },
        ],
      },
      permissions: [],
      dependencies: [],
      tags: ['ui', 'theme', 'obsidian', 'dark'],
    },
  },
];

export const FIRST_PARTY_PACKAGE_CATALOG = createFirstPartyPackageCatalog();