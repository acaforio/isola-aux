// Slot for an optional import extension: empty, the app imports only files from the computer.

/** True when an extension can import from a link. */
export const LINK_IMPORT = false;

/** The field to paste a link (none without the extension). */
export function LinkImportField(_props: { onImport(source: string): Promise<void> }) {
  return null;
}
