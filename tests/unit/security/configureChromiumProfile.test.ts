import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { resolveChromiumUserDataPath } from '@process/utils/configureChromiumProfile';

describe('resolveChromiumUserDataPath', () => {
  it('preserves the explicitly requested clean-machine profile after Dev app-name setup', () => {
    const parent = path.resolve('isolated-profile-parent');
    const currentUserData = path.join(parent, 'Tomny-Dev-2');
    const requestedProfile = path.join(parent, 'clean-machine-profile');
    expect(resolveChromiumUserDataPath(currentUserData, 'Tomny-Dev-2', requestedProfile))
      .toBe(path.resolve(requestedProfile));
  });

  it('uses the sibling Dev directory when no explicit clean profile is requested', () => {
    const currentUserData = path.join(path.resolve('user-data-parent'), 'Tomny');
    expect(resolveChromiumUserDataPath(currentUserData, 'Tomny-Dev-2'))
      .toBe(path.join(path.dirname(currentUserData), 'Tomny-Dev-2'));
  });

  it('rejects relative or NUL-containing clean profile paths', () => {
    expect(() => resolveChromiumUserDataPath(path.resolve('Tomny'), 'Tomny-Dev-2', 'relative-profile'))
      .toThrow('TOMNY_CLEAN_MACHINE_PROFILE_DIR must be an absolute path.');
    expect(() => resolveChromiumUserDataPath(path.resolve('Tomny'), 'Tomny-Dev-2', 'invalid\0profile'))
      .toThrow('TOMNY_CLEAN_MACHINE_PROFILE_DIR must be an absolute path.');
  });
});
