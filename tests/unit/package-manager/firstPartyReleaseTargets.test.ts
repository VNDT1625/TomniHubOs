import { describe, expect, it } from 'vitest';
import {
  FIRST_PARTY_RELEASE_TARGETS,
  assertFirstPartyReleaseCatalog,
  assertLocalOnlyCatalogSigningAllowed,
  firstPartyReleaseArtifactName,
} from '../../../scripts/package-apps/firstPartyReleaseTargets';

const complete = () => [...FIRST_PARTY_RELEASE_TARGETS, ['com.tomni.calculator', '1.0.0']].map(([id, version]) => ({
  manifest: { id, version }, publicationReview: { disposition: 'human-approved' },
}));
describe('next reviewed first-party release', () => {
  it('requires Blender 0.1.0 with the original nine apps and legacy Calculator', () => {
    expect(FIRST_PARTY_RELEASE_TARGETS).toContainEqual(['com.tomni.connector.blender', '0.1.0']);
    expect(firstPartyReleaseArtifactName('com.tomni.connector.blender', '0.1.0')).toBe('com.tomni.connector.blender-0.1.0.tomny');
    expect(complete()).toHaveLength(11);
    expect(() => assertFirstPartyReleaseCatalog(complete())).not.toThrow();
  });
  it('fails if Blender is missing, replaced by retired Studio, or version-mismatched', () => {
    const entries = complete();
    expect(() => assertFirstPartyReleaseCatalog(entries.filter(e => !e.manifest.id.endsWith('.blender')))).toThrow();
    for (const replacement of [{ id: 'com.tomni.studio', version: '1.0.1' }, { id: 'com.tomni.connector.blender', version: '1.0.1' }]) {
      expect(() => assertFirstPartyReleaseCatalog(entries.map(e => e.manifest.id.endsWith('.blender') ? { ...e, manifest: replacement } : e))).toThrow();
    }
  });
    it('allows local-only catalog signing only when every package is auto-approved', () => {
    expect(() => assertLocalOnlyCatalogSigningAllowed(true)).not.toThrow();
    expect(() => assertLocalOnlyCatalogSigningAllowed(false)).toThrow(/every release artifact to be auto-approved/i);
  });
  it('requires a publication review and rejects duplicate identities', () => {
    const entries = complete();
    expect(() => assertFirstPartyReleaseCatalog(entries.map(e => e.manifest.id.endsWith('.blender') ? { ...e, publicationReview: undefined } : e))).toThrow();
    expect(() => assertFirstPartyReleaseCatalog([...entries.slice(0, -1), entries[0]])).toThrow();
    expect(() => assertFirstPartyReleaseCatalog(entries.map(e => ({ ...e, publicationReview: { disposition: 'auto-approved' } })))).not.toThrow();
  });
});
