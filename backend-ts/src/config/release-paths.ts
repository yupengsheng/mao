import { dirname, join, resolve } from 'node:path';

/** Resolve once, using the backend process's cwd and HOME (also used by deploy preflight). */
export function resolveReleasePaths(rawUploadDir: string): { uploadDir: string; stagingDir: string } {
  if (typeof rawUploadDir !== 'string' || !rawUploadDir.trim() || /[\x00-\x1f\x7f]/.test(rawUploadDir)) {
    throw new Error('FILE_UPLOAD_DIR (app.file.upload-dir) must be a non-empty path without control characters');
  }
  const home = process.env.HOME ?? '';
  let expanded = rawUploadDir;
  if (rawUploadDir.startsWith('~/') || rawUploadDir.startsWith('$HOME')) {
    if (!home) {
      throw new Error('FILE_UPLOAD_DIR references HOME, but the backend user has no HOME');
    }
    expanded = rawUploadDir.startsWith('~/')
      ? resolve(home, rawUploadDir.slice(2))
      : `${home}${rawUploadDir.slice(5)}`;
  }
  const uploadDir = resolve(expanded);
  const parent = dirname(uploadDir);
  const stagingDir = join(parent, 'releases-staging');
  if (uploadDir === parent || stagingDir === uploadDir) {
    throw new Error(`FILE_UPLOAD_DIR (${uploadDir}) must not overlap releases-staging`);
  }
  if (/[\x00-\x1f\x7f]/.test(uploadDir)) {
    throw new Error('Resolved FILE_UPLOAD_DIR contains control characters');
  }
  return { uploadDir, stagingDir };
}
