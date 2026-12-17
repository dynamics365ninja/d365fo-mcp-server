/**
 * Shared builders for AxService / AxServiceGroup XML, plus string-level editors
 * for adding and removing <AxServiceOperation> entries from an existing file.
 *
 * Element shapes verified against the real AOT on the dev VM
 * (`ApplicationSuite/Foundation/AxService/*.xml`, `.../AxServiceGroup/*.xml`):
 *
 *   AxService        → Name, [Class], [Description], [ExternalName], [Namespace],
 *                      ServiceOperations/AxServiceOperation
 *   AxServiceOperation → Name, [EnableIdempotence], [Method], [SubscriberAccessLevel/Read]
 *   AxServiceGroup   → Name, [AutoDeploy], [Description], Services/AxServiceGroupService
 *   AxServiceGroupService → Name, Service
 *
 * Child elements are ordered Name-first then alphabetically, which is what every
 * shipped file does — the deserializer is order-sensitive for DataContract members.
 *
 * The operation's <Method> is the X++ method on the service class; <Name> is the
 * externally visible operation name. All 40 shipped AxService files carry
 * <Class>, <ExternalName> and <ServiceOperations>, so those are always emitted
 * (defaulting to the service name) rather than left out.
 */
import { escapeXml } from '../../utils/xmlEscape.js';


interface ServiceOperationDef {
  /** Externally visible operation name. Defaults to `method`. */
  name?: string;
  /** X++ method on the service class. Defaults to `name`. */
  method?: string;
  /** Yes when the operation is safe to repeat (GET-like). */
  enableIdempotence?: boolean | string;
  /** Read access for external subscribers, e.g. "Allow". */
  subscriberAccessLevelRead?: string;
}

interface ServiceGroupServiceDef {
  /** Entry name inside the group. Defaults to `service`. */
  name?: string;
  /** The AxService this entry points at. Defaults to `name`. */
  service?: string;
}

function yesNo(value: boolean | string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') return value;
  return value ? 'Yes' : 'No';
}

/** Accepts ["opA", "opB"] shorthand as well as the full object form. */
function normalizeOperations(raw: unknown): ServiceOperationDef[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(op => (typeof op === 'string' ? { name: op } : (op as ServiceOperationDef)));
}

/** Accepts ["MyService"] shorthand as well as the full object form. */
function normalizeGroupServices(raw: unknown): ServiceGroupServiceDef[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(s => (typeof s === 'string' ? { service: s } : (s as ServiceGroupServiceDef)));
}

/**
 * properties.serviceClass / properties.class  — X++ class holding the operation
 *                                               methods. Defaults to the service name.
 * properties.externalName                     — defaults to the service name.
 * properties.namespace                        — SOAP namespace (rarely needed).
 * properties.description                      — label id or free text.
 * properties.operations                       — ["lookup"] or
 *                                               [{ name?, method?, enableIdempotence?,
 *                                                  subscriberAccessLevelRead? }]
 */
export function buildAxServiceXml(serviceName: string, properties?: Record<string, any>): string {
  const serviceClass: string = properties?.serviceClass || properties?.class || serviceName;
  const externalName: string = properties?.externalName || serviceName;
  const namespace: string | undefined = properties?.namespace;
  const description: string | undefined = properties?.description;
  const operations = normalizeOperations(properties?.operations);

  const operationsXml = operations.length
    ? operations.map(op => {
      const opName = op.name || op.method || '';
      const method = op.method || op.name || '';
      const inner: string[] = [`\t\t\t<Name>${opName}</Name>`];
      const idempotence = yesNo(op.enableIdempotence);
      if (idempotence) inner.push(`\t\t\t<EnableIdempotence>${idempotence}</EnableIdempotence>`);
      inner.push(`\t\t\t<Method>${method}</Method>`);
      if (op.subscriberAccessLevelRead) {
        inner.push(
          `\t\t\t<SubscriberAccessLevel>\n\t\t\t\t<Read>${op.subscriberAccessLevelRead}</Read>\n\t\t\t</SubscriberAccessLevel>`,
        );
      }
      return `\t\t<AxServiceOperation>\n${inner.join('\n')}\n\t\t</AxServiceOperation>`;
    }).join('\n')
    : '';

  const operationsBlock = operations.length
    ? `\t<ServiceOperations>\n${operationsXml}\n\t</ServiceOperations>`
    : `\t<ServiceOperations />`;

  return `<?xml version="1.0" encoding="utf-8"?>
<AxService xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${serviceName}</Name>
\t<Class>${serviceClass}</Class>${description ? `\n\t<Description>${escapeXml(description)}</Description>` : ''}
\t<ExternalName>${externalName}</ExternalName>${namespace ? `\n\t<Namespace>${namespace}</Namespace>` : ''}
${operationsBlock}
</AxService>
`;
}

/**
 * properties.autoDeploy   — Yes publishes the group at /api/services without a
 *                           manual deployment step.
 * properties.description  — label id or free text.
 * properties.services     — ["MyService"] or [{ name?, service? }]
 */
