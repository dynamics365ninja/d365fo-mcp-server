/**
 * The object types get_object_info accepts, with no imports of its own.
 *
 * The tool schema (src/server/toolSchemas/getObjectInfo.ts) needs this list to
 * answer `tools/list`, and that schema is loaded before the stdio handshake.
 * Kept in objectInfoRegistry.ts, the list brought every reader, the bridge
 * adapter and the XML parser into the handshake with it. READER_DISPATCH, which
 * does need the readers, stays in the registry;
 * tests/server/startupImportGraph.test.ts keeps the two to the same set of types.
 */
export const OBJECT_INFO_TYPES = [
  'class', 'table', 'form', 'query', 'view', 'enum', 'edt', 'report',
  'data-entity', 'menu-item', 'menu', 'service', 'map', 'config-key', 'security-policy', 'security-privilege', 'macro', 'model',
  'ignore-diagnostic-list', 'workflow', 'tile', 'kpi', 'cue', 'aggregate', 'skill', 'service-group', 'business-event',
  // Extension types
  'table-extension', 'class-extension', 'form-extension', 'enum-extension',
  'edt-extension', 'data-entity-extension', 'menu-extension',
  'query-extension', 'view-extension', 'menu-item-extension',
] as const;
