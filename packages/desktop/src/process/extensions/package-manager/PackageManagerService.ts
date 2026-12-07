/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/* oxlint-disable no-await-in-loop -- recovery transactions must reconcile filesystem and durable registry state in order. */

import { randomUUID } from 'node:crypto';
import { access, lstat, mkdir, readFile, readdir, realpath, rename, rmdir, rm } from 'node:fs/promises';
import path from 'node:path';
import semver from 'semver';
import {
  isPackageCompatible,
  parseCommerceOrderLifecycle,
  parsePackageManifest,
  parseProductOffer,
  packageBuildProvenanceSchema,
} from '../../../common/packages/manifest';
import {
  PackageOperationError,
  resolvePackageDependencyResult,
  toPackageOperationFailure,
} from '../../../common/packages/dependencyResolver';
import type {
  CommerceOrderLifecycle,
  InstalledPackageRecord,
  PackageCatalogEntry,
  PackageAsset,
  PackageContributionChangedEvent,
  PackageContributionDiagnostic,
  PackageContributionState,
  PackageDependencyResolutionCandidate,
  PackageLifecycleState,
  PackageListFilter,
  PackageManifest,
  PackageListing,
  PackagePublicErrorCode,
  PackageTrust,
  PackageSearchRequest,
  PackageStateChangedEvent,
} from '../../../common/packages/types';
import {
  computeArtifactIntegrity,
  copyArtifactSecurely,
  isPathInside,
  isSetupOutputPath,
  packageArtifactManifestsMatch,
  readArtifactManifest,
  verifyArtifactSignature,
} from './artifactSecurity';
import { JsonPackageStateStore, type PackageStateStore } from './packageStore';
import { downloadPackageArtifact } from './packageDownloader';
import { PackageContributionRegistry, PackageContributionRegistryError } from './contributionRegistry';
import { retainVerifiedRemoteStoreArtifactBinding, verifiedRemoteStoreArtifactBindingFor } from './remoteCatalog';
const LOCAL_DEV_STORE_KEY_ID = 'tomni-store-dev-local';

export type PackageSandboxMutationLease = {
  release: () => void;
};

/**
 * Main-only authorization to execute one already-verified package payload file.
 * This must never be sent through IPC or exposed to a renderer.
 */
export type PackageRuntimeEntryLease = Readonly<{
  entryPath: string;
  identity: Readonly<{
    packageId: string;
    packageVersion: string;
    publisherId: string;
    artifactIntegrity: string;
  }>;
  release: () => void;
}>;

/**
 * Main-process Store admission input. It is deliberately separate from package
 * signature, trust, permission, and sandbox evaluation.
 */
export type PaidPackageActivationAdmission = Readonly<{
  lifecycle: unknown;
}>;

export type PaidPackageActivationRequirement = Readonly<{
  accountId: string;
  offerId: string;
}>;

export type PackageManagerServiceDeps = {
  rootDir: string;
  appVersion: string;
  catalog: readonly PackageCatalogEntry[];
  trustedKeys?: Readonly<Record<string, string>>;
  /**
   * Public keys of this machine's own packager (key ids start with `local:`). They verify only `local-built`
   * packages and are never consulted for Store or first-party packages, so a local key cannot impersonate a Store key.
   */
  localTrustedKeys?: Readonly<Record<string, string>>;
  /**
   * Whether a local key id was revoked (`LocalSigningKeys.isRevoked`). A `local-built` package signed with a revoked key
   * is `unsigned-revoked`: it stays installed, is never verified or trusted as signed. Defaults to no revoked key.
   */
  isRevokedLocalKey?: (keyId: string) => boolean;
  /** Keys pinned to Tomni's protected package namespace; generic store keys cannot elevate this trust tier. */
  firstPartyTrustedKeys?: Readonly<Record<string, string>>;
  stateStore?: PackageStateStore;
  now?: () => number;
  randomId?: () => string;
  readAssetFile?: (assetPath: string) => Promise<string>;
  resolveArtifactUrl?: (url: string) => string;
  allowLocalArtifactUrls?: boolean;
  /** Optional Main-owned local artifact transport for isolated development profiles. */
  readArtifactBytes?: (url: string) => Promise<Buffer | undefined>;
  /** Compiled-in first-party metadata for reconciliation, never a source of executable payload bytes. */
  firstPartyCatalog?: readonly PackageCatalogEntry[];
  contributionHostApiVersion?: string;
  isPackageSandboxActive?: (packageId: string) => boolean | Promise<boolean>;
  reservePackageSandboxMutation?: (packageId: string) => PackageSandboxMutationLease | undefined;
  /** Force-invalidates all active sandbox runtimes when a signed Store revocation is reconciled. */
  revokePackageSandbox?: (packageId: string) => void | Promise<void>;
  /**
   * Stops Main-owned persistent package endpoints before a payload mutation waits
   * for their verified artifact-read leases. This is not a package callback.
   */
  quiescePackageRuntime?: (packageId: string) => Promise<void>;
  /** Reconciles a fixed host against the durable post-mutation state on success or failure. */
  resumePackageRuntime?: (packageId: string) => Promise<void>;
  /**
   * Declares the commercial owner and offer for a paid package. Returning
   * undefined keeps the package on the ordinary free activation path.
   */
  paidPackageActivationRequirement?: (entry: PackageCatalogEntry) => PaidPackageActivationRequirement | undefined;

  catalogLoader?: () => Promise<readonly PackageCatalogEntry[]>;
};

/** Options for a manual re-download. `admission` applies to the enable step, exactly as it does for `enable`. */
export type PackageRedownloadOptions = Readonly<{
  enable?: boolean;
  admission?: PaidPackageActivationAdmission;
}>;

/**
 * Durable install or uninstall of a package record, emitted after the change is committed to `installed.json`.
 * `removed` means the record no longer exists. Trust and delivery are the record's values at the time of the change, so
 * a subscriber can filter Store packages without reading the state file.
 */
export type PackageRecordCommittedEvent = Readonly<{
  id: string;
  kind: 'installed' | 'removed';
  version: string;
  trust: InstalledPackageRecord['trust'];
  delivery: InstalledPackageRecord['delivery'];
}>;

export type PackageManagerService = {
  initialize: () => Promise<void>;

  refreshCatalog: () => Promise<PackageListing[]>;
  list: (filter?: PackageListFilter) => Promise<PackageListing[]>;
  search: (request: PackageSearchRequest) => Promise<PackageListing[]>;
  status: (id: string) => Promise<PackageListing>;
  install: (id: string, admission?: PaidPackageActivationAdmission) => Promise<PackageListing>;
  enable: (id: string, admission?: PaidPackageActivationAdmission) => Promise<PackageListing>;
  disable: (id: string) => Promise<PackageListing>;
  rollback: (id: string) => Promise<PackageListing>;
  uninstall: (id: string) => Promise<PackageListing>;
  /**
   * Admits a package directory built on this machine (signed with a local key) to the catalog as `local-built`.
   * It does not install or enable anything; call `install` afterwards. The path must come from Main, never a renderer.
   */
  registerLocalPackage: (sourceDirectory: string) => Promise<PackageListing>;
  /**
   * Marks installed `local-built` packages whose local signing key was revoked as `unsigned-revoked`. Returns how many
   * changed. Call it right after revoking a local key, then sync the connection registry.
   */
  reconcileLocalKeyRevocations: () => Promise<number>;
  contributions: () => Promise<PackageContributionState>;
  readAsset: (id: string, assetPath: string) => Promise<PackageAsset>;
  /**
   * Main-only lease for a fixed host registry entry. Callers must never accept
   * the path from a package manifest, renderer, or other untrusted input.
   */
  acquireVerifiedRuntimeEntry: (id: string, assetPath: string) => Promise<PackageRuntimeEntryLease>;
  /**
   * Manual repair of a Store package whose payload folder is missing (`needs-download`). Only a person's request reaches
   * it: startup never downloads. The payload comes from the normal Store download and verification.
   */
  redownloadPackage: (id: string, options?: PackageRedownloadOptions) => Promise<PackageListing>;
  /**
   * Post-commit notice for each durable install and uninstall. A crashed or rolled-back mutation emits nothing; an
   * uninstall emits `removed`.
   */
  onRecordCommitted: (listener: (event: PackageRecordCommittedEvent) => void) => () => void;
  onStateChanged: (listener: (event: PackageStateChangedEvent) => void) => () => void;
  onContributionsChanged: (listener: (event: PackageContributionChangedEvent) => void) => () => void;
};

type OperationKind = 'installing' | 'enabling' | 'disabling' | 'rolling-back' | 'uninstalling';
type RunningOperation = { kind: OperationKind; promise: Promise<PackageListing> };
type AssetReadLeaseState = {
  activeReaders: number;
  waitForReaders: Promise<void>;
  resolveWhenIdle: () => void;
};
type ArtifactInstallTransaction = {
  rollback: () => Promise<void>;
  finalize: () => Promise<void>;
};

const noArtifactTransaction = (): ArtifactInstallTransaction => ({
  rollback: async () => undefined,
  finalize: async () => undefined,
});

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const PACKAGE_PUBLIC_ERROR_CODES = new Set<PackagePublicErrorCode>([
  'PACKAGE_DEPENDENCY_MISSING',
  'PACKAGE_DEPENDENCY_DISABLED',
  'PACKAGE_DEPENDENCY_INCOMPATIBLE_VERSION',
  'PACKAGE_DEPENDENCY_CYCLE',
  'PACKAGE_DEPENDENCY_QUARANTINED',
  'PACKAGE_PAYLOAD_INCONSISTENT',
  'PACKAGE_PAYLOAD_MISSING',
  'PACKAGE_CORE_REPAIR_REQUIRED',
  'PACKAGE_CATALOG_AUTHORITY_REQUIRED',
  'PACKAGE_OPERATION_FAILED',
  'PACKAGE_QUARANTINED',
  'PACKAGE_CATALOG_REVOKED',
]);

const publicErrorCode = (
  state: PackageLifecycleState,
  lastError: string | undefined
): PackagePublicErrorCode | undefined => {
  if (lastError && PACKAGE_PUBLIC_ERROR_CODES.has(lastError as PackagePublicErrorCode)) {
    return lastError as PackagePublicErrorCode;
  }
  if (state === 'needs-download') return 'PACKAGE_PAYLOAD_MISSING';
  if (state === 'quarantined') return 'PACKAGE_QUARANTINED';
  return lastError ? 'PACKAGE_OPERATION_FAILED' : undefined;
};

const MAX_RUNTIME_ASSET_BYTES = 50 * 1024 * 1024;
const MAX_CONCURRENT_RUNTIME_ASSET_READS = 4;

const REVIEW_FINGERPRINT = /^sha256-[a-f0-9]{64}$/;
const REVIEWER_ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{2,127}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasOnlyKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const actualKeys = Object.keys(value);
  return actualKeys.length === keys.length && actualKeys.every((key) => keys.includes(key));
};

/**
 * Paid downloaded artifacts must carry the exact Store-root-signed review
 * decision that the remote catalog parser accepted. This repeats a strict
 * boundary check before activation because persisted/static catalog input is
 * still untrusted at this execution seam.
 */
