/**
 * Shared builder for AxSecurityPrivilege XML.
 *
 * createD365File.ts and generateD365Xml.ts each expose a mirrored
 * XmlTemplateGenerator class; both delegate here so the two cannot drift.
 *
 * Element order matches the Microsoft metadata serializer, verified against
 * real shipped privileges in
 *   ApplicationCommon\AxSecurityPrivilege\AgentFeedEntity{Maintain,View}.xml:
 *   • AxSecurityDataEntityPermission children:  Grant, Name, Fields, Methods
 *     (Grant FIRST — unlike AxSecurityEntryPointReference, which is Name-first)
 *   • <Grant> CRUD elements are alphabetical:   Correct, Create, Delete, Read, Update
 *
 * properties.label         – label id (default: @TODO:LabelId)
 * properties.targetObject  – ObjectName of the target menu item (optional)
 * properties.objectType    – EntryPointType: None | MenuItemDisplay | MenuItemOutput |
 *                            MenuItemAction | ServiceOperation (default: MenuItemDisplay)
 * properties.accessLevel   – 'view' | 'read' (Read only) | 'maintain' (full CRUD).
 *                            Default 'view'.
 * properties.dataEntity    – Name of the data entity to grant permissions on (optional)
 * properties.entityMethods – Methods of that data entity the privilege may invoke (optional)
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { assertKnownEnumValue, SECURITY_ENTRY_POINT_TYPES } from '../../utils/axEnumProperties.js';

/** The only two grant shapes this builder can emit. Anything else is a wrong privilege. */
const ACCESS_LEVELS = ['view', 'read', 'maintain'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/**
 * The CRUD block of a <Grant>, for either place a privilege carries one.
 *
 * ONE function on purpose. The two call sites drifted before: the data-entity
 * branch emitted alphabetically and the entry-point branch emitted
 * Read/Update/Create/Delete, so `maintain` on an entry point silently granted
 * read+update — the Microsoft deserializer is sequence-ordered and dropped the
 * rest. Both build clean and pass xppbp, which is why nothing caught it until a
 * live round trip did (eval case L2-object-delete-and-entry-point-cleanup).
 *
 * That same round trip then caught the second half, in THIS function's own
 * reasoning. It used to withhold `Correct` from entry points, on the stated
 * grounds that it is a data-entity permission and granting it "would grant more
 * than was asked". That was wrong. Measured over every AxSecurityPrivilege in
 * PackagesLocalDirectory — 20,164 files, 30,169 entry-point <Grant> blocks:
 *
 *   14034  Correct,Create,Delete,Read,Update
 *   12765  Read
 *    2050  Correct,Create,Delete,Invoke,Read,Update
 *     660  Create,Read,Update
 *     586  Read,Update
 *      65  Correct,Create,Read,Update
 *       3  Delete
 *
 * The shape emitted for `maintain` — Create,Delete,Read,Update — occurs ZERO
 * times. Withholding `Correct` granted LESS than the AOT designer's own Delete
 * level: the same silent-underspecification as the ordering bug, and just as
 * invisible to the compiler and to xppbp.
 *
 * `Invoke` splits by entry-point type rather than by access level, so it is the
 * one thing this still keys on: 1066 of ServiceOperation's 1074 grants carry it
 * (99.3%), against 659 of MenuItemDisplay's 21769 (3.0%) and comparable rates on
 * the other two menu-item types. Majority behaviour on both sides of that split.
 */
function buildGrantXml(al: AccessLevel, entryPointType?: string): string {
  const i = '\t\t\t\t';
  if (al !== 'maintain') return `${i}<Read>Allow</Read>`;
  const ops = entryPointType === 'ServiceOperation'
    ? ['Correct', 'Create', 'Delete', 'Invoke', 'Read', 'Update']
    : ['Correct', 'Create', 'Delete', 'Read', 'Update'];
  return ops.map(op => `${i}<${op}>Allow</${op}>`).join('\n');
}

/**
 * The part of a permission block in front of its nested collections: an entry point's
 * <Forms> and a data entity permission's <Fields> / <Methods> hold <Grant>s of their own
 * (form data sources, fields, methods). An entry point or data entity permission without
 * a <Grant> of its own (17 and 2 shipped) would otherwise be read, and rewritten, through
 * the first nested one.
 */
function ownHead(block: string): string {
  const at = block.search(/<(?:Forms|Fields|Methods)\b/);
  return at < 0 ? block : block.slice(0, at);
}

/** The rights of a <Grant> and their values ("Read" → "Allow"), from a permission block. */
function grantOf(block: string): Map<string, string> {
  const body = /<Grant>([\s\S]*?)<\/Grant>/.exec(ownHead(block))?.[1] ?? '';
  return new Map([...body.matchAll(/<(\w+)>\s*(\w+)\s*<\/\1>/g)].map(m => [m[1], m[2]] as [string, string]));
}

/** The rights a grant allows, sorted and joined for a message ("Read", "Correct+Create+…"). */
function describeGrant(grant: Map<string, string>): string {
  const allowed = [...grant].filter(([, v]) => v === 'Allow').map(([k]) => k).sort();
  return allowed.length ? allowed.join('+') : '(nothing)';
}

/** Same rights with the same values, in any order. */
function sameGrant(a: Map<string, string>, b: Map<string, string>): boolean {
  return a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
}

/**
 * `block` with its own <Grant> (either spelling) replaced by `grantXml`, kept at the <Grant>'s
 * indent. Without one, the <Grant> is written where the serializer has it: right after <Name> in
 * an entry point (`after: 'name'`), first in a data entity permission (`after: 'open'`).
 */
function replaceGrant(block: string, grantXml: string, after: 'name' | 'open'): string {
  const head = ownHead(block);
  const rest = block.slice(head.length);
  const own = /([\t ]*)(?:<Grant>[\s\S]*?<\/Grant>|<Grant\s*\/>)/;
  if (own.test(head)) {
    return head.replace(own, (_m, indent: string) => `${indent}<Grant>\n${grantXml}\n${indent}</Grant>`) + rest;
  }
  const indent = /^([\t ]*)<Name>/m.exec(head)?.[1] ?? '\t\t\t';
  const grant = `${indent}<Grant>\n${grantXml}\n${indent}</Grant>\n`;
  const anchor = after === 'name' ? /<Name>[^<]*<\/Name>[\t ]*\n/ : /<AxSecurityDataEntityPermission>[\t ]*\n/;
  return head.replace(anchor, m => `${m}${grant}`) + rest;
}

export function buildAxSecurityPrivilegeXml(name: string, properties?: Record<string, any>): string {
  return addEntryPoints(name, buildPrivilegeXml(name, properties), properties);
}

/** properties.entryPoints: [{ objectName, objectType?, name?, accessLevel? }]; type and level fall back to the privilege's. */
function addEntryPoints(privilege: string, xml: string, properties?: Record<string, any>): string {
  const list: unknown = properties?.entryPoints;
  if (list === undefined || list === null) return xml;
  const refuse = (why: string): never => {
    throw new Error(`Security privilege '${privilege}': ${why} — nothing was written.`);
  };
  if (!Array.isArray(list)) return refuse('entryPoints must be a list of { objectName, objectType?, name?, accessLevel? }');
  for (const entry of list) {
    const spec = typeof entry === 'string' ? { objectName: entry } : entry;
    const objectName = String(spec?.objectName ?? '').trim();
    if (!objectName) return refuse('every entry of entryPoints needs an objectName');
    const r = addSecurityEntryPoint(xml, {
      objectName, objectType: spec.objectType ?? properties?.objectType ?? 'MenuItemDisplay', name: spec.name ?? undefined,
      accessLevel: spec.accessLevel ?? properties?.accessLevel ?? undefined,
    });
    if (r.kind === 'added') { xml = r.xml; continue; }
    if (r.kind === 'bad-object-type') return refuse(`objectType "${r.given}" of entry point '${objectName}' is not one of ${SECURITY_ENTRY_POINT_TYPES.join(', ')}`);
    if (r.kind === 'bad-access-level') return refuse(`accessLevel "${r.given}" of entry point '${objectName}' is not one of ${ACCESS_LEVELS.join(', ')}`);
    if (r.kind === 'already-present' || r.kind === 'grant-updated' || r.kind === 'different-target') {
      return refuse(`two entry points are called '${r.existing.name}'; give one of them its own name`);
    }
    return refuse(`entry point '${objectName}' could not be placed`);
  }
  return xml;
}

function buildPrivilegeXml(name: string, properties?: Record<string, any>): string {
  const label = properties?.label || '@TODO:LabelId';
  const targetObject: string | undefined = properties?.targetObject;

  // <ObjectType> is the EntryPointType enum — an unknown value is dropped by the
  // deserializer, leaving the entry point pointing at nothing.
  const objType: string = assertKnownEnumValue(
    `Security privilege '${name}': objectType`,
    properties?.objectType,
    SECURITY_ENTRY_POINT_TYPES,
    'MenuItemDisplay',
  );

  // Only 'maintain' ever produced a CRUD grant; EVERY other string — including the
  // plausible-sounding 'full', 'edit', 'update', 'delete' — fell through to the
  // read-only branch. That privilege builds clean, passes BP, and grants the wrong
  // permissions, which is the one failure class a security object must not have.
  // So this is a closed enum, not a comparison.
  const rawAccess = properties?.accessLevel === undefined || properties?.accessLevel === null
    ? 'view'
    : String(properties.accessLevel).trim().toLowerCase();
  if (!(ACCESS_LEVELS as readonly string[]).includes(rawAccess)) {
    throw new Error(
      `Security privilege '${name}': accessLevel "${properties?.accessLevel}" is not supported — ` +
      `nothing was written. Use "maintain" for full CRUD (Read+Update+Create+Delete, plus Correct on a ` +
      `data entity) or "view"/"read" for Read only. There is no "full"/"edit" level here — those used to ` +
      `be accepted and silently degraded to Read-only.`,
    );
  }
  // Narrowed, not asserted: the guard above already rejected anything outside
  // the closed enum, so this is the type catching up with the check.
  const al = rawAccess as AccessLevel;

  let entryPointsXml: string;
  if (targetObject) {
    const grantXml = buildGrantXml(al, objType);
    entryPointsXml = `\n\t\t<AxSecurityEntryPointReference>\n\t\t\t<Name>${targetObject}</Name>\n\t\t\t<Grant>\n${grantXml}\n\t\t\t</Grant>\n\t\t\t<ObjectName>${targetObject}</ObjectName>\n\t\t\t<ObjectType>${objType}</ObjectType>\n\t\t\t<Forms />\n\t\t</AxSecurityEntryPointReference>\n\t`;
  } else {
    entryPointsXml = '';
  }

  const dataEntity: string | undefined = properties?.dataEntity;
  let dataEntityPermissionsXml: string;
  if (dataEntity) {
    const grantXml = buildGrantXml(al);
    // Grant comes before Name for data-entity permissions.
    const normalized = normalizeEntityMethods(properties?.entityMethods);
    if ('bad' in normalized) {
      throw new Error(
        `Security privilege '${name}': entityMethods entry "${normalized.bad}" is not a method name — nothing was written.`,
      );
    }
    dataEntityPermissionsXml = `\n\t\t<AxSecurityDataEntityPermission>\n\t\t\t<Grant>\n${grantXml}\n\t\t\t</Grant>\n\t\t\t<Name>${dataEntity}</Name>\n\t\t\t<Fields />\n${entityMethodsXml(normalized.methods)}\t\t</AxSecurityDataEntityPermission>\n\t`;
  } else {
    const stray = normalizeEntityMethods(properties?.entityMethods);
    if (!('methods' in stray) || stray.methods.length) {
      throw new Error(
        `Security privilege '${name}': entityMethods needs properties.dataEntity, the entity the methods belong to — nothing was written.`,
      );
    }
    dataEntityPermissionsXml = '';
  }

  const dataEntityPermissionsElement = dataEntityPermissionsXml
    ? `<DataEntityPermissions>${dataEntityPermissionsXml}</DataEntityPermissions>`
    : '<DataEntityPermissions />';

  return `<?xml version="1.0" encoding="utf-8"?>
<AxSecurityPrivilege xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${name}</Name>
\t<Label>${escapeXml(label)}</Label>
\t${dataEntityPermissionsElement}
\t<DirectAccessPermissions />
\t<EntryPoints>${entryPointsXml}</EntryPoints>
\t<FormControlOverrides />
</AxSecurityPrivilege>`;
}

// ─── Entry-point removal ─────────────────────────────────────────────────────

/** One entry point as it is written into an AxSecurityPrivilege's <EntryPoints>. */
export interface SecurityEntryPointRef {
  /** <Name> — the entry point's own name, conventionally equal to ObjectName. */
  name: string;
  /** <ObjectName> — the menu item / service operation the entry point grants. */
  objectName: string;
  /** <ObjectType> — the EntryPointType enum value. */
  objectType: string;
}

export type RemoveEntryPointResult =
  /** Removed. `removed` is the entry that went, `xml` the updated document. */
  | { kind: 'removed'; xml: string; removed: SecurityEntryPointRef }
  /** No entry point matched. `present` lists the ones there are, for the error. */
  | { kind: 'not-found'; present: SecurityEntryPointRef[] }
  /** More than one entry point matched — refuse rather than pick. */
  | { kind: 'ambiguous'; matches: SecurityEntryPointRef[] }
  /** Not an AxSecurityPrivilege; the caller declines. */
  | { kind: 'unsupported' };

/** Text of the first `<tag>…</tag>` inside `block`, or '' when absent. */
function childText(block: string, tag: string): string {
  const m = new RegExp(String.raw`<${tag}>([\s\S]*?)</${tag}>`).exec(block);
  return m ? m[1].trim() : '';
}

/**
 * Every <AxSecurityEntryPointReference> in the privilege, with its byte range.
 *
 * Matched non-greedily on the element, not on `<Name>`: a privilege's own <Name>
 * and its <DataEntityPermissions> entries carry <Name> too, and an entry point's
 * <Grant> holds a whole CRUD block of its own.
 */
function scanEntryPoints(xml: string): Array<SecurityEntryPointRef & { from: number; to: number }> {
  const found: Array<SecurityEntryPointRef & { from: number; to: number }> = [];
  const re = /[\t ]*<AxSecurityEntryPointReference>[\s\S]*?<\/AxSecurityEntryPointReference>\n?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const block = m[0];
    found.push({
      name: childText(block, 'Name'),
      objectName: childText(block, 'ObjectName'),
      objectType: childText(block, 'ObjectType'),
      from: m.index,
      to: m.index + block.length,
    });
  }
  return found;
}

