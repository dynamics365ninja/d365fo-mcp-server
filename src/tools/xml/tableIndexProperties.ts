/**
 * The scalar properties of one <AxTableIndex>, read and written in serializer order.
 *
 * The metadata reader drops an element that is out of order without an error: on
 * `<Name/><Fields/><AlternateKey>Yes</AlternateKey>` the platform's own serializer returns
 * AlternateKey=No, and an <AllowPageLocks>No</AllowPageLocks> behind <AlternateKey> comes back as
 * Yes. So nothing here is anchored to a neighbour that may be missing; a property goes in front of
 * the first element that sorts after it.
 *
 * The order is the one all 24,581 indexes of the shipped tables and table extensions use, with
 * <Tags> placed by the metamodel's serializer.
 */

const INDEX_ELEMENT_ORDER = [
  'Name', 'AllowDuplicates', 'AllowPageLocks', 'AlternateKey', 'ConfigurationKey', 'Enabled', 'IndexType',
  'IsManuallyUpdated', 'IsSystemGenerated', 'Tags', 'ValidTimeStateKey', 'ValidTimeStateMode', 'Fields',
] as const;

/** The properties modify-index sets, with the value the serializer omits. */
const OMITTED_DEFAULT = {
  AllowDuplicates: 'No', AlternateKey: 'No', Enabled: 'Yes', ValidTimeStateKey: 'No', ValidTimeStateMode: 'NoGap',
} as const;

export type IndexProperty = keyof typeof OMITTED_DEFAULT;

/** The part of the block in front of <Fields>: the only place a property is read from. */
function headOf(block: string): string {
  const at = block.search(/<Fields\b/);
  return at < 0 ? block : block.slice(0, at);
}

/** What the platform reads for `property`: an element behind <Fields> does not count. */
export function readIndexProperty(block: string, property: IndexProperty): string {
  return new RegExp(`<${property}>\\s*([^<]*?)\\s*</${property}>`).exec(headOf(block))?.[1] || OMITTED_DEFAULT[property];
}

/**
 * Set `property` on one <AxTableIndex> block (LF line endings). The default removes the element, as
 * the serializer does. A misplaced copy is not what the platform reads, so it is replaced.
 */
export function setIndexProperty(block: string, property: IndexProperty, value: string): { block: string; previous: string } {
  const previous = readIndexProperty(block, property);
  if (previous.toLowerCase() === value.toLowerCase()) return { block, previous };

  const cleared = block.replace(new RegExp(`(?:\\n[\\t ]*)?<${property}>[^<]*</${property}>`, 'g'), '');
  if (value === OMITTED_DEFAULT[property]) return { block: cleared, previous };

  const later = INDEX_ELEMENT_ORDER.slice(INDEX_ELEMENT_ORDER.indexOf(property) + 1);
  const next = new RegExp(`(\\n[\\t ]*)?<(?:${later.join('|')})\\b`).exec(cleared);
  const at = next?.index ?? cleared.search(/\n?[\t ]*<\/AxTableIndex>/);
  // Same line break and indent as the element it goes in front of; none in a one-line file.
  const lead = next ? next[1] ?? '' : /(\n[\t ]*)<Name>/.exec(cleared)?.[1] ?? '';
  return { block: `${cleared.slice(0, at)}${lead}<${property}>${value}</${property}>${cleared.slice(at)}`, previous };
}