const assertTrustedPaidArtifactPublicationReview = (entry: PackageCatalogEntry): void => {
  const review: unknown = entry.publicationReview;
  if (
    !isRecord(review) ||
    review.schemaVersion !== 2 ||
    typeof review.fingerprint !== 'string' ||
    !REVIEW_FINGERPRINT.test(review.fingerprint) ||
    typeof review.artifactIntegrity !== 'string' ||
    review.artifactIntegrity !== entry.manifest.artifact?.integrity ||
    typeof review.reviewedAt !== 'string' ||
    !Number.isFinite(Date.parse(review.reviewedAt))
  ) {
    throw new Error('Paid package ' + entry.manifest.id + ' has no valid trusted Store publication review.');
  }
  if (
    review.disposition === 'auto-approved' &&
    hasOnlyKeys(review, ['schemaVersion', 'disposition', 'fingerprint', 'artifactIntegrity', 'reviewedAt'])
  ) {
    return;
  }
  if (
    review.disposition === 'human-approved' &&
    hasOnlyKeys(review, [
      'schemaVersion',
      'disposition',
      'fingerprint',
      'artifactIntegrity',
      'reviewedAt',
      'reviewerId',
    ]) &&
    typeof review.reviewerId === 'string' &&
    REVIEWER_ID.test(review.reviewerId)
  ) {
    return;
  }
  throw new Error('Paid package ' + entry.manifest.id + ' has no valid trusted Store publication review.');
};

const assertEntryNotRevoked = (entry: PackageCatalogEntry): void => {
  if (entry.revocation) throw new Error(`Package ${entry.manifest.id} has been revoked by the Store catalog.`);
};

/** A catalog revocation is bound to a signed artifact, never just a mutable package identity. */
const isExactRevokedArtifact = (catalogManifest: PackageManifest, installedManifest: PackageManifest): boolean =>
  catalogManifest.artifact !== undefined &&
  installedManifest.artifact !== undefined &&
  packageArtifactManifestsMatch(catalogManifest, installedManifest);

/**
 * Store search must only promote a locally usable package after the query has
 * already matched it. A disabled, incompatible, or unhealthy installation is
 * still a search result, but is not a ready local Surface.
 */
const isReadyInstalledSearchResult = (listing: PackageListing): boolean =>
  listing.state === 'installed' && listing.enabled && listing.compatible && listing.lastError === undefined;

const compareSearchResults = (left: PackageListing, right: PackageListing): number => {
  const readinessDifference = Number(isReadyInstalledSearchResult(right)) - Number(isReadyInstalledSearchResult(left));
  if (readinessDifference !== 0) return readinessDifference;

  const nameDifference = left.manifest.name.localeCompare(right.manifest.name);
  if (nameDifference !== 0) return nameDifference;
  return left.manifest.id.localeCompare(right.manifest.id);
};

/**
 * A `local-built` entry is built and signed on this machine, so it gets the least privilege: no protected namespace,
 * no privileged runtime, no Main contribution, no paid offer, and it must come from a directory, never a catalog URL.
 */
const assertLocalBuiltEntry = (entry: PackageCatalogEntry): void => {
  const { manifest } = entry;
  if (entry.delivery !== 'downloaded-package' || !entry.sourceDirectory || entry.artifactUrl !== undefined) {
    throw new Error(`Local package ${manifest.id} must be installed from a local directory.`);
  }
  if (manifest.publisherId === 'com.tomni' || manifest.id.toLowerCase().startsWith('com.tomni.')) {
    throw new Error(`Local package ${manifest.id} cannot use the protected com.tomni namespace.`);
  }
  if (manifest.modules.some((module) => module.runtime === 'trusted-react')) {
    throw new Error(`Local package ${manifest.id} cannot use the trusted-react runtime.`);
  }
  if ((manifest.mainContributions?.length ?? 0) > 0) {
    throw new Error(`Local package ${manifest.id} cannot declare Main contributions.`);
  }
  if (entry.offer !== undefined) throw new Error(`Local package ${manifest.id} cannot carry a paid offer.`);
};