/**
 * Remove one <AxSecurityEntryPointReference> from an AxSecurityPrivilege.
 *
 * The inverse of what buildAxSecurityPrivilegeXml writes for `targetObject`, and
 * the only grounded way to take a menu item's security exposure back off a
 * privilege: there is no bridge operation for security objects at all (they are
 * deliberately excluded from BRIDGE_CREATE_TYPES for the same reason — the
 * generic property channel cannot carry <EntryPoints>), so the alternative was a
 * whole-file overwrite.
 *
 * Identified by `name`, or by `objectName` (+ `objectType` when the same object
 * is referenced through more than one entry-point type). Two matches are refused
 * rather than resolved: removing the wrong entry point silently revokes access
 * to a different menu item, which builds clean and only surfaces as a user
 * losing a form.
 *
 * When the last entry point goes, <EntryPoints> is collapsed to the self-closing
 * spelling the serializer uses for an empty collection.
 */
export function removeSecurityEntryPoint(
  xml: string,
  criteria: { name?: string; objectName?: string; objectType?: string },
): RemoveEntryPointResult {
  if (!/<AxSecurityPrivilege\b/.test(xml)) return { kind: 'unsupported' };

  const entries = scanEntryPoints(xml);
  const present = entries.map(({ name, objectName, objectType }) => ({ name, objectName, objectType }));

  const eq = (a: string, b: string | undefined) =>
    b !== undefined && a.toLowerCase() === b.trim().toLowerCase();

  const matches = entries.filter(e => {
    if (criteria.name !== undefined) return eq(e.name, criteria.name);
    if (!eq(e.objectName, criteria.objectName)) return false;
    return criteria.objectType === undefined || eq(e.objectType, criteria.objectType);
  });

  if (matches.length === 0) return { kind: 'not-found', present };
  if (matches.length > 1) {
    return {
      kind: 'ambiguous',
      matches: matches.map(({ name, objectName, objectType }) => ({ name, objectName, objectType })),
    };
  }

  const hit = matches[0];
  let updated = xml.slice(0, hit.from) + xml.slice(hit.to);

  // Last one out — collapse the collection to the SAME empty spelling
  // buildAxSecurityPrivilegeXml above emits for a privilege created without a
  // targetObject, so a privilege stripped back to nothing is byte-identical to one
  // that never had an entry point (see the round-trip test). Deliberately the
  // paired form rather than `<EntryPoints />`: that is what this builder writes and
  // what the create path's golden records, and the two must not disagree over a
  // difference the deserializer cannot see.
  if (entries.length === 1) {
    updated = updated.replace(/<EntryPoints>\s*<\/EntryPoints>/, '<EntryPoints></EntryPoints>');
  }

  return {
    kind: 'removed',
    xml: updated,
    removed: { name: hit.name, objectName: hit.objectName, objectType: hit.objectType },
  };
}

