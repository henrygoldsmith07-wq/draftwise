export interface ClipboardWriter {
  writeText(data: string): Promise<void>;
}

export type ClipboardCopyResult = "copied" | "unavailable" | "rejected";

/**
 * Copy text without letting a browser permission or secure-context failure
 * escape as an unhandled rejection. The caller can then offer a manual route.
 */
export async function copyTextToClipboard(
  text: string,
  clipboard: ClipboardWriter | null | undefined,
): Promise<ClipboardCopyResult> {
  if (!clipboard) return "unavailable";
  try {
    await clipboard.writeText(text);
    return "copied";
  } catch {
    return "rejected";
  }
}
