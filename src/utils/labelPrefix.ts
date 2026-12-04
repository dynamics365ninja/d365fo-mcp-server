/**
 * The company display word (naming.labelPrefix, env EXTENSION_LABEL_PREFIX).
 *
 * A custom privilege or data entity sits in the same list as the standard ones,
 * and users tell them apart by the label. The object prefix is a code ("CON"),
 * the label should carry a word people recognise ("Contoso").
 *
 * Advisory only: the server never rewrites label text because of this setting.
 * It names the word in the guidance and warns when a create writes a label of
 * one of the covered types without it. Empty (the default) = no behaviour at all.
 */

/** Object types whose label is shown next to standard objects of the same type. */
const LABEL_PREFIX_TYPES = new Set(['security-privilege', 'security-duty', 'security-role', 'data-entity']);

/** The configured display word, trimmed; '' when not set. */
export function getLabelPrefix(): string {
  return process.env.EXTENSION_LABEL_PREFIX?.trim() || '';
}

export function labelPrefixApplies(objectType: string): boolean {
  return LABEL_PREFIX_TYPES.has(objectType);
}

/** True when `text` starts with `word` as a whole word, ignoring case. */
export function startsWithWord(text: string, word: string): boolean {
  // Matched on the original text: lower-casing can change a string's length.
  const escaped = word.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(text.trim());
}

/**
 * A warning when a create of a covered type will carry a label that does not start
 * with the configured display word. '' when nothing is configured, the type is not
 * covered, the label already starts with the word, or the label is an `@File:Id`
 * reference (its text is not known here; the caller chose it on purpose).
 *
 * `label` is the raw `properties.label` before it is resolved to a label id.
 */
export function labelPrefixNote(objectType: string, objectName: string, label: unknown): string {
  const word = getLabelPrefix();
  if (!word || !labelPrefixApplies(objectType)) return '';
  // A value that is not text cannot be judged; only a missing label is "no label text".
  if (label !== undefined && label !== null && typeof label !== 'string') return '';
  if (typeof label === 'string' && label.trim().startsWith('@')) return '';
  if (typeof label === 'string' && startsWithWord(label, word)) return '';
  const given = typeof label === 'string' && label.trim() !== '';
  // Without a label from the caller nothing was "given": say what to pass, not that it was kept.
  const finding = given
    ? `its label "${label}" does not start with the company label prefix "${word}"`
    : `no label was passed, and its label should start with the company label prefix "${word}"`;
  const outcome = given ? 'The label text was not changed' : 'No prefix was added for you';
  return (
    `\n\n⚠️ ${objectType} ${objectName}: ${finding} (naming.labelPrefix), so users can tell it from a ` +
    `standard ${objectType}. ${outcome}: set Label (modify-property) to a label id whose text starts with ` +
    `"${word}" (labels tool), or ignore this if it is on purpose.`
  );
}