export type AddDataEntityPermissionResult =
  | { kind: 'added'; xml: string; added: { entityName: string; methods: string[] } }
  /**
   * The entity was already granted: the methods it did not list yet were added to it, and its
   * grant was changed too when accessLevel was given and differs (`grant`).
   */
  | { kind: 'methods-added'; xml: string; added: { entityName: string; methods: string[]; skipped: string[] }; grant?: { from: string; to: string } }
  /** A method name that is not an X++ identifier — refused, nothing written. */
  | { kind: 'bad-method-name'; given: string }
  /** An AxSecurityDataEntityPermission for that entity name is already there, with this grant and every method asked — idempotent no-op. */
  | { kind: 'already-present'; existing: { entityName: string; methods: string[] } }
  /** It was there with a different grant, and accessLevel was given: the grant is replaced (no method was added). */
  | { kind: 'grant-updated'; xml: string; existing: { entityName: string }; from: string; to: string }
  /** No <DataEntityPermissions> collection to insert into. */
  | { kind: 'no-collection' }
  /** accessLevel is outside view | read | maintain — refused, never degraded to Read. */
  | { kind: 'bad-access-level'; given: string }
  /** Not an AxSecurityPrivilege; the caller declines. */
  | { kind: 'unsupported' };

/**
 * Every <AxSecurityDataEntityPermission> in the privilege, with its byte range.
 *
 * <Name> here is the entity name, not the privilege name or an entry-point name.
 * The match is non-greedy on the element to avoid merging two permissions into one.
 */
