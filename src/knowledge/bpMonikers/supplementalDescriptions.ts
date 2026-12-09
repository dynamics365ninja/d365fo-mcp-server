/**
 * Short descriptions for monikers the extracted catalog knows by name only (no message,
 * no description in any rule resource class). They apply only where the catalog has no
 * text of its own, so a regenerated catalog that does carry text wins.
 *
 * Source: behaviour documented in src/tools/sdlc/bpPipelineParity.ts.
 */
export const SUPPLEMENTAL_DESCRIPTIONS: Readonly<Record<string, string>> = {
  BPUnusedStrFmtArgument:
    'A strFmt() placeholder (%1, %2, …) in the format string is never filled or an argument is unused. ' +
    'Often a false positive that accompanies BPErrorUnknownLabel: xppbp cannot read the compiled label ' +
    'assembly, so it sees no placeholders in the label text. Compile the labels and re-run before ' +
    'changing code or suppressing.',
};
