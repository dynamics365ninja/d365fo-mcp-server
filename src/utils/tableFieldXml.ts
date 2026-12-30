/** Reads one field out of the XML of a table. */

/** `<AxTableField>` named `fieldName` in a table document: its i:type and the XML after its name. */
export function readTableField(tableXml: string, fieldName: string): { fieldType: string; body: string } | undefined {
  const escaped = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(
    `<AxTableField\\b[^>]*?i:type="(AxTableField\\w+)"[^>]*>\\s*<Name>${escaped}</Name>([\\s\\S]*?)</AxTableField>`,
    'i',
  ).exec(tableXml);
  return m ? { fieldType: m[1], body: m[2] } : undefined;
}