function scanDataEntityPermissions(xml: string): Array<{ entityName: string; from: number; to: number }> {
  const found: Array<{ entityName: string; from: number; to: number }> = [];
  const re = /[\t ]*<AxSecurityDataEntityPermission>[\s\S]*?<\/AxSecurityDataEntityPermission>\n?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const block = m[0];
    found.push({
      entityName: childText(block, 'Name'),
      from: m.index,
      to: m.index + block.length,
    });
  }
  return found;
}

/** The entities a privilege grants, with the rights whose value is Allow. */
export function listDataEntityPermissions(xml: string): Array<{ name: string; allowed: string[] }> {
  return scanDataEntityPermissions(xml).map(({ entityName, from, to }) => {
    const grant = /<Grant>([\s\S]*?)<\/Grant>/.exec(xml.slice(from, to))?.[1] ?? '';
    return { name: entityName, allowed: [...grant.matchAll(/<(\w+)>\s*Allow\s*<\/\1>/g)].map(m => m[1]) };
  });
}

/**
 * The <Grant> of an <AxSecurityDataEntityMethodPermission>. Of the 562 method permissions
 * shipped in PackagesLocalDirectory, 529 carry this full block and 33 Invoke alone, on View
 * privileges as much as on Maintain ones: what the platform checks for a method call is
 * Invoke, and the AOT designer writes the rest with it. So the privilege's accessLevel
 * does not narrow it.
 */
