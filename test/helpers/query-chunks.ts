/**
 * Helper to recursively search for a specific table column in the SQL queryChunks.
 * Returns true if the column is found in the predicate structure.
 */
export function containsColumn(
  queryChunks: any[] | undefined,
  columnName: string
): boolean {
  if (!queryChunks || !Array.isArray(queryChunks)) {
    return false;
  }

  for (const chunk of queryChunks) {
    // Check if this chunk is the named column directly
    if (chunk && chunk.name === columnName) {
      return true;
    }

    // Recursively check nested SQL objects
    if (chunk && chunk.queryChunks) {
      if (containsColumn(chunk.queryChunks, columnName)) {
        return true;
      }
    }
  }

  return false;
}
