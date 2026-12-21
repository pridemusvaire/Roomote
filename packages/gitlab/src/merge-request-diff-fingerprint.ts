import { z } from 'zod';

export const mergeRequestVersionSchema = z
  .object({ id: z.number(), head_commit_sha: z.string() })
  .passthrough();

const mergeRequestVersionDiffSchema = z
  .object({
    old_path: z.string(),
    new_path: z.string(),
    a_mode: z.string().nullable().optional(),
    b_mode: z.string().nullable().optional(),
    new_file: z.boolean().optional(),
    renamed_file: z.boolean().optional(),
    deleted_file: z.boolean().optional(),
    diff: z.string(),
  })
  .passthrough();

export const mergeRequestVersionDetailSchema = z
  .object({ diffs: z.array(mergeRequestVersionDiffSchema) })
  .passthrough();

type VersionDetail = z.infer<typeof mergeRequestVersionDetailSchema>;

// A merge from the target branch shifts line numbers and function context in
// hunk headers without changing the merge request's own change, so headers
// are compared without them.
const HUNK_HEADER = /^@@ .* @@.*$/gm;

/**
 * Canonical text for one file, or `null` when the diff cannot be trusted to
 * show the whole change. GitLab returns an empty `diff` for diffs it will not
 * render (too large, generated, binary), so an empty diff only counts when
 * the file entry itself is the whole change (a pure rename or mode change).
 */
function fingerprintFile(file: VersionDetail['diffs'][number]): string | null {
  const modeChanged = (file.a_mode ?? '') !== (file.b_mode ?? '');

  if (file.diff === '' && !file.renamed_file && !modeChanged) {
    return null;
  }

  return JSON.stringify([
    file.old_path,
    file.new_path,
    file.a_mode ?? '',
    file.b_mode ?? '',
    Boolean(file.new_file),
    Boolean(file.renamed_file),
    Boolean(file.deleted_file),
    file.diff.replace(HUNK_HEADER, '@@'),
  ]);
}

function fingerprintVersion(version: VersionDetail): string[] | null {
  const files = version.diffs.map(fingerprintFile);

  return files.includes(null) ? null : (files as string[]).sort();
}

/** True only when both versions show the same, fully rendered change. */
export function haveSameMergeRequestChange(
  previous: VersionDetail,
  current: VersionDetail,
): boolean {
  const previousFiles = fingerprintVersion(previous);
  const currentFiles = fingerprintVersion(current);

  return (
    previousFiles !== null &&
    currentFiles !== null &&
    previousFiles.length === currentFiles.length &&
    previousFiles.every((file, index) => file === currentFiles[index])
  );
}