const ENTITY_METHOD_GRANT = ['Correct', 'Create', 'Delete', 'Invoke', 'Read', 'Update'] as const;

const XPP_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The method list of add-data-entity-permission / create's entityMethods: names, trimmed, deduplicated. */
export function normalizeEntityMethods(raw: unknown): { methods: string[] } | { bad: string } {
  if (raw === undefined || raw === null || raw === '') return { methods: [] };
  const list = Array.isArray(raw) ? raw : String(raw).split(',');
  const methods: string[] = [];
  for (const entry of list) {
    const name = String(entry ?? '').trim();
    if (!XPP_IDENTIFIER.test(name)) return { bad: String(entry) };
    if (!methods.some(m => m.toLowerCase() === name.toLowerCase())) methods.push(name);
  }
  return { methods };
}

/** One <AxSecurityDataEntityMethodPermission>, indented for its place inside <Methods>. */
function entityMethodPermissionXml(method: string): string {
  const grant = ENTITY_METHOD_GRANT.map(op => `\t\t\t\t\t\t<${op}>Allow</${op}>\n`).join('');
  return (
    `\t\t\t\t<AxSecurityDataEntityMethodPermission>\n` +
    `\t\t\t\t\t<Grant>\n${grant}\t\t\t\t\t</Grant>\n` +
    `\t\t\t\t\t<Name>${escapeXml(method)}</Name>\n` +
    `\t\t\t\t</AxSecurityDataEntityMethodPermission>\n`
  );
}

