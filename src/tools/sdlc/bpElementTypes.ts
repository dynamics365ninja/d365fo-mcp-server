/**
 * What xppbp can check, per AOT folder: the one table behind objectType translation, the
 * index lookup, `git:<ref>` and the coverage of a whole-model run.
 *
 * Read off the tool itself (xppbp 7.0.7996.33), which answers an unknown type with the list
 * it supports: "Class, Table, Form, View, Enum, ExtendedDataType, Menu, ConfigurationKey, …,
 * TableExtension, FormExtension, MenuExtension". Its -help names `edt` too, and is wrong:
 * `edt:*` is refused, `ExtendedDataType:*` checks every EDT of the model.
 */

interface BpKind {
  /** AOT folder, spelled as on disk. */
  folder: string;
  /** xppbp's element type, lower case (it matches in any case). */
  token: string;
  /** Types the symbol index stores for this kind. */
  index: string[];
  /**
   * Looked up only when no other kind has the name: a menu item, privilege or duty is
   * routinely named like its form or class (and a menu now and then), and that must not
   * make the form ambiguous.
   */
  secondary?: true;
}

const BP_KINDS: BpKind[] = [
  // A class extension is an AxClass file carrying [ExtensionOf].
  { folder: 'AxClass', token: 'class', index: ['class', 'class-extension'] },
  { folder: 'AxTable', token: 'table', index: ['table'] },
  { folder: 'AxTableExtension', token: 'tableextension', index: ['table-extension'] },
  { folder: 'AxForm', token: 'form', index: ['form'] },
  { folder: 'AxFormExtension', token: 'formextension', index: ['form-extension'] },
  { folder: 'AxEnum', token: 'enum', index: ['enum'] },
  { folder: 'AxEdt', token: 'extendeddatatype', index: ['edt'] },
  { folder: 'AxView', token: 'view', index: ['view'] },
  // xppbp calls a data entity by its AOT element name; `dataentity` is refused.
  { folder: 'AxDataEntityView', token: 'dataentityview', index: ['data-entity'] },
  { folder: 'AxQuery', token: 'query', index: ['query'] },
  { folder: 'AxMap', token: 'map', index: ['map'] },
  { folder: 'AxReport', token: 'report', index: ['report'] },
  // Secondary: a few shipped menus are named like a class (Tax, RetailSMB).
  { folder: 'AxMenu', token: 'menu', index: ['menu'], secondary: true },
  { folder: 'AxService', token: 'service', index: ['service'] },
  { folder: 'AxMacroDictionary', token: 'macro', index: ['macro'] },
  { folder: 'AxMenuExtension', token: 'menuextension', index: ['menu-extension'], secondary: true },
  { folder: 'AxMenuItemDisplay', token: 'menuitemdisplay', index: ['menu-item-display'], secondary: true },
  { folder: 'AxMenuItemAction', token: 'menuitemaction', index: ['menu-item-action'], secondary: true },
  { folder: 'AxMenuItemOutput', token: 'menuitemoutput', index: ['menu-item-output'], secondary: true },
  { folder: 'AxSecurityPrivilege', token: 'securityprivilege', index: ['security-privilege'], secondary: true },
  { folder: 'AxSecurityDuty', token: 'securityduty', index: ['security-duty'], secondary: true },
  { folder: 'AxSecurityRole', token: 'securityrole', index: ['security-role'], secondary: true },
  { folder: 'AxServiceGroup', token: 'servicegroup', index: ['service-group'], secondary: true },
  { folder: 'AxConfigurationKey', token: 'configurationkey', index: ['configuration-key'], secondary: true },
  { folder: 'AxLicenseCode', token: 'licensecode', index: ['license-code'], secondary: true },
  { folder: 'AxCompositeDataEntityView', token: 'compositedataentityview', index: [], secondary: true },
  { folder: 'AxAggregateDataEntity', token: 'aggregatedataentity', index: [], secondary: true },
  { folder: 'AxInfoPart', token: 'infopart', index: [], secondary: true },
  // Few rule lists have a rule for these two; without one xppbp processes none (bpCoverage.ts).
  { folder: 'AxAggregateDimension', token: 'aggregatedimension', index: [], secondary: true },
  { folder: 'AxAggregateMeasurement', token: 'aggregatemeasurement', index: [], secondary: true },
  // Left out on purpose: IgnoreList is accepted, but it is a setting, not an object.
];

/** Content and settings, not objects anyone expects a best-practice verdict on. */
const NO_OBJECT_FOLDERS = new Set([
  'axlabelfile', 'axresource', 'axreference', 'axruleset', 'axignorediagnosticlist', 'axtypeforwarderlist', 'axupdate',
]);

export function holdsObjects(folder: string): boolean {
  return /^Ax/i.test(folder) && !NO_OBJECT_FOLDERS.has(folder.toLowerCase());
}

const typesWhere = (secondary: boolean) =>
  BP_KINDS.filter(k => !!k.secondary === secondary).flatMap(k => k.index);

/** Index types looked up first for a name without a type. */
export const PRIMARY_INDEX_TYPES = typesWhere(false);
/** Index types looked up when the first set has no such name. */
export const SECONDARY_INDEX_TYPES = typesWhere(true);
/** Every objectType that is translated for xppbp. */
export const CHECKABLE_INDEX_TYPES = [...PRIMARY_INDEX_TYPES, ...SECONDARY_INDEX_TYPES];

const TOKEN_BY_INDEX_TYPE = new Map(BP_KINDS.flatMap(k => k.index.map(t => [t, k.token] as const)));
const KIND_BY_FOLDER = new Map(BP_KINDS.map(k => [k.folder.toLowerCase(), k] as const));

/** A type name without case and separators: "Table-Extension" and "tableExtension" are one. */
export function squashTypeName(type: string): string {
  return type.toLowerCase().replace(/[-_\s]/g, '');
}

const INDEX_TYPE_BY_SPELLING = new Map(BP_KINDS.filter(k => k.index.length > 0)
  .flatMap(k => [k.folder, k.token, ...k.index].map(s => [squashTypeName(s), k.index[0]] as const)));

/** The index type a caller means by "table", "AxTable", "MenuItemDisplay" or xppbp's own token. */
export function indexTypeForSpelling(type: string): string | undefined {
  return INDEX_TYPE_BY_SPELLING.get(squashTypeName(type));
}

/** xppbp's element type for an index type, or undefined when it has none. */
export function elementTypeForIndexType(type: string): string | undefined {
  return TOKEN_BY_INDEX_TYPE.get(type.toLowerCase());
}

/**
 * xppbp's element type for an index row. The file's folder decides when there is one: the
 * index stores a data entity as `view`, and xppbp has no view of that name.
 */
export function elementTypeForHit(hit: { type: string; file_path?: string | null }): string | undefined {
  const folder = /[\\/](Ax[A-Za-z]+)[\\/][^\\/]+$/.exec(hit.file_path ?? '')?.[1];
  return (folder && elementTypeForFolder(folder)) || elementTypeForIndexType(hit.type);
}

/** xppbp's element type for the objects of an AOT folder, or undefined when it has none. */
export function elementTypeForFolder(folder: string): string | undefined {
  return KIND_BY_FOLDER.get(folder.toLowerCase())?.token;
}