export function buildAxServiceGroupXml(groupName: string, properties?: Record<string, any>): string {
  const autoDeploy = yesNo(properties?.autoDeploy);
  const description: string | undefined = properties?.description;
  const services = normalizeGroupServices(properties?.services);

  const servicesXml = services.length
    ? services.map(s => {
      const entryName = s.name || s.service || '';
      const target = s.service || s.name || '';
      return `\t\t<AxServiceGroupService>\n\t\t\t<Name>${entryName}</Name>\n\t\t\t<Service>${target}</Service>\n\t\t</AxServiceGroupService>`;
    }).join('\n')
    : '';

  const servicesBlock = services.length
    ? `\t<Services>\n${servicesXml}\n\t</Services>`
    : `\t<Services />`;

  return `<?xml version="1.0" encoding="utf-8"?>
<AxServiceGroup xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${groupName}</Name>${autoDeploy ? `\n\t<AutoDeploy>${autoDeploy}</AutoDeploy>` : ''}${description ? `\n\t<Description>${escapeXml(description)}</Description>` : ''}
${servicesBlock}
</AxServiceGroup>
`;
}

// ─── String-level editors ────────────────────────────────────────────────────

/** Text of the first `<tag>…</tag>` inside `block`, or '' when absent. */
function childText(block: string, tag: string): string {
  const m = new RegExp(String.raw`<${tag}>([\s\S]*?)</${tag}>`).exec(block);
  return m ? m[1].trim() : '';
}

/** Every <AxServiceOperation> in the XML, with its byte range. */
function scanServiceOperations(xml: string): Array<{ name: string; method: string; from: number; to: number }> {
  const found: Array<{ name: string; method: string; from: number; to: number }> = [];
  const re = /[\t ]*<AxServiceOperation>[\s\S]*?<\/AxServiceOperation>\n?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const block = m[0];
    found.push({
      name: childText(block, 'Name'),
      method: childText(block, 'Method'),
      from: m.index,
      to: m.index + block.length,
    });
  }
  return found;
}

// ─── add-service-operation ───────────────────────────────────────────────────

export type AddServiceOperationResult =
  | { kind: 'added'; xml: string; added: { operationName: string; methodName: string } }
  /** An operation with that <Name> is already there — idempotent no-op. */
  | { kind: 'already-present'; existing: { operationName: string; methodName: string } }
  /** No <ServiceOperations> collection to insert into. */
  | { kind: 'no-collection' }
  /** Not an AxService; the caller declines. */
  | { kind: 'unsupported' };

/**
 * Add one <AxServiceOperation> to an AxService.
 *
 * Shape: <Name> then <Method>, both required.  methodName defaults to
 * operationName (equal in 390 of the 570 shipped operations).
 * Idempotent on operationName (case-insensitive).
 */
export function addServiceOperation(
  xml: string,
  spec: { operationName: string; methodName?: string },
): AddServiceOperationResult {
  if (!/<AxService\b/.test(xml)) return { kind: 'unsupported' };

  const operationName = String(spec.operationName).trim();
  const methodName = String(spec.methodName ?? '').trim() || operationName;

  const existing = scanServiceOperations(xml).find(
    op => op.name.toLowerCase() === operationName.toLowerCase(),
  );
  if (existing) return { kind: 'already-present', existing: { operationName: existing.name, methodName: existing.method } };

  const block =
    `\t\t<AxServiceOperation>\n` +
    `\t\t\t<Name>${escapeXml(operationName)}</Name>\n` +
    `\t\t\t<Method>${escapeXml(methodName)}</Method>\n` +
    `\t\t</AxServiceOperation>\n`;

  // Handle both empty spellings: self-closing and paired empty.
  const empty = /<ServiceOperations>\s*<\/ServiceOperations>|<ServiceOperations\s*\/>/;
  if (empty.test(xml)) {
    return {
      kind: 'added',
      xml: xml.replace(empty, () => `<ServiceOperations>\n${block}\t</ServiceOperations>`),
      added: { operationName, methodName },
    };
  }

  const close = xml.indexOf('</ServiceOperations>');
  if (close < 0) return { kind: 'no-collection' };

  // Insert before the closing tag, consuming the whitespace run that is the tag's indent.
  let from = close;
  while (from > 0 && /\s/.test(xml[from - 1])) from--;
  return {
    kind: 'added',
    xml: `${xml.slice(0, from)}\n${block}\t${xml.slice(close)}`,
    added: { operationName, methodName },
  };
}

// ─── remove-service-operation ────────────────────────────────────────────────

export type RemoveServiceOperationResult =
  | { kind: 'removed'; xml: string; removed: { operationName: string } }
  /** No operation matched. `present` lists the ones there are, for the error. */
  | { kind: 'not-found'; present: string[] }
  /** Not an AxService; the caller declines. */
  | { kind: 'unsupported' };

/**
 * Remove one <AxServiceOperation> from an AxService by name.
 *
 * When the last operation goes, <ServiceOperations> is collapsed to the
 * self-closing form the Microsoft serializer uses for an empty collection.
 */
export function removeServiceOperation(
  xml: string,
  spec: { operationName: string },
): RemoveServiceOperationResult {
  if (!/<AxService\b/.test(xml)) return { kind: 'unsupported' };

  const operationName = String(spec.operationName).trim();
  const entries = scanServiceOperations(xml);
  const present = entries.map(e => e.name);

  const hit = entries.find(e => e.name.toLowerCase() === operationName.toLowerCase());
  if (!hit) return { kind: 'not-found', present };

  let updated = xml.slice(0, hit.from) + xml.slice(hit.to);

  // Last one out — collapse to self-closing.
  if (entries.length === 1) {
    updated = updated.replace(/<ServiceOperations>\s*<\/ServiceOperations>/, '<ServiceOperations />');
  }

  return { kind: 'removed', xml: updated, removed: { operationName: hit.name } };
}
