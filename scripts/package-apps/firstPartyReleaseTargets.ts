/** Exact package identities required in the next reviewed first-party Store release. */
export const FIRST_PARTY_RELEASE_TARGETS = [
  ['com.tomni.browser', '1.0.1'],
  ['com.tomni.ide', '1.0.1'],
  ['com.tomni.automation-studio', '1.0.1'],
  ['com.tomni.company', '1.0.1'],
  ['com.tomni.knowledge', '1.0.1'],
  ['com.tomni.pet', '1.0.1'],
  ['com.tomni.document-studio', '1.0.1'],
  ['com.tomni.design-studio', '1.0.1'],
  ['com.tomni.runtime-pilot', '1.0.1'],
  ['com.tomni.connector.blender', '0.1.0'],
] as const;

export const firstPartyReleaseArtifactName = (id: string, version: string): string => `${id}-${version}.tomny`;

/** Local-only signing never substitutes for authenticated human review on a public draft. */
export const assertLocalOnlyCatalogSigningAllowed = (publicationApproved: boolean): void => {
  if (!publicationApproved) {
    throw new Error('Local-only catalog signing requires every release artifact to be auto-approved.');
  }
};

type CatalogIdentity = { manifest: { id: string; version: string }; publicationReview?: { disposition: string } };

/** No missing, duplicate, retired or unexpected package can pass the release preflight. */
export const assertFirstPartyReleaseCatalog = (entries: readonly CatalogIdentity[]): void => {
  const required = new Map<string, string>([
    ...FIRST_PARTY_RELEASE_TARGETS,
    ['com.tomni.calculator', '1.0.0'],
  ]);
  if (entries.length !== required.size) throw new Error('Incomplete first-party release catalog.');
  for (const entry of entries) {
    const { id, version } = entry.manifest;
    if (required.get(id) !== version) throw new Error('Unexpected or duplicate first-party release: ' + id);
    if (!['human-approved', 'auto-approved'].includes(entry.publicationReview?.disposition ?? '')) {
      throw new Error('Missing publication review for ' + id);
    }
    required.delete(id);
  }
};