/** The <Methods> element of a data entity permission: self-closing when there are none. */
export function entityMethodsXml(methods: readonly string[]): string {
  return methods.length
    ? `\t\t\t<Methods>\n${methods.map(entityMethodPermissionXml).join('')}\t\t\t</Methods>\n`
    : `\t\t\t<Methods />\n`;
}

/** The method names an <AxSecurityDataEntityPermission> block already grants. */
function grantedEntityMethods(block: string): string[] {
  return [...block.matchAll(/<AxSecurityDataEntityMethodPermission>[\s\S]*?<Name>([^<]*)<\/Name>/g)].map(m => m[1].trim());
}

/**
 * Add one <AxSecurityDataEntityPermission> to an AxSecurityPrivilege.
 *
 * The `create` path takes only ONE data entity (the scalar `properties.dataEntity`),
 * so a privilege granting two entities required `create(overwrite=true, xmlContent=…)` —
 * hand-authored XML. This is the first-class operation that removes that gap.
 *
 * Shape measured against ApplicationCommon's shipped AgentFeedEntityMaintain.xml and
 * AgentFeedEntityView.xml:
 *   - element order inside the permission: Grant, Name, Fields, Methods
 *     (Grant FIRST — unlike AxSecurityEntryPointReference, which is Name-first)
 *   - <Grant> CRUD elements are alphabetical: Correct, Create, Delete, Read, Update
 *   - <Fields /> and <Methods /> always present (self-closing)
 *
 * accessLevel maps to the same grant shape `buildGrantXml` already emits for the
 * create path, so the two cannot drift.
 *
 * Idempotent on the entity name (case-insensitive).
 */
export function addDataEntityPermission(
  xml: string,
  spec: { entityName: string; accessLevel?: string; methods?: unknown },
): AddDataEntityPermissionResult {
  if (!/<AxSecurityPrivilege\b/.test(xml)) return { kind: 'unsupported' };

  const entityName = String(spec.entityName).trim();
  const normalized = normalizeEntityMethods(spec.methods);
  if ('bad' in normalized) return { kind: 'bad-method-name', given: normalized.bad };
  const { methods } = normalized;

  // Closed enum, like create's accessLevel: 'full'/'edit' must not degrade silently to Read.
  const rawAccess = String(spec.accessLevel ?? 'view').trim().toLowerCase();
  if (!(ACCESS_LEVELS as readonly string[]).includes(rawAccess)) {
    return { kind: 'bad-access-level', given: String(spec.accessLevel) };
  }
  const al = rawAccess as AccessLevel;
  const grantXml = buildGrantXml(al);

  const existing = scanDataEntityPermissions(xml).find(
    p => p.entityName.toLowerCase() === entityName.toLowerCase(),
  );
  if (existing) {
    // A different accessLevel on an entity that is already granted was answered
    // "already present" and left the old grant: asking for maintain on a Read
    // permission reported success and changed nothing. Without accessLevel the
    // call names no grant, so the entry stays as it is.
    // entityMethods are added to the entry as well; the two are independent.
    const block = xml.slice(existing.from, existing.to);
    const had = grantOf(block);
    const wanted = grantOf(`<Grant>${grantXml}</Grant>`);
    const regrant = spec.accessLevel !== undefined && !sameGrant(had, wanted);
    const m = addMethodsToPermission(regrant ? replaceGrant(block, grantXml, 'open') : block, methods);
    if (!regrant && !m.added.length) {
      return { kind: 'already-present', existing: { entityName: existing.entityName, methods: m.granted } };
    }
    const updated = xml.slice(0, existing.from) + m.block + xml.slice(existing.to);
    const grant = { from: describeGrant(had), to: describeGrant(wanted) };
    if (!m.added.length) return { kind: 'grant-updated', xml: updated, existing: { entityName: existing.entityName }, ...grant };
    return {
      kind: 'methods-added',
      xml: updated,
      added: { entityName: existing.entityName, methods: m.added, skipped: m.skipped },
      ...(regrant ? { grant } : {}),
    };
  }

  // Grant BEFORE Name — the data-entity permission shape, opposite of entry-point.
  const block =
    `\t\t<AxSecurityDataEntityPermission>\n` +
    `\t\t\t<Grant>\n${grantXml}\n\t\t\t</Grant>\n` +
    `\t\t\t<Name>${escapeXml(entityName)}</Name>\n` +
    `\t\t\t<Fields />\n` +
    entityMethodsXml(methods) +
    `\t\t</AxSecurityDataEntityPermission>\n`;

  // Handle both empty spellings: the builder emits the paired form for a privilege
  // created without dataEntity; hand-written and Microsoft files may use self-closing.
  const empty = /<DataEntityPermissions>\s*<\/DataEntityPermissions>|<DataEntityPermissions\s*\/>/;
  if (empty.test(xml)) {
    return {
      kind: 'added',
      xml: xml.replace(empty, `<DataEntityPermissions>\n${block}\t</DataEntityPermissions>`),
      added: { entityName, methods },
    };
  }

  const close = xml.indexOf('</DataEntityPermissions>');
  if (close < 0) return { kind: 'no-collection' };

  // Insert before the closing tag, consuming the whitespace run that is that
  // tag's own indent so the appended block is not indented on top of it.
  let from = close;
  while (from > 0 && /\s/.test(xml[from - 1])) from--;
  return {
    kind: 'added',
    xml: `${xml.slice(0, from)}\n${block}\t${xml.slice(close)}`,
    added: { entityName, methods },
  };
}

