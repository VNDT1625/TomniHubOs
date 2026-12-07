import * as path from 'path';

/** Resolve the unpackaged Dev profile after app.setName() has selected the Dev application name. */
export const resolveChromiumUserDataPath = (
  currentUserDataPath: string,
  devAppName: string,
  cleanMachineProfile?: string
): string => {
  if (cleanMachineProfile !== undefined) {
    if (!path.isAbsolute(cleanMachineProfile) || cleanMachineProfile.includes('\0')) {
      throw new Error('TOMNY_CLEAN_MACHINE_PROFILE_DIR must be an absolute path.');
    }
    return path.resolve(cleanMachineProfile);
  }
  return path.join(path.dirname(currentUserDataPath), devAppName);
};
