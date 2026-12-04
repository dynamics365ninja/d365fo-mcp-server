/**
 * add-control controlChildren: entries that name no controlType get the one add-control would pick
 * for the entry on its own.
 */

/**
 * A container when the entry has children of its own, else the control type of the bound field
 * (ComboBox for an enum, the EDT's base type otherwise — `resolveType`), else String.
 */
export function resolveChildControlTypes(
  children: any[],
  resolveType: (dataSource: string | undefined, dataField: string | undefined) => string | undefined,
): any[] {
  return children.map(child => {
    if (!child || typeof child !== 'object') return child;
    const nested = Array.isArray(child.controlChildren) && child.controlChildren.length
      ? resolveChildControlTypes(child.controlChildren, resolveType)
      : child.controlChildren;
    const type = child.controlType
      ?? (nested?.length ? 'Group' : undefined)
      ?? resolveType(child.controlDataSource, child.controlDataField)
      ?? 'String';
    return { ...child, controlType: type, ...(nested ? { controlChildren: nested } : {}) };
  });
}