/**
 * The entity is already on the privilege: grant the asked methods that it does not
 * list yet, inside its existing <Methods>. Its own <Grant> is not touched here (only
 * an accessLevel that differs changes it, see addDataEntityPermission).
 */
function addMethodsToPermission(
  block: string,
  methods: string[],
): { block: string; added: string[]; skipped: string[]; granted: string[] } {
  const granted = grantedEntityMethods(block);
  const has = (m: string) => granted.some(g => g.toLowerCase() === m.toLowerCase());
  const toAdd = methods.filter(m => !has(m));
  if (!toAdd.length) return { block, added: [], skipped: methods, granted };

  const added = toAdd.map(entityMethodPermissionXml).join('');
  let updated: string;
  if (/<Methods\s*\/>/.test(block)) {
    updated = block.replace(/[\t ]*<Methods\s*\/>\n?/, entityMethodsXml(toAdd));
  } else if (/<Methods>\s*<\/Methods>/.test(block)) {
    updated = block.replace(/[\t ]*<Methods>\s*<\/Methods>\n?/, entityMethodsXml(toAdd));
  } else if (block.includes('</Methods>')) {
    updated = block.replace(/[\t ]*<\/Methods>/, m => `${added}${m}`);
  } else {
    // A hand-written permission without <Methods>: it goes after <Fields>, or last.
    updated = /<Fields\s*\/>\n?|<\/Fields>\n?/.test(block)
      ? block.replace(/(<Fields\s*\/>|<\/Fields>)\n?/, m => `${m.endsWith('\n') ? m : `${m}\n`}${entityMethodsXml(toAdd)}`)
      : block.replace(/[\t ]*<\/AxSecurityDataEntityPermission>/, m => `${entityMethodsXml(toAdd)}${m}`);
  }
  return { block: updated, added: toAdd, skipped: methods.filter(has), granted };
}

export type AddEntryPointResult =
  | { kind: 'added'; xml: string; added: SecurityEntryPointRef }
  /** An entry point with that <Name> is already there, for this object and with this grant — idempotent no-op. */
  | { kind: 'already-present'; existing: SecurityEntryPointRef }
  /** It was there for this object with a different grant, and accessLevel was given: the grant is replaced. */
  | { kind: 'grant-updated'; xml: string; existing: SecurityEntryPointRef; from: string; to: string }
  /** An entry point with that <Name> points at another object or type — refused, nothing written. */
  | { kind: 'different-target'; existing: SecurityEntryPointRef; given: { objectName: string; objectType: string } }
  /** objectType outside the closed EntryPointType enum. */
  | { kind: 'bad-object-type'; given: string }
  /** accessLevel outside view | read | maintain — refused, never degraded to Read. */
  | { kind: 'bad-access-level'; given: string }
  /** No <EntryPoints> collection to insert into. */
  | { kind: 'no-collection' }
  /** Not an AxSecurityPrivilege; the caller declines. */
  | { kind: 'unsupported' };

/**
 * Add one <AxSecurityEntryPointReference> to an AxSecurityPrivilege.
 *
 * The missing half of the pair. `remove-entry-point` shipped without it, so a
 * privilege could only ever be given the ONE entry point `create` takes as the
 * scalar `properties.targetObject` — a second one required
 * `create(overwrite=true, xmlContent=…)`, i.e. hand-authored XML on the
 * grounded path. That also left remove-entry-point's ambiguity refusal
 * unreachable through supported parameters, and therefore untested against a
 * real privilege (eval case L2-object-delete-and-entry-point-cleanup, 2026-08-23).
 *
 * Shape measured against the shipped AOT (ApplicationSuite +
 * ApplicationFoundation: 370 privileges, 1036 entry points):
 *   - element order Name, Grant, ObjectName, ObjectType, Forms — 915 of 1036,
 *     the remainder differing only by optional elements this does not write;
 *   - <Forms /> present in 1035 of 1036;
 *   - <Name> equals <ObjectName> in 910 of 1036, so it defaults to it and stays
 *     overridable.
 *
 * objectType is a CLOSED enum for the same reason accessLevel is: a value
 * outside EntryPointType deserializes to nothing, so the privilege builds clean,
 * passes xppbp and grants access to no object at all.
 */
