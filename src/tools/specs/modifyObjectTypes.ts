/** The object types `d365fo_file(action="modify")` takes. Also what a reply may name in such a call. */
export const MODIFY_OBJECT_TYPES = [
  'class', 'table', 'form', 'enum', 'query', 'view', 'edt', 'data-entity', 'report',
  'table-extension', 'class-extension', 'form-extension', 'enum-extension', 'edt-extension',
  'data-entity-extension', 'query-extension', 'map',
  'menu-item-display', 'menu-item-action', 'menu-item-output',
  'menu-item-display-extension', 'menu-item-action-extension', 'menu-item-output-extension',
  'menu', 'menu-extension',
  'security-privilege', 'security-duty', 'security-role', 'security-duty-extension', 'security-role-extension',
  'ignore-diagnostic-list',
  'model-descriptor',
  'service',
] as const;

/**
 * The type a modify call names for an object created as `createType`, undefined when modify does
 * not take it. A business event is a class on disk.
 */
export function modifyTypeFor(createType: string): string | undefined {
  const type = createType === 'business-event' ? 'class' : createType;
  return (MODIFY_OBJECT_TYPES as readonly string[]).includes(type) ? type : undefined;
}
