/**
 * X++ Metadata XML Parser
 * Parses D365 F&O AOT XML files (AxClass, AxTable, etc.)
 */

import * as fs from 'fs/promises';
import { Parser } from '../utils/xml.js';
import type {
  XppParseResult,
  XppClassInfo,
  XppTableInfo,
  XppViewInfo,
  XppMethodInfo,
  XppParameterInfo,
  XppFieldInfo,
  XppIndexInfo,
  XppRelationInfo,
  XppViewFieldInfo,
  XppViewDataSourceInfo,
  XppViewRelationFieldInfo,
  XppViewRelationInfo,
} from './types.js';
import { EnhancedXppParser } from './enhancedParser.js';
import { parseEventHandlerAttributes } from './eventHandlerAttributes.js';
import { walkFormDesign, collectPatternNodes } from './formPatternMiner.js';
import {
  parseXppDeclaration,
  parseXppClassHeader,
  parseExtensionOfAttribute,
  callsNext,
  visibilityFromModifiers,
  type XppDeclaration,
  type XppClassHeader,
  type XppVisibility,
} from './xppDeclaration.js';

export interface XppExtensionMembers {
  /** Every method the extension defines. */
  addedMethods: string[];
  /** Subset of addedMethods that wrap a base method via `next` — the CoC hooks. */
  cocMethods: string[];
  /** Raw event handler attribute text (`[SubscribesTo(...)`, `[DataEventHandler(...)`, ...), one per attribute. */
  eventSubscriptions: string[];
}

/** The names in a list of references; xml2js gives a single one without the array. */
const referencedNames = (references: any): string[] =>
  (Array.isArray(references) ? references : references ? [references] : [])
    .map((r: any) => (typeof r === 'string' ? r : r.Name || ''))
    .filter(Boolean);

/**
 * The names a duty or role, or an extension of one, lists. A standard file has the
 * *Reference elements (#34); the others are read for files written with the wrong ones.
 */
const securityLists = (root: any) => ({
  duties: referencedNames(
    root.Duties?.AxSecurityDutyReference ??
      root.Duties?.AxSecurityRoleDutyPermission ??
      root.Duties?.AxSecurityDutyPermission,
  ),
  privileges: referencedNames(
    root.Privileges?.AxSecurityPrivilegeReference ??
      root.Privileges?.AxSecurityRolePermissionSet ??
      root.Privileges?.AxSecurityPrivilegePermissionSet,
  ),
  subRoles: referencedNames(root.SubRoles?.AxSecurityRoleReference),
});

/**
 * Classify the methods of an extension into added / CoC-wrapping / event-
 * subscribing. Shared by parseExtensionFile (Ax*Extension XML) and the class
 * extension path in extract-metadata, which reach the same X++ from different
 * XML shapes and must classify it identically.
 */
export function extensionMembersFrom(
  methods: Array<{ name: string; source: string }>,
): XppExtensionMembers {
  const addedMethods: string[] = [];
  const cocMethods: string[] = [];
  const eventSubscriptions: string[] = [];

  for (const { name, source } of methods) {
    if (!name) continue;
    addedMethods.push(name);

    if (callsNext(source || '')) cocMethods.push(name);

    // Every event handler attribute kind, not just SubscribesTo (see eventHandlerAttributes.ts).
    for (const attr of parseEventHandlerAttributes(source)) eventSubscriptions.push(`[${attr.raw}`);
  }

  return { addedMethods, cocMethods, eventSubscriptions };
}

export interface XppClassExtensionRecord extends XppExtensionMembers {
  name: string;
  baseObjectName: string;
  /** Intrinsic kind from [ExtensionOf] — the base is not always a class. */
  baseKind: string;
  /** Data source / control name for the two-argument intrinsics. */
  baseMemberName?: string;
  sourcePath: string;
  /** Always empty — a class extension adds neither; kept so the record shape
   *  stays uniform with the Ax*Extension kinds that do. */
  addedFields: string[];
  addedIndexes: string[];
  model: string;
  type: 'class-extension';
}

/**
 * Build the class-extension record for an AxClass carrying [ExtensionOf(...)],
 * or null when the class is not an extension.
 *
 * The AOT has no AxClassExtension artifact — class extensions are ordinary
 * AxClass files — so these records are the only source of class-extension rows
 * in symbols/extension_metadata. Extraction writes them into the
 * `class-extensions/` folder the index build already reads, in the
 * shape parseExtensionFile emits for the other extension kinds (#693).
 */
export function buildClassExtensionRecord(
  classInfo: XppClassInfo,
  model: string,
): XppClassExtensionRecord | null {
  if (!classInfo.extensionOf) return null;
  const { baseObjectName, baseKind, memberName } = classInfo.extensionOf;

  return {
    name: classInfo.name,
    baseObjectName,
    baseKind,
    ...(memberName ? { baseMemberName: memberName } : {}),
    sourcePath: classInfo.sourcePath,
    addedFields: [],
    addedIndexes: [],
    ...extensionMembersFrom(classInfo.methods),
    model,
    type: 'class-extension',
  };
}

/**
 * A property that a file states twice comes as a list, which the index cannot store. Microsoft's
 * metadata API returns the first value.
 */
const firstValue = (value: any): string | undefined => (Array.isArray(value) ? value[0] : value) || undefined;

export class XppMetadataParser {
  private enhancedParser: EnhancedXppParser;

  private get parser(): Parser {
    return new Parser({
      explicitArray: false,
      mergeAttrs: true,
      trim: true,
    });
  }

  constructor() {
    this.enhancedParser = new EnhancedXppParser();
  }