export function addSecurityEntryPoint(
  xml: string,
  spec: { objectName: string; objectType: string; name?: string; accessLevel?: string },
): AddEntryPointResult {
  if (!/<AxSecurityPrivilege\b/.test(xml)) return { kind: 'unsupported' };

  const objectType = String(spec.objectType ?? '').trim();
  const matchedType = SECURITY_ENTRY_POINT_TYPES.find(
    t => t.toLowerCase() === objectType.toLowerCase(),
  );
  if (!matchedType) return { kind: 'bad-object-type', given: spec.objectType };

  // Closed enum, like create's accessLevel: 'full'/'edit' must not degrade silently to Read-only.
  const rawAccess = String(spec.accessLevel ?? 'view').trim().toLowerCase();
  if (!(ACCESS_LEVELS as readonly string[]).includes(rawAccess)) {
    return { kind: 'bad-access-level', given: String(spec.accessLevel) };
  }
  const al = rawAccess as AccessLevel;

  const objectName = String(spec.objectName).trim();
  const name = (spec.name ?? objectName).trim();

  const existing = scanEntryPoints(xml).find(e => e.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    const ref = { name: existing.name, objectName: existing.objectName, objectType: existing.objectType };
    // The name was the whole test, so an entry point for another object, or one with
    // another grant, was answered "already present" and the call changed nothing.
    if (existing.objectName.toLowerCase() !== objectName.toLowerCase()
      || existing.objectType.toLowerCase() !== matchedType.toLowerCase()) {
      return { kind: 'different-target', existing: ref, given: { objectName, objectType: matchedType } };
    }
    const block = xml.slice(existing.from, existing.to);
    const grantXml = buildGrantXml(al, matchedType);
    const had = grantOf(block);
    const wanted = grantOf(`<Grant>${grantXml}</Grant>`);
    if (spec.accessLevel === undefined || sameGrant(had, wanted)) return { kind: 'already-present', existing: ref };
    return {
      kind: 'grant-updated',
      xml: xml.slice(0, existing.from) + replaceGrant(block, grantXml, 'name') + xml.slice(existing.to),
      existing: ref,
      from: describeGrant(had),
      to: describeGrant(wanted),
    };
  }

  const block =
    `\t\t<AxSecurityEntryPointReference>\n` +
    `\t\t\t<Name>${name}</Name>\n` +
    `\t\t\t<Grant>\n${buildGrantXml(al, matchedType)}\n\t\t\t</Grant>\n` +
    `\t\t\t<ObjectName>${objectName}</ObjectName>\n` +
    `\t\t\t<ObjectType>${matchedType}</ObjectType>\n` +
    `\t\t\t<Forms />\n` +
    `\t\t</AxSecurityEntryPointReference>\n`;

  // Both empty spellings, because both occur: buildAxSecurityPrivilegeXml writes
  // the paired form for a privilege created without a targetObject, and
  // removeSecurityEntryPoint collapses back to it, while hand-written and
  // Microsoft files use the self-closing one.
  const empty = /<EntryPoints>\s*<\/EntryPoints>|<EntryPoints\s*\/>/;
  if (empty.test(xml)) {
    return {
      kind: 'added',
      xml: xml.replace(empty, `<EntryPoints>\n${block}\t</EntryPoints>`),
      added: { name, objectName, objectType: matchedType },
    };
  }

  const close = xml.indexOf('</EntryPoints>');
  if (close < 0) return { kind: 'no-collection' };

  // Insert before the closing tag, consuming the whitespace run that is that
  // tag's own indent so the appended block is not indented on top of it.
  let from = close;
  while (from > 0 && /\s/.test(xml[from - 1])) from--;
  return {
    kind: 'added',
    xml: `${xml.slice(0, from)}\n${block}\t${xml.slice(close)}`,
    added: { name, objectName, objectType: matchedType },
  };
}
