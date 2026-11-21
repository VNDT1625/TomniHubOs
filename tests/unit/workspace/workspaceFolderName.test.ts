/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Home workspace chip label: the folder name only, never a full path or trailing separator. */
import { describe, expect, it } from 'vitest';
import { workspaceFolderName } from '@/renderer/components/workspace/workspaceFolderName';

describe('workspaceFolderName', () => {
  it('shows the last folder segment for Windows and POSIX paths', () => {
    expect(workspaceFolderName('C:\\Users\\MyPC\\Tomny\\default')).toBe('default');
    expect(workspaceFolderName('/home/user/Tomny/Workspace')).toBe('Workspace');
  });

  it('ignores trailing separators and surrounding spaces', () => {
    expect(workspaceFolderName('C:\\Work\\my-app\\')).toBe('my-app');
    expect(workspaceFolderName('  /srv/projects/alpha/  ')).toBe('alpha');
  });

  it('returns the drive name for a bare drive path', () => {
    expect(workspaceFolderName('C:\\')).toBe('C:');
  });
});