  /**
   * Parse an X++ class file (AxClass XML)
   */
  async parseClassFile(filePath: string, model?: string): Promise<XppParseResult<XppClassInfo>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);

      if (!parsed.AxClass) {
        return { success: false, error: 'Not a valid AxClass file' };
      }

      const axClass = parsed.AxClass;
      const className = axClass.Name || 'UnknownClass';

      // Methods are nested in SourceCode.Methods.Method
      const methodsData = axClass.SourceCode?.Methods?.Method || axClass.Methods?.Method;

      const parsedMethods = this.parseMethods(methodsData, className);

      // Inheritance lives in the Declaration CDATA as X++ text, not in XML
      // elements — see parseXppClassHeader. The element reads are kept only as
      // a fallback for hand-written/synthetic AxClass XML in tests and tools.
      const declarationCdata = this.cdataText(axClass.SourceCode?.Declaration);
      const header = parseXppClassHeader(declarationCdata);

      // [ExtensionOf(...)] marks this AxClass as a class extension. Extraction
      // reads it to emit an extension record; without it class extensions index
      // as plain classes and every class-extension lookup misses them (#693).
      const extensionOf = parseExtensionOfAttribute(declarationCdata) ?? undefined;

      const parsedImplements = header?.implements.length
        ? header.implements
        : this.parseImplements(axClass.Implements);
      const parsedDeclaration = this.extractClassDeclaration(axClass, header);
      const isAbstract = header?.isAbstract
        ?? (axClass.IsAbstract === 'Yes' || axClass.IsAbstract === 'true');
      const isFinal = header?.isFinal
        ?? (axClass.IsFinal === 'Yes' || axClass.IsFinal === 'true');
      const extendsClass = header?.extends || axClass.Extends || undefined;

      const classInfoBase = {
        name: className,
        model: model || 'Unknown',
        sourcePath: filePath,
        extends: extendsClass,
        implements: parsedImplements,
        isAbstract,
        isFinal,
        visibility: header?.visibility,
        declaration: parsedDeclaration,
        extensionOf,
        methods: parsedMethods,
        documentation: axClass.DeveloperDocumentation || undefined,
      };

      const classInfo: XppClassInfo = {
        ...classInfoBase,
        tags: this.enhancedParser.generateClassTags({ ...classInfoBase, methods: [] }),
        usedTypes: this.enhancedParser.extractClassDependencies(classInfoBase),
        description: axClass.DeveloperDocumentation || `${className} class${extendsClass ? ` extending ${extendsClass}` : ''}`,
      };

      return { success: true, data: classInfo };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Parse an X++ table file (AxTable XML)
   */
  async parseTableFile(filePath: string, model?: string): Promise<XppParseResult<XppTableInfo>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);

      if (!parsed.AxTable) {
        return { success: false, error: 'Not a valid AxTable file' };
      }

      const axTable = parsed.AxTable;
      const tableName = axTable.Name || 'UnknownTable';

      const tableInfo: XppTableInfo = {
        name: tableName,
        model: model || 'Unknown',
        sourcePath: filePath,
        label: axTable.Label || tableName,
        tableGroup: axTable.TableGroup || 'Miscellaneous', // what the platform takes a missing one for
        tableGroupStated: !!axTable.TableGroup,
        primaryIndex: axTable.PrimaryIndex || undefined,
        clusteredIndex: axTable.ClusteredIndex || undefined,
        fields: this.parseFields(axTable.Fields?.AxTableField),
        indexes: this.parseIndexes(axTable.Indexes?.AxTableIndex),
        relations: this.parseRelations(axTable.Relations?.AxTableRelation),
        methods: this.parseMethods(axTable.SourceCode?.Methods?.Method, tableName),
        // Table→map bindings this table declares in its own <Mappings>. A map can
        // declare bindings too — see parseMapFile for that side.
        mapMappings: this.parseTableMapMappings(axTable.Mappings),
      };

      return { success: true, data: tableInfo };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Parse an X++ view/data entity file (AxView or AxDataEntityView XML)
   */
  async parseViewFile(filePath: string, model?: string): Promise<XppParseResult<XppViewInfo>> {
    try {
      return await this.parseViewXml(await fs.readFile(filePath, 'utf-8'), filePath, model);
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /** parseViewFile on XML already in hand (e.g. the copy stored in the index). */
  async parseViewXml(content: string, filePath: string, model?: string): Promise<XppParseResult<XppViewInfo>> {
    try {
      const parsed = await this.parser.parseStringPromise(content);

      const axView = parsed.AxDataEntityView || parsed.AxView;
      if (!axView) {
        return { success: false, error: 'Not a valid AxView/AxDataEntityView file' };
      }

      const isDataEntity = !!parsed.AxDataEntityView;
      const viewName = axView.Name || 'UnknownView';

      const viewInfo: XppViewInfo = {
        name: viewName,
        model: model || 'Unknown',
        sourcePath: filePath,
        type: isDataEntity ? 'data-entity' : 'view',
        label: axView.Label || undefined,
        isPublic: axView.IsPublic === 'Yes' || axView.IsPublic === 'true',
        isReadOnly: axView.IsReadOnly === 'Yes' || axView.IsReadOnly === 'true',
        primaryKey: axView.PrimaryKey || undefined,
        primaryKeyFields: this.parseViewPrimaryKeyFields(axView.Keys, axView.PrimaryKey),
        fields: this.parseViewFields(axView.Fields),
        relations: this.parseViewRelations(axView.Relations),
        methods: this.parseMethods(axView.SourceCode?.Methods?.Method, viewName),
        dataSources: this.parseViewDataSources(axView.ViewMetadata?.DataSources),
      };
      if (isDataEntity) {
        viewInfo.publicEntityName = axView.PublicEntityName || undefined;
        viewInfo.publicCollectionName = axView.PublicCollectionName || undefined;
        viewInfo.dataManagementEnabled = axView.DataManagementEnabled === 'Yes';
        viewInfo.entityCategory = axView.EntityCategory || undefined;
      }

      return { success: true, data: viewInfo };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Text of a CDATA-bearing element. xml2js hands back a plain string, unless
   * the element carries an attribute (mergeAttrs) — then the text sits under
   * `_` and the raw value is an object.
   */
  private cdataText(node: unknown): string {
    if (typeof node === 'string') return node;
    const text = (node as { _?: unknown } | null | undefined)?._;
    return typeof text === 'string' ? text : '';
  }

  private parseImplements(implementsStr?: string | any): string[] {
    if (!implementsStr) return [];
    if (typeof implementsStr !== 'string') return [];
    return implementsStr.split(',').map(i => i.trim()).filter(Boolean);
  }

  /**
   * The class's declaration line. Rebuilt from the parsed Declaration CDATA so
   * it reflects what the source actually says; falls back to synthesising one
   * from XML elements when there is no declaration to read.
   */
  private extractClassDeclaration(axClass: any, header?: XppClassHeader | null): string {
    const modifiers: string[] = [];
    if (header) {
      // The access modifier leads, as it does in the source: `internal final
      // class Foo`. Rebuilding from isAbstract/isFinal alone did not merely omit
      // it — under a heading that reads `## Declaration` it printed `final class
      // Foo` for a source line saying `internal final class Foo`, with nothing to
      // tell the reader the block was a reconstruction (#902). Absent from the
      // source means absent here: no synthesised `public`.
      if (header.visibility) modifiers.push(header.visibility);
      if (header.isAbstract) modifiers.push('abstract');
      if (header.isFinal) modifiers.push('final');
      let decl = modifiers.length > 0 ? `${modifiers.join(' ')} ` : '';
      decl += `${header.kind} ${header.name}`;
      if (header.extends) decl += ` extends ${header.extends}`;
      if (header.implements.length) decl += ` implements ${header.implements.join(', ')}`;
      return decl;
    }

    if (axClass.IsAbstract === 'Yes' || axClass.IsAbstract === 'true') modifiers.push('abstract');
    if (axClass.IsFinal === 'Yes' || axClass.IsFinal === 'true') modifiers.push('final');

    let decl = modifiers.length > 0 ? `${modifiers.join(' ')} ` : '';
    decl += `class ${axClass.Name}`;
    if (axClass.Extends) decl += ` extends ${axClass.Extends}`;
    if (axClass.Implements) decl += ` implements ${axClass.Implements}`;

    return decl;
  }

  private parseMethods(methodsData: any, parentClass: string = 'Unknown'): XppMethodInfo[] {
    if (!methodsData) return [];

    const methods = Array.isArray(methodsData) ? methodsData : [methodsData];
    return methods.map(method => {
      const source = method.Source || '';
      const methodName = method.Name || 'unknown';
      const decl = parseXppDeclaration(source, methodName);

      const baseMethod: XppMethodInfo = {
        name: methodName,
        visibility: this.parseVisibility(decl?.modifiers, method.Visibility),
        returnType: decl?.returnType || method.ReturnType || 'void',
        parameters: this.toParameterInfo(decl),
        parametersUnknown: decl === null,
        isStatic: decl?.modifiers.includes('static') ?? false,
        source: source,
        documentation: method.DeveloperDocumentation || undefined,
      };

      return this.enhancedParser.parseMethodEnhanced(baseMethod, parentClass);
    });
  }

  /**
   * The method's access modifier, read from the declaration that was just parsed.
   *
   * It used to be read from a `<Method><Visibility>` element, which real AxClass
   * XML does not have — so every method in the AOT fell through to 'public',
   * including the protected ones, and `get_object_info` printed
   * `- **Visibility:** public` under each of them (#902). The modifiers were in
   * hand two lines above the call all along.
   *
   * The element is still honoured as a fallback for hand-written/synthetic XML
   * and for a declaration too malformed to parse; only then does the X++ default
   * of public apply.
   */
  private parseVisibility(modifiers?: string[], vis?: string): XppVisibility {
    const declared = modifiers ? visibilityFromModifiers(modifiers) : undefined;
    if (declared) return declared;
    if (modifiers) return 'public';

    if (!vis) return 'public';
    const lower = vis.toLowerCase();
    if (lower === 'private' || lower === 'protected' || lower === 'internal') return lower;
    return 'public';
  }

  /**
   * Parses the table's <Mappings> element: zero or more <AxTableMapping>
   * blocks, each binding this table to a map (MappingTable) through field
   * connections. Either side can declare a binding, and the shipped AOT uses
   * both without overlap: 1,913 bindings in 1,134 tables' XML, 147 in 56 maps'.
   */
  private parseTableMapMappings(mappingsData: any): { map: string; fieldConnections: number }[] {
    if (!mappingsData) return [];
    const raw = mappingsData.AxTableMapping;
    const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return arr.map((m: any) => {
      const rawConn = m.Connections?.AxTableMappingConnection;
      const connArr = Array.isArray(rawConn) ? rawConn : rawConn ? [rawConn] : [];
      return { map: m.MappingTable || '', fieldConnections: connArr.length };
    }).filter((m: { map: string }) => m.map);
  }

  /**
   * Parses <AxTableField i:type="AxTableFieldString"> nodes; the field type
   * comes from the i:type XML attribute, which mergeAttrs puts on the node itself.
   */
  private parseFields(fieldsData: any): XppFieldInfo[] {
    if (!fieldsData) return [];

    const fields = Array.isArray(fieldsData) ? fieldsData : [fieldsData];
    return fields.map(field => {
      const rawType: string = field['i:type'] || 'AxTableFieldString';
      const xppType = rawType.replace('AxTableField', '') || 'String';
      return {
        name: field.Name || 'unknown',
        type: xppType,
        extendedDataType: firstValue(field.ExtendedDataType),
        enumType: firstValue(field.EnumType),
        mandatory: field.Mandatory === 'Yes' || field.Mandatory === 'true',
        label: field.Label || undefined,
      };
    });
  }

  private parseIndexes(indexesData: any): XppIndexInfo[] {
    if (!indexesData) return [];

    const indexes = Array.isArray(indexesData) ? indexesData : [indexesData];
    return indexes.map(index => ({
      name: index.Name || 'unknown',
      fields: this.parseIndexFields(index.Fields),
      // Uniqueness is marked via AlternateKey, not AllowDuplicates
      unique: index.AlternateKey === 'Yes' || index.AlternateKey === 'true',
      clustered: index.IsClustered === 'Yes' || index.IsClustered === 'true',
    }));
  }

  private parseIndexFields(fieldsStr?: string | any): string[] {
    if (!fieldsStr) return [];

    if (fieldsStr.AxTableIndexField) {
      const indexFields = Array.isArray(fieldsStr.AxTableIndexField)
        ? fieldsStr.AxTableIndexField
        : [fieldsStr.AxTableIndexField];

      return indexFields
        .map((field: any) => field?.DataField || field?.Name || '')
        .filter((field: string) => !!field);
    }

    if (typeof fieldsStr !== 'string') {
      if (Array.isArray(fieldsStr)) {
        return fieldsStr
          .map((field: any) => {
            if (typeof field === 'string') {
              return field;
            }

            if (field?.DataField) {
              return field.DataField;
            }

            if (field?.Name) {
              return field.Name;
            }

            return '';
          })
          .filter(Boolean);
      }
      return [];
    }

    return fieldsStr.split(',').map(f => f.trim()).filter(Boolean);
  }

  private parseRelations(relationsData: any): XppRelationInfo[] {
    if (!relationsData) return [];

    const relations = Array.isArray(relationsData) ? relationsData : [relationsData];
    return relations.map(rel => ({
      name: rel.Name || 'unknown',
      relatedTable: rel.RelatedTable || 'unknown',
      constraints: this.parseConstraints(rel.Constraints),
    }));
  }

  private parseConstraints(constraintsData: any): any[] {
    if (!constraintsData) return [];

    const constraintNodes = constraintsData.AxTableRelationConstraint
      ? (Array.isArray(constraintsData.AxTableRelationConstraint)
        ? constraintsData.AxTableRelationConstraint
        : [constraintsData.AxTableRelationConstraint])
      : (Array.isArray(constraintsData) ? constraintsData : [constraintsData]);

    return constraintNodes.map((constraint: any) => ({
      field: constraint.Field || '',
      relatedField: constraint.RelatedField || '',
    }));
  }

  private parseViewFields(fieldsData: any): XppViewFieldInfo[] {
    if (!fieldsData) return [];

    const entityFields = this.ensureArray(fieldsData.AxDataEntityViewField);
    const viewFields = this.ensureArray(fieldsData.AxViewField);
    const allFields = [...entityFields, ...viewFields];

    return allFields.map((field: any) => {
      // ViewMethod is a method of the view. Method, in a few views, is one of SysComputedColumn or names its class.
      const classMethod = field.Method && (field.Method.includes('::') ? field.Method : `SysComputedColumn::${field.Method}`);
      const dataMethod = field.ComputedFieldMethod || field.ViewMethod || classMethod || undefined;
      // IsComputedField=No wins over a method: 2 shipped fields have both.
      const isVirtual = field.IsComputedField === 'No';
      const hasNoSourceField = /Unmapped|Computed/.test(field['i:type'] ?? '');
      return {
        name: field.Name || 'unknown',
        dataSource: field.DataSource || undefined,
        dataField: field.DataField || undefined,
        dataMethod,
        labelId: this.extractLabelId(field.Label),
        isComputed: hasNoSourceField && !isVirtual,
        isVirtual,
      };
    });
  }

  private parseViewDataSources(node: any, parent?: string, out: XppViewDataSourceInfo[] = []): XppViewDataSourceInfo[] {
    if (!node || typeof node !== 'object') return out;
    const nodes = [
      ...this.ensureArray(node.AxQuerySimpleRootDataSource),
      ...this.ensureArray(node.AxQuerySimpleEmbeddedDataSource),
    ];
    for (const ds of nodes) {
      if (!ds?.Name) continue;
      out.push({ name: ds.Name, table: ds.Table || '', joinMode: ds.JoinMode || undefined, parent });
      this.parseViewDataSources(ds.DataSources, ds.Name, out);
      // Tables that inherit from this one (table inheritance), not joins.
      for (const derived of this.ensureArray(ds.DerivedDataSources?.AxQuerySimpleDerivedDataSource)) {
        if (!derived?.Name) continue;
        out.push({ name: derived.Name, table: derived.Table || '', joinMode: 'Derived', parent: ds.Name });
        this.parseViewDataSources(derived.DataSources, derived.Name, out);
      }
    }
    return out;
  }

  private parseViewRelations(relationsData: any): XppViewRelationInfo[] {
    if (!relationsData) return [];

    const entityRelations = this.ensureArray(relationsData.AxDataEntityViewRelation);
    const viewRelations = this.ensureArray(relationsData.AxViewRelation);
    const allRelations = [...entityRelations, ...viewRelations];

    return allRelations.map((relation: any) => ({
      name: relation.Name || 'unknown',
      relatedTable: relation.RelatedDataEntity || relation.RelatedTable || 'unknown',
      relationType: relation.RelationType || 'Unknown',
      cardinality: relation.Cardinality || 'Unknown',
      fields: this.parseViewRelationFields(relation),
    }));
  }

  private parseViewPrimaryKeyFields(keysData: any, primaryKeyName?: string): string[] {
    if (!keysData) return [];

    const keys = this.ensureArray(keysData.AxDataEntityViewKey);
    const keyNode = primaryKeyName
      ? keys.find((key: any) => key.Name === primaryKeyName)
      : keys[0];

    if (!keyNode || !keyNode.Fields) return [];

    const keyFields = this.ensureArray(keyNode.Fields.AxDataEntityViewKeyField);
    return keyFields
      .map((field: any) => field.DataField || field.Name || '')
      .filter((field: string) => !!field);
  }

  private parseViewRelationFields(relation: any): XppViewRelationFieldInfo[] {
    const mappings: XppViewRelationFieldInfo[] = [];

    const relationFields = this.ensureArray(relation?.Fields?.AxDataEntityViewRelationField);
    for (const field of relationFields) {
      mappings.push({
        field: field.DataField || field.Field || field.Name || '',
        relatedField: field.RelatedDataField || field.RelatedField || '',
      });
    }

    const constraints = this.ensureArray(relation?.Constraints?.AxDataEntityViewRelationConstraint);
    for (const constraint of constraints) {
      mappings.push({
        field: constraint.DataField || constraint.Field || '',
        relatedField: constraint.RelatedDataField || constraint.RelatedField || '',
      });
    }

    return mappings.filter(mapping => !!mapping.field || !!mapping.relatedField);
  }

  private extractLabelId(labelValue?: string): string | undefined {
    if (!labelValue || typeof labelValue !== 'string') return undefined;
    const trimmed = labelValue.trim();
    if (!trimmed.startsWith('@')) return undefined;
    return trimmed;
  }

  private ensureArray<T>(value: T | T[] | undefined): T[] {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
  }

  /**
   * Declaration parameters narrowed to the shape XppMethodInfo carries.
   * A null decl yields `[]`; the `parametersUnknown` flag set alongside is what
   * tells that apart from a genuinely empty list, so don't read this alone.
   */
  private toParameterInfo(decl: XppDeclaration | null): XppParameterInfo[] {
    return decl?.parameters.map(p => (
      p.defaultValue
        ? { type: p.type, name: p.name, defaultValue: p.defaultValue }
        : { type: p.type, name: p.name }
    )) ?? [];
  }

  /**
   * Parse Form XML file (AxForm)
   */
  async parseFormFile(filePath: string, model?: string): Promise<XppParseResult<any>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);

      if (!parsed.AxForm) {
        return { success: false, error: 'Not a valid AxForm file' };
      }

      const axForm = parsed.AxForm;
      const formName = axForm.Name || 'UnknownForm';

      // Extract form info with full structure
      const formInfo: any = {
        name: formName,
        model: model || 'Unknown',
        sourcePath: filePath,
        label: axForm.Label || undefined,
        caption: axForm.Caption || axForm.TitleDatasource || undefined,
        formPattern: undefined, // Will be detected from Design
        formPatternVersion: undefined,
        dataSources: [],
        design: [],
        patternNodes: [],
        methods: [],
      };

      // Extract data sources (top-level <DataSources>, not the SourceCode one)
      // xml2js with explicitArray:false yields a plain object here, never an array.
      if (axForm.DataSources && typeof axForm.DataSources === 'object') {
        formInfo.dataSources = this.extractFormDataSources(axForm.DataSources);
      }

      // Extract design (controls) — Design > Controls > AxFormControl tree,
      // including Pattern/PatternVersion on Design and on container controls.
      if (axForm.Design && typeof axForm.Design === 'object') {
        const designInfo = walkFormDesign(axForm.Design);
        formInfo.design = designInfo.controls;
        formInfo.formPattern = designInfo.pattern || designInfo.style;
        formInfo.formPatternVersion = designInfo.patternVersion;
        formInfo.patternNodes = collectPatternNodes(designInfo);
      }

      // Extract methods — form methods live under SourceCode > Methods > Method
      const methodsNode = axForm.SourceCode?.Methods ?? axForm.Methods;
      if (methodsNode && typeof methodsNode === 'object') {
        formInfo.methods = this.extractFormMethods(methodsNode, formName);
      }

      // Methods on data sources, data source fields and controls live under
      // SourceCode > DataSources > DataSource (> Fields > Field) and
      // SourceCode > DataControls > Control, each with its own <Methods>.
      formInfo.memberMethods = this.extractFormMemberMethods(axForm.SourceCode, formName);

      return { success: true, data: formInfo };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Extract form datasources
   */
  private extractFormDataSources(dataSourcesNode: any): any[] {
    const dataSources: any[] = [];

    // Form XML uses <AxFormDataSource>; AxFormDataSourceRoot kept as legacy fallback
    const dsData = dataSourcesNode.AxFormDataSource || dataSourcesNode.AxFormDataSourceRoot;
    if (!dsData) {
      return dataSources;
    }

    const dsRoots = this.ensureArray(dsData);
    // The platform normally writes these settings only when they are No: a missing one means Yes.
    const isAllowed = (value?: string) => value === undefined || value === 'Yes' || value === 'true';

    for (const dsNode of dsRoots) {
      const ds: any = {
        name: dsNode.Name || 'Unknown',
        table: dsNode.Table || 'Unknown',
        allowEdit: isAllowed(dsNode.AllowEdit),
        allowCreate: isAllowed(dsNode.AllowCreate),
        allowDelete: isAllowed(dsNode.AllowDelete),
        fields: [],
        methods: [],
      };

      // Extract fields
      if (dsNode.Fields && this.ensureArray(dsNode.Fields).length > 0) {
        const fieldsNode = this.ensureArray(dsNode.Fields)[0];
        if (fieldsNode.AxFormDataSourceField) {
          const fieldNodes = this.ensureArray(fieldsNode.AxFormDataSourceField);
          ds.fields = fieldNodes
            .map((f: any) => f.DataField || 'Unknown')
            .filter((name: string) => name !== 'Unknown');
        }
      }

      // Extract methods
      if (dsNode.Methods && this.ensureArray(dsNode.Methods).length > 0) {
        const methodsNode = this.ensureArray(dsNode.Methods)[0];
        if (methodsNode.Method) {
          const methodNodes = this.ensureArray(methodsNode.Method);
          ds.methods = methodNodes.map((m: any) => m.Name || 'Unknown');
        }
      }

      dataSources.push(ds);
    }

    return dataSources;
  }

  /**
   * Methods of a form's data sources, data source fields and controls, each named by
   * its owner: `CustTable.validateWrite`, `CustTable.CreditMax.modified`,
   * `btnPost.clicked`. `kind` says which of the three owns it.
   */
  private extractFormMemberMethods(sourceCode: any, formName: string): any[] {
    if (!sourceCode || typeof sourceCode !== 'object') return [];
    const out: any[] = [];
    const add = (kind: 'datasource' | 'datafield' | 'control', member: string, methodsNode: any) => {
      if (!member || !methodsNode || typeof methodsNode !== 'object') return;
      for (const m of this.extractFormMethods(methodsNode, formName)) {
        out.push({ ...m, kind, member, name: `${member}.${m.name}`, methodName: m.name });
      }
    };
    for (const ds of this.ensureArray(sourceCode.DataSources?.DataSource)) {
      if (!ds || typeof ds !== 'object') continue;
      const dsName = typeof ds.Name === 'string' ? ds.Name : '';
      add('datasource', dsName, ds.Methods);
      for (const f of this.ensureArray(ds.Fields?.Field)) {
        if (f && typeof f === 'object' && typeof f.DataField === 'string') {
          add('datafield', `${dsName}.${f.DataField}`, f.Methods);
        }
      }
    }
    for (const c of this.ensureArray(sourceCode.DataControls?.Control)) {
      if (c && typeof c === 'object' && typeof c.Name === 'string') add('control', c.Name, c.Methods);
    }
    return out;
  }

  /**
   * Extract form methods
   */
  private extractFormMethods(methodsNode: any, _formName: string): any[] {
    const methods: any[] = [];

    if (!methodsNode.Method) {
      return methods;
    }

    const methodNodes = this.ensureArray(methodsNode.Method);

    for (const methodNode of methodNodes) {
      const name = methodNode.Name || 'Unknown';
      const source = methodNode.Source || '';
      const decl = parseXppDeclaration(source, name);

      // Parse method info (similar to class methods)
      const methodInfo: any = {
        name,
        visibility: 'public', // Forms typically have public methods
        returnType: decl?.returnType || 'void',
        parameters: this.toParameterInfo(decl),
        parametersUnknown: decl === null,
        isStatic: decl?.modifiers.includes('static') ?? false,
        source,
        sourceSnippet: source.split('\n').slice(0, 10).join('\n'),
      };

      methods.push(methodInfo);
    }

    return methods;
  }

  /**
   * Parse EDT XML file (AxEdt)
   */
  async parseEdtFile(filePath: string, model?: string): Promise<XppParseResult<any>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);

      if (!parsed.AxEdt) {
        return { success: false, error: 'Not a valid AxEdt file' };
      }

      const axEdt = parsed.AxEdt;
      const edtName = axEdt.Name || 'UnknownEDT';

      const getValue = (key: string): string | undefined => {
        const raw = axEdt[key];
        if (!raw) return undefined;
        const value = Array.isArray(raw) ? raw[0] : raw;
        return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
      };

      const edtInfo: any = {
        name: edtName,
        model: model || 'Unknown',
        sourcePath: filePath,
        extends: getValue('Extends'),
        enumType: getValue('EnumType'),
        referenceTable: getValue('ReferenceTable'),
        relationType: getValue('RelationType'),
        stringSize: getValue('StringSize'),
        databaseStringSize: getValue('DatabaseStringSize'),
        displayLength: getValue('DisplayLength'),
        label: getValue('Label'),
        helpText: getValue('HelpText'),
        formHelp: getValue('FormHelp'),
        configurationKey: getValue('ConfigurationKey'),
        alignment: getValue('Alignment'),
        decimalSeparator: getValue('DecimalSeparator'),
        signDisplay: getValue('SignDisplay'),
        noOfDecimals: getValue('NoOfDecimals'),
        additionalProperties: {} as Record<string, string>,
      };

      // Extract additional properties
      const knownProperties = new Set([
        'Name', 'Extends', 'EnumType', 'ReferenceTable', 'RelationType', 'StringSize', 'DisplayLength',
        'DatabaseStringSize',
        'Label', 'HelpText', 'FormHelp', 'ConfigurationKey', 'Alignment', 'DecimalSeparator',
        'SignDisplay', 'NoOfDecimals', 'ArrayElements', 'Relations', 'TableReferences'
      ]);

      for (const [key, value] of Object.entries(axEdt)) {
        if (knownProperties.has(key)) continue;

        const first = Array.isArray(value) ? value[0] : value;
        if (typeof first === 'string' && first.trim().length > 0) {
          edtInfo.additionalProperties[key] = first;
        }
      }

      return { success: true, data: edtInfo };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  async parseSecurityPrivilegeFile(filePath: string): Promise<XppParseResult<{
    name: string;
    label?: string;
    sourcePath: string;
    entryPoints: Array<{ name: string; objectName: string; objectType: string; accessLevel: string }>;
  }>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);
      const root = parsed?.AxSecurityPrivilege;
      if (!root) return { success: false, error: 'Not an AxSecurityPrivilege file' };

      const name: string = root.Name || '';
      const label: string | undefined = root.Label || undefined;

      const rawEps = root.EntryPoints?.AxSecurityEntryPointReference;
      const epArray = rawEps ? (Array.isArray(rawEps) ? rawEps : [rawEps]) : [];
      const entryPoints = epArray.map((ep: any) => {
        // Grant / Access can be a plain string (e.g. "Allow") OR an object
        // ({ Read: "Allow", Create: "Allow", ... }) depending on the XML structure.
        // Normalise to a string so it can be stored as TEXT in SQLite.
        const rawAccess = ep.Grant ?? ep.Access;
        let accessLevel: string;
        if (rawAccess == null) {
          accessLevel = '';
        } else if (typeof rawAccess === 'object') {
          // Serialize to "Read:Allow,Create:Allow,..." form
          accessLevel = Object.entries(rawAccess as Record<string, string>)
            .map(([k, v]) => `${k}:${v}`)
            .join(',');
        } else {
          accessLevel = String(rawAccess);
        }
        return { name: ep.Name || '', objectName: ep.ObjectName || ep.Name || '', objectType: ep.ObjectType || '', accessLevel };
      }).filter((ep: any) => ep.name);

      return { success: true, data: { name, label, sourcePath: filePath, entryPoints } };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  async parseSecurityDutyFile(filePath: string): Promise<XppParseResult<{
    name: string;
    label?: string;
    sourcePath: string;
    privileges: string[];
  }>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);
      const root = parsed?.AxSecurityDuty;
      if (!root) return { success: false, error: 'Not an AxSecurityDuty file' };

      const name: string = root.Name || '';
      const label: string | undefined = root.Label || undefined;

      const { privileges } = securityLists(root);
      return { success: true, data: { name, label, sourcePath: filePath, privileges } };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  async parseSecurityRoleFile(filePath: string): Promise<XppParseResult<{
    name: string;
    label?: string;
    description?: string;
    sourcePath: string;
    duties: string[];
    privileges: string[];
    subRoles: string[];
  }>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);
      const root = parsed?.AxSecurityRole;
      if (!root) return { success: false, error: 'Not an AxSecurityRole file' };

      const name: string = root.Name || '';
      const label: string | undefined = root.Label || undefined;
      const description: string | undefined = root.Description || undefined;

      return { success: true, data: { name, label, description, sourcePath: filePath, ...securityLists(root) } };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  async parseMenuItemFile(
    filePath: string,
    itemType: 'display' | 'action' | 'output',
  ): Promise<XppParseResult<{
    name: string;
    label?: string;
    targetObject?: string;
    targetType?: string;
    securityPrivilege?: string;
    sourcePath: string;
  }>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);
      const rootKey = itemType === 'display'
        ? 'AxMenuItemDisplay'
        : itemType === 'action'
          ? 'AxMenuItemAction'
          : 'AxMenuItemOutput';
      const root = parsed?.[rootKey];
      if (!root) return { success: false, error: `Not an ${rootKey} file` };

      return {
        success: true,
        data: {
          name: root.Name || '',
          label: root.Label || undefined,
          targetObject: root.Object || undefined,
          targetType: root.ObjectType || undefined,
          securityPrivilege: root.SecurityPrivilege || undefined,
          sourcePath: filePath,
        },
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  async parseExtensionFile(
    filePath: string,
    extensionType: string,
  ): Promise<XppParseResult<{
    name: string;
    baseObjectName: string;
    sourcePath: string;
    addedFields: string[];
    addedMethods: string[];
    addedIndexes: string[];
    cocMethods: string[];
    eventSubscriptions: string[];
    /** What a duty or role extension adds to its duty or role. */
    privileges?: string[];
    /** What a role extension adds to its role. */
    duties?: string[];
  }>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);

      // Determine XML root element by extensionType
      const rootKeyMap: Record<string, string> = {
        'table-extension':       'AxTableExtension',
        // Not AxClassExtension: a class extension is an AxClass file carrying
        // [ExtensionOf(...)], so its root element is AxClass like any other class (#693).
        'class-extension':       'AxClass',
        'form-extension':        'AxFormExtension',
        'enum-extension':        'AxEnumExtension',
        'edt-extension':         'AxEdtExtension',
        'data-entity-extension': 'AxDataEntityViewExtension',
        'view-extension':        'AxViewExtension',
        'query-extension':       'AxQuerySimpleExtension',
        'map-extension':         'AxMapExtension',
        'menu-extension':        'AxMenuExtension',
        'security-duty-extension':     'AxSecurityDutyExtension',
        'security-role-extension':     'AxSecurityRoleExtension',
        'menu-item-display-extension': 'AxMenuItemDisplayExtension',
        'menu-item-action-extension':  'AxMenuItemActionExtension',
        'menu-item-output-extension':  'AxMenuItemOutputExtension',
      };
      const rootKey = rootKeyMap[extensionType] || Object.keys(parsed || {})[0] || '';
      const root = parsed?.[rootKey];
      if (!root) return { success: false, error: `Cannot parse extension type: ${extensionType}` };

      const name: string = root.Name || '';

      // No Ax*Extension XML carries <Extends>/<BaseObject> — these reads are a
      // fallback for synthetic XML only. Real files identify the base object
      // either by the [ExtensionOf(<kind>Str(Base))] attribute on the
      // declaration (class extensions) or by the "Base.<Suffix>" name
      // convention (every other kind), so both are read here. Leaving this
      // empty silently kills every extension_metadata lookup keyed on
      // base_object_name — resolve_references' extension-method and
      // table-extension-field checks, and table_extension_info.
      let baseObjectName: string = root.Extends || root.BaseObject || '';

      if (!baseObjectName) {
        // Any intrinsic, any case, one or two arguments — see
        // parseExtensionOfAttribute for the shapes this has to survive.
        baseObjectName =
          parseExtensionOfAttribute(this.cdataText(root.SourceCode?.Declaration))?.baseObjectName || '';
      }

      if (!baseObjectName && name.includes('.')) {
        // "SalesTable.FooExtension" → "SalesTable"; the suffix may itself
        // contain dots ("OMLegalEntity.Extension.Retail"), so split on the first.
        baseObjectName = name.slice(0, name.indexOf('.'));
      }

      // Extract added fields. Each kind stores them under its own typed tag.
      const rawFields =
        root.Fields?.AxTableField ??
        root.Fields?.AxEdtField ??
        root.Fields?.AxViewField ??
        root.Fields?.AxMapField ??
        root.Fields?.AxQueryExtensionQueryDataSourceField ??
        [];
      const fieldArr = Array.isArray(rawFields) ? rawFields : rawFields ? [rawFields] : [];
      // AxQuerySimpleExtension nests the name one level down, under
      // <QueryDataSourceField>; every other kind carries <Name> on the field itself.
      const addedFields: string[] = fieldArr
        .map((f: any) => f.Name || f.QueryDataSourceField?.Name || '')
        .filter(Boolean);

      // Extract added indexes
      const rawIndexes = root.Indexes?.AxTableIndex ?? [];
      const indexArr = Array.isArray(rawIndexes) ? rawIndexes : rawIndexes ? [rawIndexes] : [];
      const addedIndexes: string[] = indexArr.map((i: any) => i.Name || '').filter(Boolean);

      // Extract methods + detect CoC and event subscriptions
      const rawMethods = root.SourceCode?.Methods?.Method ?? root.Methods?.Method ?? [];
      const methodArr = Array.isArray(rawMethods) ? rawMethods : rawMethods ? [rawMethods] : [];

      const { addedMethods, cocMethods, eventSubscriptions } = extensionMembersFrom(
        methodArr.map((m: any) => ({
          name: m.Name || '',
          source: typeof m.Source === 'string' ? m.Source : (m._ || ''),
        })),
      );

      const { duties, privileges } = securityLists(root);

      return {
        success: true,
        data: {
          name,
          baseObjectName,
          sourcePath: filePath,
          addedFields,
          addedMethods,
          addedIndexes,
          cocMethods,
          eventSubscriptions,
          ...(extensionType === 'security-duty-extension' ? { privileges } : {}),
          ...(extensionType === 'security-role-extension' ? { duties, privileges } : {}),
        },
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /**
   * Parse an AxService file: backing class, external name, namespace, and the
   * exposed service operations (each maps to a public method on the class).
   */
  async parseServiceFile(filePath: string): Promise<XppParseResult<{
    name: string;
    serviceClass?: string;
    externalName?: string;
    namespace?: string;
    sourcePath: string;
    operations: { name: string; method: string; idempotent: boolean }[];
  }>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);
      const root = parsed?.AxService;
      if (!root) return { success: false, error: 'Not an AxService file' };

      const rawOps = root.ServiceOperations?.AxServiceOperation;
      const opArr = Array.isArray(rawOps) ? rawOps : rawOps ? [rawOps] : [];
      const operations = opArr
        .map((o: any) => ({
          name: o.Name || '',
          method: o.Method || o.Name || '',
          idempotent: String(o.EnableIdempotence || '').toLowerCase() === 'yes',
        }))
        .filter((o: { name: string }) => o.name);

      return {
        success: true,
        data: {
          name: root.Name || '',
          serviceClass: root.Class || undefined,
          externalName: root.ExternalName || undefined,
          namespace: root.Namespace || undefined,
          sourcePath: filePath,
          operations,
        },
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /**
   * Parse an AxMap file: the X++ map class (methods) and its table mappings
   * (each mapping binds the map to a table via field connections).
   */
  async parseMapFile(filePath: string): Promise<XppParseResult<{
    name: string;
    extends?: string;
    sourcePath: string;
    declaration: string;
    fields: { name: string; type: string; edt?: string; enumType?: string }[];
    methods: XppMethodInfo[];
    mappings: { table: string; fieldConnections: number }[];
  }>> {
    try {
      return await this.parseMapXml(await fs.readFile(filePath, 'utf-8'), filePath);
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /** parseMapFile on XML already in hand (e.g. the copy stored in the index). */
  async parseMapXml(content: string, filePath: string): Promise<XppParseResult<{
    name: string;
    extends?: string;
    sourcePath: string;
    declaration: string;
    fields: { name: string; type: string; edt?: string; enumType?: string }[];
    methods: XppMethodInfo[];
    mappings: { table: string; fieldConnections: number }[];
  }>> {
    try {
      const parsed = await this.parser.parseStringPromise(content);
      const root = parsed?.AxMap;
      if (!root) return { success: false, error: 'Not an AxMap file' };

      const decl: string = this.cdataText(root.SourceCode?.Declaration) || root.SourceCode?.Declaration || '';
      const extendsMatch = decl.match(/\bextends\s+(\w+)/i);

      const parsedMethods = this.parseMethods(root.SourceCode?.Methods?.Method, root.Name || 'Map');

      const rawFields = root.Fields?.AxMapBaseField;
      const fieldArr = Array.isArray(rawFields) ? rawFields : rawFields ? [rawFields] : [];
      const fields = fieldArr.map((f: any) => ({
        name: f.Name || '',
        // i:type is an XML attribute; the parser runs with mergeAttrs:true, so
        // it lands on the node itself (not under $). Flavour: AxMapFieldString etc.
        type: (f['i:type'] || '').replace(/^AxMapField/, '') || 'Unknown',
        edt: f.ExtendedDataType || undefined,
        enumType: f.EnumType || undefined,
      })).filter((f: { name: string }) => f.name);

      const rawMappings = root.Mappings?.AxTableMapping;
      const mapArr = Array.isArray(rawMappings) ? rawMappings : rawMappings ? [rawMappings] : [];
      const mappings = mapArr.map((m: any) => {
        const rawConn = m.Connections?.AxTableMappingConnection;
        const connArr = Array.isArray(rawConn) ? rawConn : rawConn ? [rawConn] : [];
        return { table: m.MappingTable || '', fieldConnections: connArr.length };
      }).filter((m: { table: string }) => m.table);

      return {
        success: true,
        data: {
          name: root.Name || '',
          extends: extendsMatch?.[1],
          sourcePath: filePath,
          declaration: decl,
          fields,
          methods: parsedMethods,
          mappings,
        },
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /** Parse an AxConfigurationKey file: label + parent key (feature gating tree). */
  async parseConfigurationKeyFile(filePath: string): Promise<XppParseResult<{
    name: string;
    label?: string;
    parentKey?: string;
    sourcePath: string;
  }>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);
      const root = parsed?.AxConfigurationKey;
      if (!root) return { success: false, error: 'Not an AxConfigurationKey file' };
      return {
        success: true,
        data: { name: root.Name || '', label: root.Label || undefined, parentKey: root.ParentKey || undefined, sourcePath: filePath },
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /** Parse an AxLicenseCode file: group, package, type (license-based feature gating). */
  async parseLicenseCodeFile(filePath: string): Promise<XppParseResult<{
    name: string;
    label?: string;
    group?: string;
    licensePackage?: string;
    licenseType?: string;
    sourcePath: string;
  }>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);
      const root = parsed?.AxLicenseCode;
      if (!root) return { success: false, error: 'Not an AxLicenseCode file' };
      return {
        success: true,
        data: {
          name: root.Name || '',
          label: root.Label || undefined,
          group: root.Group || undefined,
          licensePackage: root.Package || undefined,
          licenseType: root.Type || undefined,
          sourcePath: filePath,
        },
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /** Parse an AxSecurityPolicy file: row-level (OLS) policy on a primary table. */
  async parseSecurityPolicyFile(filePath: string): Promise<XppParseResult<{
    name: string;
    label?: string;
    primaryTable?: string;
    query?: string;
    operation?: string;
    constrainedTable: boolean;
    sourcePath: string;
  }>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);
      const root = parsed?.AxSecurityPolicy;
      if (!root) return { success: false, error: 'Not an AxSecurityPolicy file' };
      return {
        success: true,
        data: {
          name: root.Name || '',
          label: root.Label || undefined,
          primaryTable: root.PrimaryTable || undefined,
          query: root.Query || undefined,
          operation: root.Operation || undefined,
          constrainedTable: String(root.ConstrainedTable || '').toLowerCase() === 'yes',
          sourcePath: filePath,
        },
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /** Parse an AxMacroDictionary file: the #define entries of a shared macro library. */
  async parseMacroFile(filePath: string): Promise<XppParseResult<{
    name: string;
    sourcePath: string;
    defines: { name: string; value: string }[];
  }>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);
      const root = parsed?.AxMacroDictionary;
      if (!root) return { success: false, error: 'Not an AxMacroDictionary file' };

      const source: string = typeof root.Source === 'string' ? root.Source : (root.Source?._ || '');
      const defines: { name: string; value: string }[] = [];
      // #define.Name(value) and #define.Name  (no value)
      const re = /#define\.(\w+)\s*(?:\(([^)]*)\))?/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(source)) !== null) {
        defines.push({ name: m[1], value: (m[2] ?? '').trim() });
      }

      return { success: true, data: { name: root.Name || '', sourcePath: filePath, defines } };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /**
   * Parse an AxServiceGroup file: member services and deployment flag.
   */
  async parseServiceGroupFile(filePath: string): Promise<XppParseResult<{
    name: string;
    autoDeploy: boolean;
    description?: string;
    sourcePath: string;
    services: string[];
  }>> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const parsed = await this.parser.parseStringPromise(content);
      const root = parsed?.AxServiceGroup;
      if (!root) return { success: false, error: 'Not an AxServiceGroup file' };

      const rawSvc = root.Services?.AxServiceGroupService;
      const svcArr = Array.isArray(rawSvc) ? rawSvc : rawSvc ? [rawSvc] : [];
      const services: string[] = svcArr
        .map((s: any) => s.Service || s.Name || '')
        .filter(Boolean);

      return {
        success: true,
        data: {
          name: root.Name || '',
          autoDeploy: String(root.AutoDeploy || '').toLowerCase() === 'yes',
          description: root.Description || undefined,
          sourcePath: filePath,
          services,
        },
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }
}
