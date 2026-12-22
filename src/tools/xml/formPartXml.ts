/**
 * Builder for AxFormPart XML: the AOT object that lets a form be shown as a part (a FactBox
 * or a preview pane) of another form, and the target of a FormPart menu item.
 *
 * Shape from the shipped AxFormPart files (222 in the platform packages): no default
 * namespace, <Name>, then <Caption> and <Form>, the order the metamodel declares them in.
 * The type has no Tags property, so none is written.
 */
import { escapeXml } from '../../utils/xmlEscape.js';

const KNOWN = new Set(['form', 'caption', 'tags']);

/** `properties` keys the generator does not read; the create reply lists them. */
export function findIgnoredFormPartProperties(properties?: Record<string, any>): string[] {
  return Object.keys(properties ?? {}).filter(k => !KNOWN.has(k) && properties![k] !== undefined);
}

export function buildAxFormPartXml(name: string, properties?: Record<string, any>): string {
  const p = properties ?? {};
  const form = typeof p.form === 'string' ? p.form.trim() : '';
  if (!form) {
    throw new Error(
      `form-part '${name}': properties.form is required — the form the part shows. ` +
      `Create that form first (usually with the FormPart pattern), then the part.`,
    );
  }
  const caption = p.caption !== undefined && p.caption !== '' ? `\t<Caption>${escapeXml(String(p.caption))}</Caption>\n` : '';
  return `<?xml version="1.0" encoding="utf-8"?>
<AxFormPart xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${name}</Name>
${caption}\t<Form>${escapeXml(form)}</Form>
</AxFormPart>
`;
}