export const createPackageManagerService = (deps: PackageManagerServiceDeps): PackageManagerService => {
  if (!path.isAbsolute(deps.rootDir)) throw new Error('Package root directory must be absolute.');
  if (!semver.valid(deps.appVersion)) throw new Error(`Invalid Tomni version: ${deps.appVersion}`);

  const catalog = new Map<string, PackageCatalogEntry>();
  /** Packages admitted by `registerLocalPackage`; a catalog refresh keeps them and never lets them shadow a catalog id. */
  const localEntries = new Map<string, PackageCatalogEntry>();
  const replaceCatalog = (rawEntries: readonly PackageCatalogEntry[]): void => {
    const next = new Map<string, PackageCatalogEntry>();
    for (const rawEntry of rawEntries) {
      const manifest = parsePackageManifest(rawEntry.manifest);
      const offer = rawEntry.offer === undefined ? undefined : parseProductOffer(rawEntry.offer);
      const entry = retainVerifiedRemoteStoreArtifactBinding(rawEntry, {
        ...rawEntry,
        manifest,
        ...(offer ? { offer } : {}),
      });
      if (next.has(entry.manifest.id)) throw new Error(`Duplicate package catalog id: ${entry.manifest.id}`);
      if (
        offer !== undefined &&
        (offer.package.packageId !== manifest.id ||
          offer.package.packageVersion !== manifest.version ||
          offer.package.publisherId !== manifest.publisherId)
      ) {
        throw new Error(`Package ${manifest.id} has an offer for a different package identity.`);
      }
      if (entry.trust === 'local-built') {
        throw new Error(`Package ${entry.manifest.id} cannot claim local-built trust from a catalog.`);
      }
      // Incomplete development provenance is not an installable catalog entry.
      if (
        entry.trust === 'dev-signed' &&
        !packageBuildProvenanceSchema.safeParse(entry.manifest.buildProvenance).success
      ) {
        continue;
      }
      const isLocalDevSigned =
        deps.allowLocalArtifactUrls === true &&
        entry.delivery === 'downloaded-package' &&
        entry.trust === 'dev-signed' &&
        entry.manifest.publisherId === 'com.tomni' &&
        entry.manifest.artifact?.signature.keyId === LOCAL_DEV_STORE_KEY_ID &&
        packageBuildProvenanceSchema.safeParse(entry.manifest.buildProvenance).success &&
        typeof deps.trustedKeys?.[LOCAL_DEV_STORE_KEY_ID] === 'string';
      if (entry.manifest.artifact?.signature.keyId === LOCAL_DEV_STORE_KEY_ID && !isLocalDevSigned) {
        throw new Error(`Package ${entry.manifest.id} cannot use the local development Store key as production trust.`);
      }

      if (
        entry.delivery === 'downloaded-package' &&
        entry.trust !== 'signed-store' &&
        entry.trust !== 'signed-first-party' &&
        !isLocalDevSigned
      ) {
        throw new Error(`Downloaded package ${entry.manifest.id} must use signed package trust.`);
      }
      if (entry.installScope && entry.installScope !== 'core' && entry.installScope !== 'optional') {
        throw new Error(`Package ${entry.manifest.id} has an invalid installation scope.`);
      }
      if (
        entry.revocation &&
        (entry.revocation.schemaVersion !== 1 ||
          !/^[A-Z][A-Z0-9_]{2,63}$/.test(entry.revocation.reasonCode) ||
          !Number.isFinite(Date.parse(entry.revocation.revokedAt)))
      ) {
        throw new Error(`Package ${entry.manifest.id} has an invalid catalog revocation.`);
      }
      next.set(entry.manifest.id, entry);
    }
    catalog.clear();
    for (const [id, entry] of next) catalog.set(id, entry);
    for (const [id, entry] of localEntries) if (!catalog.has(id)) catalog.set(id, entry);
  };
  replaceCatalog(deps.catalog);

  const rootDir = path.resolve(deps.rootDir);
  const packagesDir = path.join(rootDir, 'packages');
  const stagingDir = path.join(rootDir, '.staging');
  const trashDir = path.join(rootDir, '.trash');
  const downloadsDir = path.join(rootDir, '.downloads');
  const stateStore = deps.stateStore ?? new JsonPackageStateStore(path.join(rootDir, 'installed.json'));
  const trustedKeys = deps.trustedKeys ?? {};
  const firstPartyTrustedKeys = deps.firstPartyTrustedKeys ?? {};
  const localTrustedKeys = deps.localTrustedKeys ?? {};
  const isRevokedLocalKey = deps.isRevokedLocalKey ?? ((): boolean => false);
  for (const keyId of Object.keys(localTrustedKeys)) {
    if (!keyId.startsWith('local:') || keyId in trustedKeys || keyId in firstPartyTrustedKeys) {
      throw new Error(`Local package key id is not allowed: ${keyId}`);
    }
  }
  /** Each trust tier receives only its own keys; the local development Store key is never a production Store key. */
  const keysFor = (trust: PackageTrust | undefined): Readonly<Record<string, string>> => {
    if (trust === 'local-built') return localTrustedKeys;
    if (trust === 'dev-signed') {
      const key = trustedKeys[LOCAL_DEV_STORE_KEY_ID];
      return key === undefined ? {} : { [LOCAL_DEV_STORE_KEY_ID]: key };
    }
    // Build this view at verification time so live key withdrawal remains effective.
    return Object.fromEntries(Object.entries(trustedKeys).filter(([keyId]) => keyId !== LOCAL_DEV_STORE_KEY_ID));
  };

  const now = deps.now ?? Date.now;
  const randomId = deps.randomId ?? randomUUID;
  const readAssetFile = deps.readAssetFile ?? ((assetPath: string): Promise<string> => readFile(assetPath, 'utf8'));
  const transientStates = new Map<string, PackageLifecycleState>();
  /**
   * Listing snapshots of packages removed in this session. A removed package that is no longer in the catalog
   * has no entry left to build a listing from, so uninstall stays idempotent and status stays answerable.
   */
  const removedListings = new Map<string, PackageListing>();
  const operations = new Map<string, RunningOperation>();
  const assetReadLeases = new Map<string, AssetReadLeaseState>();
  const inFlightAssetReads = new Map<string, Promise<PackageAsset>>();
  let mutationQueue: Promise<void> = Promise.resolve();
  const listeners = new Set<(event: PackageStateChangedEvent) => void>();
  const contributionListeners = new Set<(event: PackageContributionChangedEvent) => void>();
  const recordListeners = new Set<(event: PackageRecordCommittedEvent) => void>();
  const contributionRegistry = new PackageContributionRegistry(deps.contributionHostApiVersion);
  let contributionDiagnostics: PackageContributionDiagnostic[] = [];
  let reconciliationDiagnostics: PackageContributionDiagnostic[] = [];

  const contributionState = (): PackageContributionState => ({
    snapshot: contributionRegistry.read(),
    diagnostics: structuredClone([...reconciliationDiagnostics, ...contributionDiagnostics]),
  });

  const clearContributionDiagnostic = (packageId: string): void => {
    contributionDiagnostics = contributionDiagnostics.filter((diagnostic) => diagnostic.packageId !== packageId);
  };

  const clearReconciliationDiagnostic = (packageId: string): void => {
    reconciliationDiagnostics = reconciliationDiagnostics.filter((diagnostic) => diagnostic.packageId !== packageId);
  };

  const emit = (id: string, state: PackageLifecycleState, error?: PackagePublicErrorCode): void => {
    const event = Object.freeze(error ? { id, state, error } : { id, state });
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        console.error('[PackagePlatform] State listener failed.');
      }
    }
  };

  /**
   * Called only after the durable record changed. A listener failure is logged and never reverts the committed change.
   */
  const emitRecordCommitted = (event: PackageRecordCommittedEvent): void => {
    const frozen = Object.freeze({ ...event });
    for (const listener of recordListeners) {
      try {
        listener(frozen);
      } catch {
        console.error('[PackagePlatform] Record listener failed.');
      }
    }
  };

  const emitContributionChanged = (): void => {
    const event = Object.freeze({ revision: contributionRegistry.read().revision });
    for (const listener of contributionListeners) {
      try {
        listener(event);
      } catch {
        console.error('[PackagePlatform] Contribution listener failed.');
      }
    }
  };

  const installedEntryFor = (id: string): PackageCatalogEntry | undefined => {
    const installed = stateStore.get(id);
    if (!installed?.manifest || !installed.trust) return undefined;
    return {
      manifest: installed.manifest,
      delivery: installed.delivery,
      trust: installed.trust,
      ...(installed.publicationReview ? { publicationReview: installed.publicationReview } : {}),
      installScope: installed.provenance?.scope,
    };
  };

  const provenanceFor = (
    entry: Pick<PackageCatalogEntry, 'delivery' | 'installScope' | 'manifest'>,
    fallbackScope?: 'core' | 'optional'
  ): NonNullable<InstalledPackageRecord['provenance']> => {
    const integrity = entry.manifest.artifact?.integrity;
    return {
      source: entry.delivery === 'downloaded-package' ? 'store' : 'bundled',
      scope: entry.installScope ?? fallbackScope ?? 'optional',
      version: entry.manifest.version,
      ...(integrity ? { integrity } : {}),
      ...(entry.manifest.buildProvenance ? { buildProvenance: entry.manifest.buildProvenance } : {}),
    };
  };

  const entryFor = (id: string): PackageCatalogEntry => {
    const entry = catalog.get(id) ?? installedEntryFor(id);
    if (!entry) throw new Error(`Unknown package: ${id}`);
    return entry;
  };

  /**
   * Commercial admission is evaluated before an install or enable mutation and
   * never changes the technical package admission path.
   */
  const assertPaidPackageActivationAdmission = (
    entry: PackageCatalogEntry,
    admission: PaidPackageActivationAdmission | undefined
  ): void => {
    const requirement = deps.paidPackageActivationRequirement?.(entry);
    const catalogRequiresPurchase = entry.offer?.active === true && entry.offer.price.amountMinor > 0;
    if (requirement === undefined && !catalogRequiresPurchase) return;
    if (requirement === undefined) {
      throw new Error(`Paid package ${entry.manifest.id} has no account-bound Store commercial authority.`);
    }
    if (admission === undefined) {
      throw new Error(`Paid package ${entry.manifest.id} requires an active Store acquisition grant.`);
    }

    let lifecycle: CommerceOrderLifecycle;
    try {
      lifecycle = parseCommerceOrderLifecycle(admission.lifecycle);
    } catch {
      throw new Error(`Paid package ${entry.manifest.id} has invalid Store commercial admission.`);
    }
    const grant = lifecycle.activeGrant;
    const entitlement = lifecycle.entitlement;
    const packageMatches = (identity: typeof lifecycle.order.offer.package): boolean =>
      identity.packageId === entry.manifest.id &&
      identity.packageVersion === entry.manifest.version &&
      identity.publisherId === entry.manifest.publisherId;
    const expired = (timestamp: string | undefined): boolean =>
      timestamp !== undefined && Date.parse(timestamp) <= now();

    if (
      lifecycle.order.state !== 'paid' ||
      entitlement?.state !== 'active' ||
      grant === undefined ||
      grant.accountId !== requirement.accountId ||
      grant.offerId !== requirement.offerId ||
      !packageMatches(lifecycle.order.offer.package) ||
      !packageMatches(entitlement.package) ||
      !packageMatches(grant.package) ||
      grant.entitlementId !== entitlement.entitlementId ||
      expired(entitlement.expiresAt) ||
      expired(grant.expiresAt)
    ) {
      throw new Error(`Paid package ${entry.manifest.id} lacks an active Store acquisition grant.`);
    }
    if (entry.delivery === 'downloaded-package') {
      assertTrustedPaidArtifactPublicationReview(entry);
    }
  };

  const listingFor = (entry: PackageCatalogEntry): PackageListing => {
    const installed = stateStore.get(entry.manifest.id);
    const transient = transientStates.get(entry.manifest.id);
    const lastError = installed ? publicErrorCode(installed.state, installed.lastError) : undefined;
    return {
      manifest: structuredClone(entry.manifest),
      delivery: entry.delivery,
      trust: entry.trust,
      ...(entry.offer ? { offer: structuredClone(entry.offer) } : {}),
      ...(entry.publicationReview ? { publicationReview: structuredClone(entry.publicationReview) } : {}),
      ...(entry.revocation ? { revoked: true } : {}),
      state: transient ?? installed?.state ?? 'available',
      ...(installed?.version ? { installedVersion: installed.version } : {}),
      ...(installed?.manifest ? { installedManifest: structuredClone(installed.manifest) } : {}),
            ...(installed?.trust ? { installedTrust: installed.trust } : {}),
      ...(installed?.publicationReview
        ? { installedPublicationReview: structuredClone(installed.publicationReview) }
        : {}),
      ...(installed?.provenance ? { installedProvenance: structuredClone(installed.provenance) } : {}),
      ...(installed?.previousVersion ? { previousVersion: installed.previousVersion } : {}),
      updateAvailable: installed?.state === 'installed' && semver.gt(entry.manifest.version, installed.version),
      compatible: isPackageCompatible(entry.manifest, deps.appVersion),
      enabled: installed?.enabled ?? false,
      ...(lastError ? { lastError } : {}),
    };
  };

  const safeRemove = async (target: string, boundary: string): Promise<void> => {
    const resolvedBoundary = path.resolve(boundary);
    const resolvedTarget = path.resolve(target);
    if (resolvedTarget === resolvedBoundary || !isPathInside(resolvedBoundary, resolvedTarget)) {
      throw new Error(`Refusing to remove path outside package transaction directory: ${resolvedTarget}`);
    }
    await rm(resolvedTarget, { recursive: true, force: true });
  };

  const assertOwnedPayloadSafeForUninstall = async (packageRoot: string, payloadPath = packageRoot): Promise<void> => {
    const isPackageRoot = payloadPath === packageRoot;
    const [packagesRoot, resolvedPackageRoot, resolvedPayload, packageRootStat, payloadStat] = await Promise.all([
      realpath(packagesDir),
      realpath(packageRoot),
      realpath(payloadPath),
      lstat(packageRoot),
      lstat(payloadPath),
    ]);
    if (
      !packageRootStat.isDirectory() ||
      packageRootStat.isSymbolicLink() ||
      !payloadStat.isDirectory() ||
      payloadStat.isSymbolicLink() ||
      !isPathInside(packagesRoot, resolvedPackageRoot) ||
      (!isPackageRoot && !isPathInside(resolvedPackageRoot, resolvedPayload))
    ) {
      throw new Error('Refusing to uninstall a package payload containing a symbolic link or escaping its owned root.');
    }
  };

  const exists = async (target: string): Promise<boolean> => {
    try {
      await access(target);
      return true;
    } catch {
      return false;
    }
  };

  const recoverTrashedPackage = async (trashed: string): Promise<void> => {
    let packageId: string | undefined;
    let version: string | undefined;
    let wholePackage = false;
    try {
      const manifest = await readArtifactManifest(trashed);
      packageId = manifest.id;
      version = manifest.version;
    } catch {
      const packageIds = new Set<string>();
      for (const child of await readdir(trashed, { withFileTypes: true })) {
        if (!child.isDirectory()) continue;
        try {
          packageIds.add((await readArtifactManifest(path.join(trashed, child.name))).id);
        } catch {
          // Older or incomplete versions may not contain a readable manifest.
        }
      }
      if (packageIds.size === 1) {
        packageId = packageIds.values().next().value;
        wholePackage = true;
      }
    }

    if (!packageId) {
      await safeRemove(trashed, trashDir);
      return;
    }
    const record = stateStore.get(packageId);
    // Only downloaded packages own payload directories. A stale transaction entry
    // must not manufacture package storage for a bundled or legacy record.
    if (!record || record.delivery !== 'downloaded-package') {
      await safeRemove(trashed, trashDir);
      return;
    }
    const target = wholePackage ? path.join(packagesDir, packageId) : path.join(packagesDir, packageId, version!);
    const shouldRestore = wholePackage || record.version === version || record.previousVersion === version;
    if (shouldRestore && !(await exists(target))) {
      await mkdir(path.dirname(target), { recursive: true });
      await rename(trashed, target);
      return;
    }
    await safeRemove(trashed, trashDir);
  };

    // Install scope is catalog authority, not durable local state: tampered provenance must never turn an optional Store app into a core package.
  const isCorePackage = (record: InstalledPackageRecord): boolean => catalog.get(record.id)?.installScope === 'core';

  /**
   * A downloaded Store package (signed-store or signed-first-party) that the catalog still offers as an artifact to
   * download. Only these packages are downloaded again when their payload folder is missing. Repo-converted and local
   * packages have no Store artifact and keep the quarantine path.
   */
  const isRedownloadableStorePackage = (record: InstalledPackageRecord): boolean => {
    if (isCorePackage(record) || record.delivery !== 'downloaded-package') return false;
    if (record.trust !== 'signed-store' && record.trust !== 'signed-first-party') return false;
    const entry = catalog.get(record.id);
    return (
      entry !== undefined &&
      entry.delivery === 'downloaded-package' &&
      entry.trust === record.trust &&
      entry.artifactUrl !== undefined
    );
  };

  const recordReconciliationFailure = async (
    record: InstalledPackageRecord
  ): Promise<{ state: PackageLifecycleState; code: PackagePublicErrorCode }> => {
    const core = isCorePackage(record);
    // A missing payload folder is not tampering: a Store package is downloaded again. A present but changed payload
    // stays quarantined.
    const missingPayload = !core && !(await exists(path.join(packagesDir, record.id, record.version)));
    const redownload = missingPayload && isRedownloadableStorePackage(record);
    const state = core ? 'failed' : redownload ? 'needs-download' : 'quarantined';
    const code = core
      ? 'PACKAGE_CORE_REPAIR_REQUIRED'
      : redownload
        ? 'PACKAGE_PAYLOAD_MISSING'
        : 'PACKAGE_PAYLOAD_INCONSISTENT';
    await stateStore.save({
      ...record,
      state,
      enabled: false,
      updatedAt: now(),
      lastError: code,
    });
    clearReconciliationDiagnostic(record.id);
    reconciliationDiagnostics.push({
      packageId: record.id,
      code: core ? 'core-repair-required' : redownload ? 'payload-missing' : 'payload-inconsistent',
      failure: { phase: 'restore', code },
    });
    return { state, code };
  };

  type OwnedPayloadEvidence = Pick<InstalledPackageRecord, 'manifest' | 'provenance' | 'trust'>;

  const isSignedByPinnedFirstPartyKey = (manifest: PackageManifest): boolean => {
    const keyId = manifest.artifact?.signature.keyId;
    if (!keyId) return false;
    const pinnedKey = firstPartyTrustedKeys[keyId];
    return pinnedKey !== undefined && pinnedKey === trustedKeys[keyId];
  };

  /** A local-built payload whose signing key was revoked. Such a payload is never verified as signed again. */
  const isRevokedLocalPayload = (manifest: PackageManifest | undefined, trust: PackageTrust | undefined): boolean => {
    const keyId = manifest?.artifact?.signature.keyId;
    return (
      (trust === 'local-built' || trust === 'unsigned-revoked') &&
      keyId !== undefined &&
      keyId.startsWith('local:') &&
      isRevokedLocalKey(keyId)
    );
  };

  const reconcileOwnedPayload = async (
    record: InstalledPackageRecord,
    version: string,
    evidence: OwnedPayloadEvidence
  ) => {
    const payloadPath = path.join(packagesDir, record.id, version);
    if (!(await exists(payloadPath))) throw new Error('Owned package payload is missing.');

    const manifest = await readArtifactManifest(payloadPath);
    if (manifest.id !== record.id || manifest.version !== version) {
      throw new Error('Owned package payload does not match its registry identity.');
    }
    if (evidence.manifest && !packageArtifactManifestsMatch(evidence.manifest, manifest)) {
      throw new Error('Owned package payload does not match its durable registry manifest.');
    }
    const revokedLocalKey = isRevokedLocalPayload(manifest, evidence.trust);
    if (evidence.trust === 'unsigned-revoked' && !revokedLocalKey) {
      throw new Error('Owned package payload is not signed by a revoked local key.');
    }
    if (!revokedLocalKey) verifyArtifactSignature(manifest, keysFor(evidence.trust));
    // A sealed payload is hashed without setup output (see SETUP_OUTPUT_RULE_VERSION); every shipped file is exact.
    const integrity = await computeArtifactIntegrity(payloadPath, undefined, { setupOutputs: 'exclude' });
    if (integrity.integrity !== manifest.artifact?.integrity || integrity.sizeBytes !== manifest.artifact.sizeBytes) {
      throw new Error('Owned package payload integrity verification failed.');
    }

    const durableFirstPartyIdentity =
      evidence.trust === 'signed-first-party' &&
      evidence.manifest !== undefined &&
      packageArtifactManifestsMatch(evidence.manifest, manifest) &&
      manifest.publisherId === 'com.tomni' &&
      isSignedByPinnedFirstPartyKey(manifest) &&
      evidence.provenance?.scope !== undefined &&
      evidence.provenance.version === manifest.version &&
      evidence.provenance.integrity === manifest.artifact?.integrity;
    const durableDevIdentity =
      evidence.trust === 'dev-signed' &&
      deps.allowLocalArtifactUrls === true &&
      evidence.manifest !== undefined &&
      packageArtifactManifestsMatch(evidence.manifest, manifest) &&
      manifest.publisherId === 'com.tomni' &&
      manifest.artifact?.signature.keyId === LOCAL_DEV_STORE_KEY_ID &&
      keysFor('dev-signed')[LOCAL_DEV_STORE_KEY_ID] !== undefined &&
      packageBuildProvenanceSchema.safeParse(manifest.buildProvenance).success &&
      evidence.provenance?.buildProvenance !== undefined &&
      JSON.stringify(evidence.provenance.buildProvenance) === JSON.stringify(manifest.buildProvenance) &&
      evidence.provenance.source === 'store' &&
      evidence.provenance.scope === 'optional' &&
      evidence.provenance.version === manifest.version &&
      evidence.provenance.integrity === manifest.artifact?.integrity;
    if (evidence.trust === 'dev-signed' && !durableDevIdentity) {
      throw new Error('Owned development Store payload is missing valid durable provenance.');
    }
    const trust: PackageTrust = durableFirstPartyIdentity
      ? 'signed-first-party'
      : durableDevIdentity
        ? 'dev-signed'
        : revokedLocalKey
          ? 'unsigned-revoked'
          : evidence.trust === 'local-built'
            ? 'local-built'
            : 'signed-store';
    const provenance =
      evidence.provenance?.scope &&
      evidence.provenance.version === manifest.version &&
      evidence.provenance.integrity === manifest.artifact?.integrity
        ? evidence.provenance
        : provenanceFor(
            {
              manifest,
              delivery: record.delivery,
            },
            evidence.provenance?.scope
          );
    return { manifest, trust, provenance };
  };

  const recoverFilesystem = async (): Promise<void> => {
    await Promise.all([
      mkdir(packagesDir, { recursive: true }),
      mkdir(stagingDir, { recursive: true }),
      mkdir(trashDir, { recursive: true }),
      mkdir(downloadsDir, { recursive: true }),
    ]);
    for (const entry of await readdir(stagingDir, { withFileTypes: true })) {
      await safeRemove(path.join(stagingDir, entry.name), stagingDir);
    }
    for (const entry of await readdir(downloadsDir, { withFileTypes: true })) {
      await safeRemove(path.join(downloadsDir, entry.name), downloadsDir);
    }

    for (const entry of await readdir(trashDir, { withFileTypes: true })) {
      const trashed = path.join(trashDir, entry.name);
      if (!entry.isDirectory()) {
        await safeRemove(trashed, trashDir);
        continue;
      }
      await recoverTrashedPackage(trashed);
    }

    // A process can terminate after moving a verified payload into `packages/`
    // but before the durable install record is written. Nothing without a
    // downloaded-package record owns a payload directory after restart.
    const registeredDownloadedPackageIds = new Set(
      stateStore
        .list()
        .filter((record) => record.delivery === 'downloaded-package')
        .map((record) => record.id)
    );
    for (const entry of await readdir(packagesDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !registeredDownloadedPackageIds.has(entry.name)) {
        await safeRemove(path.join(packagesDir, entry.name), packagesDir);
      }
    }

    for (const record of stateStore.list()) {
      if (record.delivery !== 'downloaded-package') continue;
      const ownedVersions = new Set(
        [record.version, record.previousVersion].filter((version): version is string => version !== undefined)
      );
      const packageRoot = path.join(packagesDir, record.id);
      if (await exists(packageRoot)) {
        for (const entry of await readdir(packageRoot, { withFileTypes: true })) {
          // Version directories are owned exclusively by this record. A crash after
          // payload promotion but before the state commit must not leave a newer
          // executable artifact reachable from the durable package root.
          if (entry.isDirectory() && semver.valid(entry.name) !== null && !ownedVersions.has(entry.name)) {
            await safeRemove(path.join(packageRoot, entry.name), packageRoot);
          }
        }
      }
      const previousVersion = record.previousVersion;
      try {
        const activePayload = await reconcileOwnedPayload(record, record.version, {
          manifest: record.manifest ?? catalog.get(record.id)?.manifest,
          provenance: record.provenance,
          trust: record.trust,
        });
        const metadataChanged =
          !record.manifest ||
          record.trust !== activePayload.trust ||
          !packageArtifactManifestsMatch(record.manifest, activePayload.manifest) ||
          !record.provenance ||
          record.provenance.scope !== activePayload.provenance.scope ||
          record.provenance.version !== activePayload.provenance.version ||
          record.provenance.integrity !== activePayload.provenance.integrity;
        // Auto-recovery: a package quarantined only because its sealed payload failed verification is installed
        // again once that verification passes. It comes back disabled: enabling it still needs the normal approval.
        // A revoked local key is never recovered here (its trust is `unsigned-revoked`).
        const recovered =
          ((record.state === 'quarantined' && record.lastError === 'PACKAGE_PAYLOAD_INCONSISTENT') ||
            record.state === 'needs-download') &&
          activePayload.trust !== 'unsigned-revoked';
        if (metadataChanged || recovered) {
          await stateStore.save({
            ...record,
            ...(recovered
              ? { state: 'installed' as const, enabled: false, lastError: undefined, updatedAt: now() }
              : {}),
            manifest: activePayload.manifest,
            trust: activePayload.trust,
            provenance: activePayload.provenance,
          });
        }
        clearReconciliationDiagnostic(record.id);
        if (recovered) emit(record.id, 'installed');
        continue;
      } catch {
        if (!previousVersion) {
          await recordReconciliationFailure(record);
          continue;
        }
      }

      const previousPayload = await reconcileOwnedPayload(record, previousVersion, {
        manifest: record.previousManifest,
        provenance: record.previousProvenance,
        trust: record.previousTrust,
      }).catch(async (): Promise<undefined> => {
        // Preserve every payload directory for manual repair; only durable state is fail-closed.
        await recordReconciliationFailure(record);
        return undefined;
      });
      if (!previousPayload) continue;

      const restoresInstalledSandbox =
        record.state === 'installed' &&
        record.enabled &&
        (record.manifest?.modules.some(
          (module: PackageManifest['modules'][number]) => module.runtime === 'sandboxed-web'
        ) === true ||
          previousPayload.manifest.modules.some(
            (module: PackageManifest['modules'][number]) => module.runtime === 'sandboxed-web'
          ));
      if (restoresInstalledSandbox) {
        if (!deps.isPackageSandboxActive) {
          throw new Error(`Cannot repair ${record.id} because sandbox activity state is unavailable.`);
        }
        if (await deps.isPackageSandboxActive(record.id)) {
          throw new Error(`Cannot repair ${record.id} while its sandbox is active.`);
        }
      }

      try {
        const {
          lastError: _lastError,
          previousManifest: _previousManifest,
          previousProvenance: _previousProvenance,
          previousTrust: _previousTrust,
          previousPublicationReview: _previousPublicationReview,
          previousVersion: _previousVersion,
          publicationReview: _publicationReview,
          ...previousRecord
        } = record;
        await stateStore.save({
          ...previousRecord,
          version: previousVersion,
          updatedAt: now(),
          manifest: previousPayload.manifest,
          trust: previousPayload.trust,
          provenance: previousPayload.provenance,
          ...(record.previousPublicationReview
            ? { publicationReview: structuredClone(record.previousPublicationReview) }
            : {}),
        });
        clearReconciliationDiagnostic(record.id);
      } catch {
        await recordReconciliationFailure(record);
      }
    }
  };

  const restoreContributionRegistryFailClosed = async (): Promise<string[]> => {
    const restored = contributionRegistry.restore(stateStore.list());
    contributionDiagnostics = restored.diagnostics.map(({ packageId, code, failure }) => ({
      packageId,
      code,
      ...(failure ? { failure } : {}),
    }));
    const quarantinedIds: string[] = [];
    for (const diagnostic of restored.diagnostics) {
      const record = stateStore.get(diagnostic.packageId);
      if (!record || record.state !== 'installed' || !record.enabled) continue;
      await stateStore.save({
        ...record,
        state: 'quarantined',
        enabled: false,
        updatedAt: now(),
        lastError: diagnostic.failure?.code ?? `Contribution registry ${diagnostic.code}: ${diagnostic.detail}`,
      });
      quarantinedIds.push(record.id);
    }
    return quarantinedIds;
  };

  const rejectRuntimeVerificationFailure = async (
    record: InstalledPackageRecord,
    verificationError: unknown
  ): Promise<never> => {
    try {
      const { state, code } = await recordReconciliationFailure(record);
      const dependentQuarantines = await restoreContributionRegistryFailClosed();
      emit(record.id, state, code);
      for (const packageId of dependentQuarantines) {
        if (packageId !== record.id) emit(packageId, 'quarantined', 'PACKAGE_QUARANTINED');
      }
      emitContributionChanged();
    } catch (quarantineError) {
      const aggregateError = new AggregateError(
        [verificationError, quarantineError],
        'Package runtime verification failed and durable quarantine was incomplete.'
      );
      aggregateError.cause = verificationError;
      throw aggregateError;
    }
    throw verificationError;
  };

  /**
   * Reconcile only an exact installed manifest with a signed catalog entry.
   * A later non-revoked version remains a distinct artifact and is never
   * accidentally quarantined by an older revocation notice.
   */
  const reconcileCatalogRevocations = async (): Promise<void> => {
    let changedContributions = false;
    for (const record of stateStore.list()) {
      const entry = catalog.get(record.id);
      const installedManifest = record.manifest;
      if (!entry?.revocation || !installedManifest || !isExactRevokedArtifact(entry.manifest, installedManifest)) {
        continue;
      }

      const hasSandboxRuntime = installedManifest.modules.some(
        (module: PackageManifest['modules'][number]) => module.runtime === 'sandboxed-web'
      );
      if (hasSandboxRuntime && !deps.revokePackageSandbox) {
        throw new Error(`Cannot apply Store revocation for ${record.id}: sandbox revocation is unavailable.`);
      }
      await deps.quiescePackageRuntime?.(record.id);
      if (hasSandboxRuntime) await deps.revokePackageSandbox!(record.id);

      if (record.state !== 'quarantined' || record.enabled || record.lastError !== 'PACKAGE_CATALOG_REVOKED') {
        await stateStore.save({
          ...record,
          state: 'quarantined',
          enabled: false,
          updatedAt: now(),
          lastError: 'PACKAGE_CATALOG_REVOKED',
        });
      }
      contributionRegistry.remove(record.id);
      clearContributionDiagnostic(record.id);
      clearReconciliationDiagnostic(record.id);
      changedContributions = true;
      emit(record.id, 'quarantined', 'PACKAGE_CATALOG_REVOKED');
    }
    if (changedContributions) emitContributionChanged();
  };

  /**
   * A publisher-key withdrawal removes the key from the Main-owned trusted set
   * before this service receives the refreshed catalog.  Unlike an exact
   * package revocation, the withdrawn catalog intentionally contains no
   * admissible entry for that key, so detect installed signatures directly and
   * stop any active sandbox in the same refresh mutation lane.
   */
  const reconcileWithdrawnSigningKeys = async (): Promise<void> => {
    let changedContributions = false;
    for (const record of stateStore.list()) {
      if (record.delivery !== 'downloaded-package') continue;
      // Local keys are not Store keys; a local package is checked by reconcileRevokedLocalKeys and at each enable.
      if (record.trust === 'local-built' || record.trust === 'unsigned-revoked') continue;
      const manifest = record.manifest;
      const signingKeyId = manifest?.artifact?.signature.keyId;
      if (!manifest || !signingKeyId || trustedKeys[signingKeyId] !== undefined) continue;

      const hasSandboxRuntime = manifest.modules.some(
        (module: PackageManifest['modules'][number]) => module.runtime === 'sandboxed-web'
      );
      if (hasSandboxRuntime && !deps.revokePackageSandbox) {
        throw new Error(
          `Cannot apply Store signing-key withdrawal for ${record.id}: sandbox revocation is unavailable.`
        );
      }
      await deps.quiescePackageRuntime?.(record.id);
      if (hasSandboxRuntime) await deps.revokePackageSandbox!(record.id);

      if (record.state !== 'quarantined' || record.enabled || record.lastError !== 'PACKAGE_PAYLOAD_INCONSISTENT') {
        await stateStore.save({
          ...record,
          state: 'quarantined',
          enabled: false,
          updatedAt: now(),
          lastError: 'PACKAGE_PAYLOAD_INCONSISTENT',
        });
      }
      contributionRegistry.remove(record.id);
      clearContributionDiagnostic(record.id);
      clearReconciliationDiagnostic(record.id);
      changedContributions = true;
      emit(record.id, 'quarantined', 'PACKAGE_PAYLOAD_INCONSISTENT');
    }
    if (changedContributions) emitContributionChanged();
  };

  /**
   * A revoked local key (`LocalSigningKeys.revoke`) keeps its `local-built` packages installed, but they stop being
   * trusted as signed: their trust becomes `unsigned-revoked`. A package with a sandboxed runtime has that runtime
   * stopped and is disabled. Only records whose trust changes are written, so the call is idempotent.
   * Returns how many installed records changed.
   */
  const reconcileRevokedLocalKeys = async (): Promise<number> => {
    let changed = 0;
    for (const record of stateStore.list()) {
      if (record.delivery !== 'downloaded-package') continue;
      const trust =
        record.trust === 'local-built' && isRevokedLocalPayload(record.manifest, 'local-built')
          ? 'unsigned-revoked'
          : record.trust;
      const previousTrust =
        record.previousTrust === 'local-built' && isRevokedLocalPayload(record.previousManifest, 'local-built')
          ? 'unsigned-revoked'
          : record.previousTrust;
      if (trust === record.trust && previousTrust === record.previousTrust) continue;

      const sandboxed = [record.manifest, record.previousManifest].some(
        (manifest) =>
          manifest?.modules.some((module: PackageManifest['modules'][number]) => module.runtime === 'sandboxed-web') ===
          true
      );
      if (sandboxed && !deps.revokePackageSandbox) {
        throw new Error(`Cannot apply local key revocation for ${record.id}: sandbox revocation is unavailable.`);
      }
      await deps.quiescePackageRuntime?.(record.id);
      if (sandboxed) await deps.revokePackageSandbox!(record.id);

      await stateStore.save({
        ...record,
        trust,
        ...(previousTrust === undefined ? {} : { previousTrust }),
        ...(sandboxed ? { enabled: false } : {}),
        updatedAt: now(),
      });
      changed += 1;
      emit(record.id, 'installed');
    }
    return changed;
  };

  const initialize = async (): Promise<void> => {
    await stateStore.initialize();
    if (deps.catalogLoader) replaceCatalog(await deps.catalogLoader());
    reconciliationDiagnostics = [];
    await recoverFilesystem();

    await reconcileCatalogRevocations();
    await reconcileRevokedLocalKeys();

    await restoreContributionRegistryFailClosed();

    emitContributionChanged();
  };

  const allEntries = (): PackageCatalogEntry[] => {
    const entries = new Map(catalog);
    for (const record of stateStore.list()) {
      if (entries.has(record.id)) continue;
      const installedEntry = installedEntryFor(record.id);
      if (installedEntry) entries.set(record.id, installedEntry);
    }
    return [...entries.values()];
  };

  const list = async (filter: PackageListFilter = {}): Promise<PackageListing[]> =>
    allEntries()
      .filter((entry) => !filter.type || entry.manifest.type === filter.type)
      .map(listingFor)
      .filter(
        (entry) =>
          !filter.installedOnly ||
          entry.state === 'installed' ||
          // Quarantined or failed non-core records stay listed so the person can remove or reinstall them.
          (filter.includeUnhealthy === true &&
            (entry.state === 'quarantined' || entry.state === 'failed' || entry.state === 'needs-download') &&
            stateStore.get(entry.manifest.id)?.provenance?.scope !== 'core')
      )
      .toSorted((left, right) => left.manifest.name.localeCompare(right.manifest.name));

  const refreshCatalog = (): Promise<PackageListing[]> => {
    // Catalog revocation shares the same mutation lane as install/enable so an
    // admitted package cannot race a newly signed deny instruction.
    const queued = mutationQueue
      .catch((): undefined => undefined)
      .then(async (): Promise<PackageListing[]> => {
        if (deps.catalogLoader) {
          replaceCatalog(await deps.catalogLoader());
          await reconcileWithdrawnSigningKeys();
          await reconcileCatalogRevocations();
        }
        return list();
      });
    mutationQueue = queued.then(
      (): undefined => undefined,
      (): undefined => undefined
    );
    return queued;
  };

  const search = async (request: PackageSearchRequest): Promise<PackageListing[]> => {
    const query = request.query.trim().toLocaleLowerCase();
    const entries = await list(request);
    if (!query) return entries;
    return entries
      .filter(({ manifest }) =>
        [
          manifest.id,
          manifest.name,
          manifest.description,
          manifest.publisherId,
          ...manifest.tags,
          ...manifest.modules.flatMap((module) => [module.id, module.title, module.surface]),
        ].some((value) => value.toLocaleLowerCase().includes(query))
      )
      .toSorted(compareSearchResults);
  };

  const status = async (id: string): Promise<PackageListing> => {
    if (!catalog.has(id) && !stateStore.get(id)) {
      const removed = removedListings.get(id);
      if (removed) return structuredClone(removed);
    }
    return listingFor(entryFor(id));
  };
  const acquireAssetReadLease = (id: string): (() => void) | undefined => {
    if (operations.has(id)) return undefined;
    let lease = assetReadLeases.get(id);
    if (!lease) {
      let resolveWhenIdle: () => void = () => undefined;
      const waitForReaders = new Promise<void>((resolve) => {
        resolveWhenIdle = resolve;
      });
      lease = { activeReaders: 0, waitForReaders, resolveWhenIdle };
      assetReadLeases.set(id, lease);
    }
    lease.activeReaders += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      lease.activeReaders -= 1;
      if (lease.activeReaders !== 0) return;
      assetReadLeases.delete(id);
      lease.resolveWhenIdle();
    };
  };

  const waitForAssetReadLeases = async (id: string): Promise<void> => {
    await assetReadLeases.get(id)?.waitForReaders;
  };

  const readAssetNow = async (id: string, assetPath: string): Promise<PackageAsset> => {
    const releaseReadLease = acquireAssetReadLease(id);
    if (!releaseReadLease) {
      await operations.get(id)?.promise;
      return readAssetNow(id, assetPath);
    }
    try {
      const entry = entryFor(id);
      const installed = stateStore.get(id);
      if (!installed || installed.state !== 'installed' || !installed.enabled) {
        throw new Error(`Package ${id} is not installed and enabled.`);
      }
      if (entry.delivery !== 'downloaded-package' && entry.delivery !== 'bundled-package') {
        throw new Error(`Package ${id} does not expose installable assets.`);
      }
      const packageRoot = path.join(packagesDir, id, installed.version);
      const target = path.resolve(packageRoot, assetPath);
      if (!assetPath || !isPathInside(packageRoot, target) || target === path.resolve(packageRoot)) {
        throw new Error('Package asset path is invalid.');
      }
      const [resolvedRoot, resolvedTarget, stat] = await Promise.all([
        realpath(packageRoot),
        realpath(target),
        lstat(target),
      ]);
      if (!stat.isFile() || stat.isSymbolicLink() || !isPathInside(resolvedRoot, resolvedTarget)) {
        throw new Error('Package asset is not a safe regular file.');
      }
      if (stat.size > MAX_RUNTIME_ASSET_BYTES) throw new Error('Package asset exceeds the runtime size limit.');

      const runtimeManifest = installed.manifest ?? entry.manifest;
      let expectedArtifact: NonNullable<PackageManifest['artifact']> | undefined = undefined;
      try {
        verifyArtifactSignature(runtimeManifest, keysFor(installed.trust ?? entry.trust));
        const declaredArtifact = runtimeManifest.artifact;
        if (!declaredArtifact) throw new Error(`Package ${id} does not declare runtime artifact integrity.`);
        expectedArtifact = declaredArtifact;
      } catch (error) {
        await rejectRuntimeVerificationFailure(installed, error);
      }

      const relativeTarget = path.relative(packageRoot, resolvedTarget).replaceAll(path.sep, '/');
      if (isSetupOutputPath(relativeTarget)) throw new Error('Package asset is setup output, not package content.');
      const content = await readAssetFile(resolvedTarget);
      if (Buffer.byteLength(content, 'utf8') > MAX_RUNTIME_ASSET_BYTES) {
        throw new Error('Package asset exceeds the runtime size limit.');
      }
      try {
        const activeIntegrity = await computeArtifactIntegrity(
          packageRoot,
          { relativePath: relativeTarget, content },
          { setupOutputs: 'exclude' }
        );
        if (
          activeIntegrity.integrity !== expectedArtifact?.integrity ||
          activeIntegrity.sizeBytes !== expectedArtifact?.sizeBytes
        ) {
          throw new Error(`Package ${id} runtime artifact integrity verification failed.`);
        }
      } catch (error) {
        await rejectRuntimeVerificationFailure(installed, error);
      }
      const extension = path.extname(resolvedTarget).toLocaleLowerCase();
      return {
        content,
        contentType:
          extension === '.js' || extension === '.mjs'
            ? 'application/javascript'
            : extension === '.css'
              ? 'text/css'
              : extension === '.json'
                ? 'application/json'
                : extension === '.html'
                  ? 'text/html'
                  : 'text/plain',
      };
    } finally {
      releaseReadLease();
    }
  };

  const readAsset = (id: string, assetPath: string): Promise<PackageAsset> => {
    const key = JSON.stringify([id, assetPath]);
    const active = inFlightAssetReads.get(key);
    if (active && !operations.has(id)) return active;
    if (inFlightAssetReads.size >= MAX_CONCURRENT_RUNTIME_ASSET_READS) {
      return Promise.reject(new PackageOperationError({ phase: 'activation', code: 'PACKAGE_OPERATION_FAILED' }));
    }
    const operation = readAssetNow(id, assetPath);
    inFlightAssetReads.set(key, operation);
    const clear = (): void => {
      if (inFlightAssetReads.get(key) === operation) inFlightAssetReads.delete(key);
    };
    operation.then(clear, clear);
    return operation;
  };

  /**
   * Retains a reader lease while an approved Main-owned child uses the fixed
   * runtime entry. It validates the complete installed artifact immediately
   * before returning the path to close the check-to-execute gap.
   */
  const acquireVerifiedRuntimeEntry = async (id: string, assetPath: string): Promise<PackageRuntimeEntryLease> => {
    if (!/^runtime\/[A-Za-z0-9][A-Za-z0-9_.-]{0,159}\.(?:cjs|mjs|js)$/.test(assetPath)) {
      throw new Error('Package runtime entry path is invalid.');
    }
    const releaseReadLease = acquireAssetReadLease(id);
    if (!releaseReadLease) {
      await operations.get(id)?.promise;
      return acquireVerifiedRuntimeEntry(id, assetPath);
    }

    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      releaseReadLease();
    };
    try {
      const entry = entryFor(id);
      const installed = stateStore.get(id);
      if (!installed || installed.state !== 'installed' || !installed.enabled) {
        throw new Error(`Package ${id} is not installed and enabled.`);
      }
      if (entry.delivery !== 'downloaded-package' && entry.delivery !== 'bundled-package') {
        throw new Error(`Package ${id} does not expose an executable runtime entry.`);
      }

      const packageRoot = path.join(packagesDir, id, installed.version);
      const target = path.resolve(packageRoot, assetPath);
      if (!isPathInside(packageRoot, target) || target === path.resolve(packageRoot)) {
        throw new Error('Package runtime entry path is invalid.');
      }
      const [resolvedRoot, resolvedTarget, stat] = await Promise.all([
        realpath(packageRoot),
        realpath(target),
        lstat(target),
      ]);
      if (!stat.isFile() || stat.isSymbolicLink() || !isPathInside(resolvedRoot, resolvedTarget)) {
        throw new Error('Package runtime entry is not a safe regular file.');
      }
      if (isSetupOutputPath(path.relative(packageRoot, resolvedTarget).replaceAll(path.sep, '/'))) {
        throw new Error('Package runtime entry is setup output, not package content.');
      }
      if (stat.size > MAX_RUNTIME_ASSET_BYTES) throw new Error('Package runtime entry exceeds the size limit.');

      const runtimeManifest = installed.manifest ?? entry.manifest;
      const expectedArtifact = runtimeManifest.artifact;
      if (!expectedArtifact) throw new Error(`Package ${id} does not declare runtime artifact integrity.`);
      try {
        verifyArtifactSignature(runtimeManifest, keysFor(installed.trust ?? entry.trust));
        const activeIntegrity = await computeArtifactIntegrity(packageRoot, undefined, { setupOutputs: 'exclude' });
        if (
          activeIntegrity.integrity !== expectedArtifact?.integrity ||
          activeIntegrity.sizeBytes !== expectedArtifact?.sizeBytes
        ) {
          throw new Error(`Package ${id} runtime artifact integrity verification failed.`);
        }
      } catch (error) {
        await rejectRuntimeVerificationFailure(installed, error);
      }

      return Object.freeze({
        entryPath: resolvedTarget,
        identity: Object.freeze({
          packageId: runtimeManifest.id,
          packageVersion: runtimeManifest.version,
          publisherId: runtimeManifest.publisherId,
          artifactIntegrity: expectedArtifact.integrity,
        }),
        release,
      });
    } catch (error) {
      release();
      throw error;
    }
  };

  const dependencyCandidateFor = (id: string): PackageDependencyResolutionCandidate | undefined => {
    const installed = stateStore.get(id);
    if (installed) {
      if (
        !installed.manifest ||
        installed.manifest.id !== installed.id ||
        installed.manifest.version !== installed.version
      ) {
        return undefined;
      }
      return {
        manifest: installed.manifest,
        state: installed.state,
        enabled: installed.enabled,
      };
    }
    const catalogEntry = catalog.get(id);
    return catalogEntry
      ? {
          manifest: catalogEntry.manifest,
          state: 'available',
          enabled: false,
        }
      : undefined;
  };

  const verifyDependencies = (entry: PackageCatalogEntry): void => {
    const result = resolvePackageDependencyResult(entry.manifest, dependencyCandidateFor, 'install');
    if ('error' in result) throw new PackageOperationError(result.error);
  };

  const installArtifact = async (entry: PackageCatalogEntry): Promise<ArtifactInstallTransaction> => {
    let sourceDirectory = entry.sourceDirectory;
    let downloadedSource: string | undefined;
    if (!sourceDirectory && entry.artifactUrl) {
      downloadedSource = path.join(downloadsDir, `${entry.manifest.id}-${entry.manifest.version}-${randomId()}`);
      try {
        const verifiedArtifactBinding = verifiedRemoteStoreArtifactBindingFor(entry);
        // Development rewrites are intentionally incapable of changing a
        // signed remote artifact destination. They are retained only for an
        // explicit local loopback artifact fixture.
        const artifactUrl =
          verifiedArtifactBinding === undefined && deps.allowLocalArtifactUrls === true
            ? (deps.resolveArtifactUrl?.(entry.artifactUrl) ?? entry.artifactUrl)
            : entry.artifactUrl;
        // Signed Store assets are always downloaded. No packaged fallback may silently reinstall an app.
        await downloadPackageArtifact(artifactUrl, downloadedSource, {
          expectedManifest: entry.manifest,
          trustedKeys,
          allowLocalDevelopment: deps.allowLocalArtifactUrls === true,
          ...(verifiedArtifactBinding === undefined
            ? {}
            : { verifiedRemoteStoreArtifactBinding: verifiedArtifactBinding }),
          ...(deps.readArtifactBytes === undefined ? {} : { readArtifactBytes: deps.readArtifactBytes }),
        });
      } catch (error) {
        try {
          await safeRemove(downloadedSource, downloadsDir);
        } catch (cleanupError) {
          const aggregateError = new AggregateError(
            [error, cleanupError],
            'Package download failed and cleanup was incomplete.'
          );
          aggregateError.cause = error;
          throw aggregateError;
        }
        throw error;
      }
      sourceDirectory = downloadedSource;
    }
    if (!sourceDirectory) throw new Error(`Package ${entry.manifest.id} has no downloadable artifact.`);
    const resolvedSource = path.resolve(sourceDirectory);
    const trustedDownload = downloadedSource !== undefined && isPathInside(downloadsDir, resolvedSource);
    if (!path.isAbsolute(sourceDirectory) || (!trustedDownload && isPathInside(rootDir, resolvedSource))) {
      throw new Error('Package source must be an absolute directory outside the package installation root.');
    }

    let stage: string | undefined;
    try {
      const sourceManifest = await readArtifactManifest(resolvedSource);
      if (!packageArtifactManifestsMatch(entry.manifest, sourceManifest)) {
        throw new Error(`Artifact manifest does not match the Store catalog for ${entry.manifest.id}.`);
      }
      verifyArtifactSignature(sourceManifest, keysFor(entry.trust));
      // A signed archive never carries setup output: it is refused here, so nothing unsigned can ride along.
      const integrity = await computeArtifactIntegrity(resolvedSource, undefined, { setupOutputs: 'reject' });
      if (
        integrity.integrity !== sourceManifest.artifact?.integrity ||
        integrity.sizeBytes !== sourceManifest.artifact.sizeBytes
      ) {
        throw new Error(`Artifact integrity verification failed for ${entry.manifest.id}.`);
      }

      stage = path.join(stagingDir, `${entry.manifest.id}-${entry.manifest.version}-${randomId()}`);
      const target = path.join(packagesDir, entry.manifest.id, entry.manifest.version);
      await copyArtifactSecurely(resolvedSource, stage);
      const stagedIntegrity = await computeArtifactIntegrity(stage, undefined, { setupOutputs: 'reject' });
      if (
        stagedIntegrity.integrity !== sourceManifest.artifact.integrity ||
        stagedIntegrity.sizeBytes !== sourceManifest.artifact.sizeBytes
      ) {
        await safeRemove(stage, stagingDir);
        throw new Error(`Staged artifact verification failed for ${entry.manifest.id}.`);
      }

      await mkdir(path.dirname(target), { recursive: true });
      if (await exists(target)) {
        const existingIntegrity = await computeArtifactIntegrity(target, undefined, { setupOutputs: 'exclude' });
        if (
          existingIntegrity.integrity !== sourceManifest.artifact.integrity ||
          existingIntegrity.sizeBytes !== sourceManifest.artifact.sizeBytes
        ) {
          const replaced = path.join(trashDir, `${entry.manifest.id}-${entry.manifest.version}-${randomId()}`);
          await rename(target, replaced);
          try {
            await rename(stage, target);
          } catch (error) {
            await rename(replaced, target);
            throw error;
          }
          return {
            rollback: async () => {
              if (await exists(target)) await safeRemove(target, packagesDir);
              if (await exists(replaced)) await rename(replaced, target);
            },
            finalize: async () => safeRemove(replaced, trashDir),
          };
        }
        await safeRemove(stage, stagingDir);
        return noArtifactTransaction();
      }
      await rename(stage, target);
      return {
        rollback: async () => {
          if (await exists(target)) await safeRemove(target, packagesDir);
        },
        finalize: async () => undefined,
      };
    } catch (error) {
      if (stage !== undefined) {
        try {
          await safeRemove(stage, stagingDir);
        } catch (cleanupError) {
          const aggregateError = new AggregateError(
            [error, cleanupError],
            'Package staging failed and cleanup was incomplete.'
          );
          aggregateError.cause = error;
          throw aggregateError;
        }
      }
      throw error;
    } finally {
      if (downloadedSource) {
        await safeRemove(downloadedSource, downloadsDir).catch((error: unknown): void => {
          console.error('[PackagePlatform] Failed to finalize downloaded artifact cleanup:', error);
        });
      }
    }
  };

  const performInstall = async (
    id: string,
    admission: PaidPackageActivationAdmission | undefined,
    /** A repair commits disabled so that its enable step runs the full activation admission. */
    enableOnCommit = true
  ): Promise<PackageListing> => {
    const entry = entryFor(id);
    assertEntryNotRevoked(entry);
    assertPaidPackageActivationAdmission(entry, admission);
    const existing = stateStore.get(id);
    if (existing?.state === 'installed' && existing.version === entry.manifest.version) {
      if (!existing.provenance) {
        await stateStore.save({ ...existing, updatedAt: now(), provenance: provenanceFor(entry) });
      }
      return listingFor(entry);
    }
    if (existing?.state === 'installed' && semver.gt(existing.version, entry.manifest.version)) {
      throw new Error(`Refusing to downgrade ${id} from ${existing.version} to ${entry.manifest.version}.`);
    }

    const installedManifest =
      existing !== undefined && existing.manifest?.id === existing.id && existing.manifest.version === existing.version
        ? existing.manifest
        : undefined;
    const updatesSandboxedRuntime =
      existing?.state === 'installed' &&
      existing.version !== entry.manifest.version &&
      (installedManifest === undefined ||
        installedManifest.modules.some(
          (module: PackageManifest['modules'][number]) => module.runtime === 'sandboxed-web'
        ) ||
        entry.manifest.modules.some(
          (module: PackageManifest['modules'][number]) => module.runtime === 'sandboxed-web'
        ));
    let sandboxMutationLease: PackageSandboxMutationLease | undefined;
    if (updatesSandboxedRuntime) {
      if (!deps.isPackageSandboxActive || !deps.reservePackageSandboxMutation) {
        throw new Error(`Cannot update ${id} because sandbox activity state is unavailable.`);
      }
      if (await deps.isPackageSandboxActive(id)) {
        throw new Error(`Cannot update ${id} while its sandbox is active.`);
      }
      sandboxMutationLease = deps.reservePackageSandboxMutation(id);
      if (!sandboxMutationLease) throw new Error(`Cannot update ${id} while its sandbox is active.`);
    }

    try {
      transientStates.set(id, 'installing');
      emit(id, 'installing');
      const timestamp = now();
      const record: InstalledPackageRecord = {
        id,
        version: entry.manifest.version,
        ...(existing?.version && existing.version !== entry.manifest.version
          ? {
              previousVersion: existing.version,
              previousManifest: existing.manifest ? structuredClone(existing.manifest) : undefined,
              previousProvenance: existing.provenance ? structuredClone(existing.provenance) : undefined,
              previousTrust: existing.trust,
              previousPublicationReview: existing.publicationReview
                ? structuredClone(existing.publicationReview)
                : undefined,
            }
          : existing?.previousVersion
            ? {
                previousVersion: existing.previousVersion,
                previousManifest: existing.previousManifest ? structuredClone(existing.previousManifest) : undefined,
                previousProvenance: existing.previousProvenance
                  ? structuredClone(existing.previousProvenance)
                  : undefined,
                previousTrust: existing.previousTrust,
                previousPublicationReview: existing.previousPublicationReview
                  ? structuredClone(existing.previousPublicationReview)
                  : undefined,
              }
            : {}),
        state: 'installed',
        delivery: entry.delivery,
        enabled: enableOnCommit,
        installedAt: existing?.installedAt ?? timestamp,
        updatedAt: timestamp,
        manifest: structuredClone(entry.manifest),
        trust: entry.trust,
        provenance: provenanceFor(entry),
        ...(entry.publicationReview ? { publicationReview: structuredClone(entry.publicationReview) } : {}),
      };
      let artifactTransaction = noArtifactTransaction();
      let durableStateCommitted = false;
      try {
        if (!isPackageCompatible(entry.manifest, deps.appVersion)) {
          throw new Error(`Package ${id}@${entry.manifest.version} is not compatible with Tomni ${deps.appVersion}.`);
        }
        verifyDependencies(entry);
        contributionRegistry.validate(record);
        if (entry.delivery === 'downloaded-package') {
          artifactTransaction = await installArtifact(entry);
        }
        await stateStore.save(record);
        durableStateCommitted = true;
        contributionRegistry.register(record);
        clearContributionDiagnostic(id);
        clearReconciliationDiagnostic(id);
        emitContributionChanged();
        await artifactTransaction.finalize().catch((error: unknown): void => {
          console.error('[PackagePlatform] Failed to finalize artifact transaction:', error);
        });
        transientStates.delete(id);
        emit(id, 'installed');
        emitRecordCommitted({
          id,
          kind: 'installed',
          version: record.version,
          trust: record.trust,
          delivery: record.delivery,
        });
        return listingFor(entry);
      } catch (error) {
        const rollbackTasks: Promise<unknown>[] = [artifactTransaction.rollback()];
        if (durableStateCommitted) {
          rollbackTasks.push(existing ? stateStore.save(existing) : stateStore.remove(id));
        }
        const rollbackResults = await Promise.allSettled(rollbackTasks);
        const rollbackErrors = rollbackResults.flatMap((result) =>
          result.status === 'rejected' ? [result.reason as unknown] : []
        );
        const failure = toPackageOperationFailure(error, 'install');
        const message = error instanceof PackageOperationError ? failure.code : errorMessage(error);
        const failureTimestamp = now();
        if (error instanceof PackageContributionRegistryError) {
          clearContributionDiagnostic(id);
          contributionDiagnostics.push({
            packageId: id,
            code: error.code,
            ...(error.failure ? { failure: error.failure } : {}),
          });
        }
        try {
          await stateStore.save(
            existing
              ? { ...existing, updatedAt: failureTimestamp, lastError: message }
              : {
                  id,
                  version: entry.manifest.version,
                  state: 'failed',
                  delivery: entry.delivery,
                  enabled: false,
                  installedAt: failureTimestamp,
                  updatedAt: failureTimestamp,
                  lastError: message,
                  manifest: structuredClone(entry.manifest),
                  trust: entry.trust,
                  provenance: provenanceFor(entry),
                }
          );
        } catch (stateError) {
          rollbackErrors.push(stateError);
        }
        transientStates.delete(id);
        emit(id, existing?.state === 'needs-download' ? 'needs-download' : 'failed', failure.code);
        if (rollbackErrors.length > 0) {
          const aggregateError = new AggregateError(
            [error, ...rollbackErrors],
            'Package install failed and rollback was incomplete.'
          );
          aggregateError.cause = error;
          throw aggregateError;
        }
        throw error;
      }
    } finally {
      sandboxMutationLease?.release();
    }
  };

  const reserveInactiveSandboxMutation = async (
    record: InstalledPackageRecord,
    action: 'disable' | 'rollback'
  ): Promise<PackageSandboxMutationLease | undefined> => {
    if (record.manifest?.modules.every((module) => module.runtime !== 'sandboxed-web')) return undefined;
    if (!deps.isPackageSandboxActive || !deps.reservePackageSandboxMutation) {
      throw new Error(`Cannot ${action} ${record.id} because sandbox activity state is unavailable.`);
    }
    if (await deps.isPackageSandboxActive(record.id)) {
      throw new Error(`Cannot ${action} ${record.id} while its sandbox is active.`);
    }
    const lease = deps.reservePackageSandboxMutation(record.id);
    if (!lease) throw new Error(`Cannot ${action} ${record.id} while its sandbox is active.`);
    return lease;
  };

  const performEnable = async (
    id: string,
    admission: PaidPackageActivationAdmission | undefined
  ): Promise<PackageListing> => {
    const entry = entryFor(id);
    assertEntryNotRevoked(entry);
    assertPaidPackageActivationAdmission(entry, admission);
    const installed = stateStore.get(id);
    if (!installed || installed.state !== 'installed') throw new Error(`Package ${id} is not installed.`);
    if (installed.enabled) return listingFor(entry);
    if (installed.trust === 'unsigned-revoked') {
      throw new Error(`Package ${id} was signed with a revoked local key; rebuild and reinstall it.`);
    }
    const manifest = installed.manifest;
    if (!manifest || manifest.id !== id || manifest.version !== installed.version) {
      throw new Error(`Package ${id} has no valid installed manifest.`);
    }
    if (!isPackageCompatible(manifest, deps.appVersion))
      throw new Error(`Package ${id} is not compatible with this Tomni version.`);
    const dependencies = resolvePackageDependencyResult(manifest, dependencyCandidateFor, 'activation');
    if (dependencies.ok === false) throw new PackageOperationError(dependencies.error);
    let verifiedPayload: Awaited<ReturnType<typeof reconcileOwnedPayload>> | undefined;
    if (installed.delivery === 'downloaded-package') {
      try {
        verifiedPayload = await reconcileOwnedPayload(installed, installed.version, {
          manifest: installed.manifest,
          provenance: installed.provenance,
          trust: installed.trust,
        });
      } catch (error) {
        await rejectRuntimeVerificationFailure(installed, error);
      }
    }
    const next: InstalledPackageRecord = {
      ...installed,
      ...(verifiedPayload
        ? {
            manifest: verifiedPayload.manifest,
            trust: verifiedPayload.trust,
            provenance: verifiedPayload.provenance,
          }
        : {}),
      enabled: true,
      updatedAt: now(),
      lastError: undefined,
    };
    contributionRegistry.validate(next);
    await stateStore.save(next);
    contributionRegistry.register(next);
    clearContributionDiagnostic(id);
    emitContributionChanged();
    emit(id, 'installed');
    return listingFor(entry);
  };

  const performDisable = async (id: string): Promise<PackageListing> => {
    const entry = entryFor(id);
    const installed = stateStore.get(id);
    if (!installed || installed.state !== 'installed') throw new Error(`Package ${id} is not installed.`);
    if (!installed.enabled) return listingFor(entry);
    const dependent = stateStore
      .list()
      .find(
        (record) =>
          record.id !== id &&
          record.state === 'installed' &&
          record.enabled &&
          record.manifest?.dependencies.some((dependency) => dependency.id === id)
      );
    if (dependent) throw new Error(`Package ${id} is required by enabled package ${dependent.id}.`);
    const lease = await reserveInactiveSandboxMutation(installed, 'disable');
    try {
      const next = { ...installed, enabled: false, updatedAt: now() };
      await stateStore.save(next);
      contributionRegistry.remove(id);
      clearContributionDiagnostic(id);
      emitContributionChanged();
      emit(id, 'installed');
      return listingFor(entry);
    } finally {
      lease?.release();
    }
  };

  const performRollback = async (id: string): Promise<PackageListing> => {
    const entry = entryFor(id);
    assertEntryNotRevoked(entry);
    const installed = stateStore.get(id);
    if (!installed || installed.state !== 'installed') throw new Error(`Package ${id} is not installed.`);
    if (!installed.previousVersion) throw new Error(`Package ${id} has no rollback version.`);
    const lease = await reserveInactiveSandboxMutation(installed, 'rollback');
    try {
      const previous = await reconcileOwnedPayload(installed, installed.previousVersion, {
        manifest: installed.previousManifest,
        provenance: installed.previousProvenance,
        trust: installed.previousTrust,
      });
      const { publicationReview: _currentPublicationReview, ...installedWithoutCurrentPublicationReview } = installed;
      const next: InstalledPackageRecord = {
        ...installedWithoutCurrentPublicationReview,
        version: installed.previousVersion,
        previousVersion: installed.version,
        previousManifest: installed.manifest ? structuredClone(installed.manifest) : undefined,
        previousProvenance: installed.provenance ? structuredClone(installed.provenance) : undefined,
        previousTrust: installed.trust,
        previousPublicationReview: installed.publicationReview
          ? structuredClone(installed.publicationReview)
          : undefined,
        manifest: previous.manifest,
        trust: previous.trust,
        provenance: previous.provenance,
        ...(installed.previousPublicationReview
          ? { publicationReview: structuredClone(installed.previousPublicationReview) }
          : {}),
        updatedAt: now(),
        lastError: undefined,
      };
      if (next.enabled) {
        const dependencies = resolvePackageDependencyResult(next.manifest!, dependencyCandidateFor, 'activation');
        if (dependencies.ok === false) throw new PackageOperationError(dependencies.error);
        contributionRegistry.validate(next);
      }
      await stateStore.save(next);
      if (next.enabled) contributionRegistry.register(next);
      else contributionRegistry.remove(id);
      clearContributionDiagnostic(id);
      emitContributionChanged();
      emit(id, 'installed');
      return listingFor(entry);
    } finally {
      lease?.release();
    }
  };

  const performUninstall = async (id: string): Promise<PackageListing> => {
    const knownEntry = catalog.get(id) ?? installedEntryFor(id);
    if (!knownEntry && !stateStore.get(id)) {
      const removed = removedListings.get(id);
      if (removed) return structuredClone(removed);
    }
    const entry = knownEntry ?? entryFor(id);
    const installed = stateStore.get(id);
    if (!installed) {
      contributionRegistry.remove(id);
      clearContributionDiagnostic(id);
      clearReconciliationDiagnostic(id);
      return listingFor(entry);
    }

    const requireInstalledManifestForUninstall = (record: InstalledPackageRecord): PackageManifest => {
      const durableManifest = record.manifest;
      if (durableManifest?.id === record.id && durableManifest.version === record.version) {
        return durableManifest;
      }
      const cleanupCatalogManifest =
        !durableManifest && (record.state !== 'installed' || !record.enabled)
          ? catalog.get(record.id)?.manifest
          : undefined;
      if (cleanupCatalogManifest?.id === record.id && cleanupCatalogManifest.version === record.version) {
        return cleanupCatalogManifest;
      }
      throw new Error(
        `Cannot uninstall ${id} because the durable installed manifest for ${record.id} is unavailable or ambiguous.`
      );
    };
    const installedManifest = requireInstalledManifestForUninstall(installed);
    const installScope = installed.provenance?.scope ?? entry.installScope ?? 'optional';
    if (installScope === 'core') throw new Error(`Core package ${id} cannot be uninstalled.`);
    const usesSandboxedRuntime = installedManifest.modules.some(
      (module: PackageManifest['modules'][number]) => module.runtime === 'sandboxed-web'
    );
    let sandboxMutationLease: PackageSandboxMutationLease | undefined;
    if (usesSandboxedRuntime) {
      if (!deps.isPackageSandboxActive || !deps.reservePackageSandboxMutation) {
        throw new Error(`Cannot uninstall ${id} because sandbox activity state is unavailable.`);
      }
      if (await deps.isPackageSandboxActive(id)) {
        throw new Error(`Cannot uninstall ${id} while its sandbox is active.`);
      }
      sandboxMutationLease = deps.reservePackageSandboxMutation(id);
      if (!sandboxMutationLease) throw new Error(`Cannot uninstall ${id} while its sandbox is active.`);
    }

    try {
      if (installed.state === 'installed') {
        const dependent = stateStore
          .list()
          .filter((record) => record.state === 'installed')
          .find((record) =>
            requireInstalledManifestForUninstall(record).dependencies.some((dependency) => dependency.id === id)
          );
        if (dependent) throw new Error(`Package ${id} is required by installed package ${dependent.id}.`);
      }

      transientStates.set(id, 'uninstalling');
      emit(id, 'uninstalling');
      const trashedPayloads: Array<{ activePath: string; trashedPath: string }> = [];
      let durableStateRemoved = false;
      const packageRoot = path.join(packagesDir, id);
      try {
        contributionRegistry.validateRemove(id);
        if (installed.delivery === 'downloaded-package') {
          if (await exists(packageRoot)) await assertOwnedPayloadSafeForUninstall(packageRoot);
          const ownedVersions = [
            ...new Set(
              [installed.version, installed.previousVersion].filter(
                (version): version is string => version !== undefined
              )
            ),
          ];
          for (const version of ownedVersions) {
            const activePath = path.join(packageRoot, version);
            if (!(await exists(activePath))) continue;
            await assertOwnedPayloadSafeForUninstall(packageRoot, activePath);
            const trashedPath = path.join(trashDir, `${id}-${version}-${randomId()}`);
            await rename(activePath, trashedPath);
            trashedPayloads.push({ activePath, trashedPath });
          }
          await rmdir(packageRoot).catch((removeError: NodeJS.ErrnoException): void => {
            if (removeError.code !== 'ENOENT' && removeError.code !== 'ENOTEMPTY') throw removeError;
          });
        }
        await stateStore.remove(id);
        durableStateRemoved = true;
        contributionRegistry.remove(id);
        clearContributionDiagnostic(id);
        clearReconciliationDiagnostic(id);
        emitContributionChanged();
        await Promise.all(
          trashedPayloads.map(({ trashedPath }) =>
            safeRemove(trashedPath, trashDir).catch((error: unknown): void => {
              console.error('[PackagePlatform] Failed to finalize uninstall transaction:', error);
            })
          )
        );
        transientStates.delete(id);
        emit(id, 'available');
        emitRecordCommitted({
          id,
          kind: 'removed',
          version: installed.version,
          trust: installed.trust,
          delivery: installed.delivery,
        });
        const removedListing = listingFor(entry);
        removedListings.set(id, structuredClone(removedListing));
        return removedListing;
      } catch (error) {
        const restoreArtifact = async (): Promise<void> => {
          for (const { activePath, trashedPath } of trashedPayloads.toReversed()) {
            if ((await exists(trashedPath)) && !(await exists(activePath))) {
              await mkdir(path.dirname(activePath), { recursive: true });
              await rename(trashedPath, activePath);
            }
          }
        };
        const rollbackTasks: Promise<unknown>[] = [restoreArtifact()];
        if (durableStateRemoved) rollbackTasks.push(stateStore.save(installed));
        const rollbackResults = await Promise.allSettled(rollbackTasks);
        const rollbackErrors = rollbackResults.flatMap((result) =>
          result.status === 'rejected' ? [result.reason as unknown] : []
        );
        const failure = toPackageOperationFailure(error, 'uninstall');
        const message = error instanceof PackageOperationError ? failure.code : errorMessage(error);
        const rollbackIncomplete = rollbackErrors.length > 0;
        const core = isCorePackage(installed);
        const rollbackFailure = core
          ? { state: 'failed' as const, code: 'PACKAGE_CORE_REPAIR_REQUIRED' as const }
          : { state: 'quarantined' as const, code: 'PACKAGE_PAYLOAD_INCONSISTENT' as const };
        let resultingState = installed.state;
        let resultingCode = failure.code;
        try {
          if (rollbackIncomplete) {
            await recordReconciliationFailure(installed);
            resultingState = rollbackFailure.state;
            resultingCode = rollbackFailure.code;
            const dependentQuarantines = await restoreContributionRegistryFailClosed();
            for (const packageId of dependentQuarantines) {
              if (packageId !== id) emit(packageId, 'quarantined', 'PACKAGE_QUARANTINED');
            }
            emitContributionChanged();
          } else {
            await stateStore.save({ ...installed, updatedAt: now(), lastError: message });
          }
        } catch (stateError) {
          rollbackErrors.push(stateError);
        }
        transientStates.delete(id);
        emit(id, resultingState, resultingCode);
        if (rollbackErrors.length > 0) {
          const aggregateError = new AggregateError(
            [error, ...rollbackErrors],
            'Package uninstall failed and rollback was incomplete.'
          );
          aggregateError.cause = error;
          throw aggregateError;
        }
        throw error;
      }
    } finally {
      sandboxMutationLease?.release();
    }
  };

  /**
   * Manual repair of a Store package whose payload folder is missing. The install commits disabled, so the enable step is
   * the only path that turns the package on, and it runs the full activation admission again. When that enable step fails,
   * the install stays in place and the failure is recorded. A payload verification failure still quarantines, as before.
   */
  const performRedownload = async (
    id: string,
    options: PackageRedownloadOptions | undefined
  ): Promise<PackageListing> => {
    const record = stateStore.get(id);
    if (!record || record.state !== 'needs-download' || !isRedownloadableStorePackage(record)) {
      throw new Error(`Package ${id} has no missing Store payload to download again.`);
    }
    await performInstall(id, options?.admission, false);
    if (options?.enable !== true) return listingFor(entryFor(id));
    try {
      return await performEnable(id, options.admission);
    } catch (error) {
      const current = stateStore.get(id);
      if (current?.state === 'installed' && !current.enabled) {
        const failure = toPackageOperationFailure(error, 'activation');
        const message = error instanceof PackageOperationError ? failure.code : errorMessage(error);
        await stateStore.save({ ...current, updatedAt: now(), lastError: message });
        emit(id, 'installed', failure.code);
      }
      return listingFor(entryFor(id));
    }
  };

  const runOperation = (
    id: string,
    kind: OperationKind,
    operation: () => Promise<PackageListing>
  ): Promise<PackageListing> => {
    const running = operations.get(id);
    if (running) {
      if (running.kind === kind) return running.promise;
      return Promise.reject(new Error(`Package ${id} is already ${running.kind}.`));
    }
    const queued = mutationQueue
      .catch((): undefined => undefined)
      .then(async (): Promise<PackageListing> => {
        if (kind !== 'enabling') await deps.quiescePackageRuntime?.(id);
        await waitForAssetReadLeases(id);
        try {
          return await operation();
        } finally {
          // Resolve the durable state after every mutation, not only failures:
          // install/update must reactivate; successful disable/uninstall must stay stopped.
          if (kind !== 'enabling') await deps.resumePackageRuntime?.(id);
        }
      });
    mutationQueue = queued.then(
      (): undefined => undefined,
      (): undefined => undefined
    );
    const promise = queued.finally(() => operations.delete(id));
    operations.set(id, { kind, promise });
    return promise;
  };

  const registerLocalPackage = async (sourceDirectory: string): Promise<PackageListing> => {
    if (Object.keys(localTrustedKeys).length === 0) throw new Error('Local packages are not enabled.');
    if (!path.isAbsolute(sourceDirectory)) throw new Error('Local package source must be an absolute directory.');
    const resolved = await realpath(sourceDirectory);
    if (isPathInside(rootDir, resolved)) {
      throw new Error('Local package source must be outside the package installation root.');
    }
    const manifest = await readArtifactManifest(resolved);
    verifyArtifactSignature(manifest, localTrustedKeys);
    const integrity = await computeArtifactIntegrity(resolved);
    if (integrity.integrity !== manifest.artifact?.integrity || integrity.sizeBytes !== manifest.artifact.sizeBytes) {
      throw new Error(`Local package integrity verification failed for ${manifest.id}.`);
    }
    const entry: PackageCatalogEntry = {
      manifest,
      delivery: 'downloaded-package',
      trust: 'local-built',
      sourceDirectory: resolved,
      installScope: 'optional',
    };
    assertLocalBuiltEntry(entry);
    const known = catalog.get(manifest.id);
    if (known !== undefined && known.trust !== 'local-built') {
      throw new Error(`Local package ${manifest.id} conflicts with a catalog package.`);
    }
    const installed = stateStore.get(manifest.id);
    if (
      installed?.state === 'installed' &&
      installed.trust !== undefined &&
      installed.trust !== 'local-built' &&
      installed.trust !== 'unsigned-revoked'
    ) {
      throw new Error(`Local package ${manifest.id} cannot replace an installed catalog package.`);
    }
    if (
      installed?.state === 'installed' &&
      installed.trust === 'local-built' &&
      installed.version === manifest.version &&
      installed.manifest &&
      !packageArtifactManifestsMatch(installed.manifest, manifest)
    ) {
      throw new Error(
        `Local package ${manifest.id}@${manifest.version} has changed content. Rebuild with a higher --version to update it; the installed artifact is unchanged.`
      );
    }
    localEntries.set(manifest.id, entry);
    catalog.set(manifest.id, entry);
    return listingFor(entry);
  };

  return {
    initialize,

    refreshCatalog,
    list,
    search,
    status,
    install: (id, admission) => runOperation(id, 'installing', () => performInstall(id, admission)),
    enable: (id, admission) => runOperation(id, 'enabling', () => performEnable(id, admission)),
    disable: (id) => runOperation(id, 'disabling', () => performDisable(id)),
    rollback: (id) => runOperation(id, 'rolling-back', () => performRollback(id)),
    uninstall: (id) => runOperation(id, 'uninstalling', () => performUninstall(id)),
    redownloadPackage: (id, options) => runOperation(id, 'installing', () => performRedownload(id, options)),
    registerLocalPackage,
    reconcileLocalKeyRevocations: () => {
      const queued = mutationQueue.catch((): undefined => undefined).then(() => reconcileRevokedLocalKeys());
      mutationQueue = queued.then(
        (): undefined => undefined,
        (): undefined => undefined
      );
      return queued;
    },
    contributions: async () => contributionState(),
    readAsset,
    acquireVerifiedRuntimeEntry,
    onRecordCommitted: (listener) => {
      recordListeners.add(listener);
      return () => {
        recordListeners.delete(listener);
      };
    },
    onStateChanged: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onContributionsChanged: (listener) => {
      contributionListeners.add(listener);
      return () => contributionListeners.delete(listener);
    },
  };
};
