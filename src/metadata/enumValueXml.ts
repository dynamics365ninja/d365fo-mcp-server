/** Reads enum values from AOT XML, for the index and for the tools. */

/** Each `<AxEnumValue>` block; value blocks do not nest. */
const VALUE_BLOCK_RE = /<AxEnumValue\b[^>]*>([\s\S]*?)<\/AxEnumValue>/g;

/** The value names of an AxEnum or AxEnumExtension file. A value without a name is left out. */
export function enumValueNamesFromXml(xml: string): string[] {
  const names: string[] = [];
  for (const block of xml.matchAll(VALUE_BLOCK_RE)) {
    const name = /<Name>\s*([^<\s]+)\s*<\/Name>/.exec(block[1]);
    if (name) names.push(name[1]);
  }
  return names;
}
