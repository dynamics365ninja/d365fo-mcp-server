/**
 * Tool arguments that name a thing: a model, a package, an object, a label file, a
 * language. The server builds file paths from them, so each must be one path segment.
 * Arguments that take a path (`filePath`, `projectPath`, `packagePath`, …) are checked
 * where they are used and are not listed here.
 */

const NAME_KEYS = new Set([
  'baseFormName', 'baseName', 'baseObjectName', 'className', 'dutyName', 'edtName',
  'entityName', 'enumName', 'formName', 'labelFileId', 'language', 'languages', 'macroName',
  'mapName', 'model', 'modelName', 'objectName', 'packageName', 'policyName', 'privilegeName',
  'projectName', 'queryName', 'reportName', 'serviceName', 'tableName', 'viewName',
]);

/** `name` is the name of an object only as a top-level argument of these tools. */
const TOOLS_NAMING_AN_OBJECT_AS_NAME = new Set(['get_object_info', 'generate_object']);

/** True when `value` cannot be one segment of a file path. */
export function isPathLikeName(value: string): boolean {
  const trimmed = value.trim();
  return /[\\/\0]/.test(trimmed) || trimmed === '.' || trimmed === '..';
}

/**
 * Where the first name argument holding a path is (`labels[0].translations[1].language`),
 * or null when every name is a name.
 */
export function findPathLikeName(toolName: string, args: unknown): string | null {
  const visit = (value: unknown, at: string, isName: boolean): string | null => {
    if (typeof value === 'string') return isName && isPathLikeName(value) ? at : null;
    if (Array.isArray(value)) {
      for (const [i, item] of value.entries()) {
        const found = visit(item, `${at}[${i}]`, isName);
        if (found) return found;
      }
      return null;
    }
    if (!value || typeof value !== 'object') return null;
    for (const [key, item] of Object.entries(value)) {
      const named = NAME_KEYS.has(key)
        || (at === '' && key === 'name' && TOOLS_NAMING_AN_OBJECT_AS_NAME.has(toolName));
      const found = visit(item, at ? `${at}.${key}` : key, named);
      if (found) return found;
    }
    return null;
  };
  return visit(args, '', false);
}

/** The error result for a call with a path where a name goes, or null when there is none. */
export function refusePathAsName(toolName: string, args: unknown) {
  const at = findPathLikeName(toolName, args);
  if (at === null) return null;
  const text = `❌ \`${at}\` takes a name, not a path: it cannot contain "/" or "\\", or be "." or "..". ` +
    'Nothing was read or written. Pass the name alone; a file or folder goes in an argument ' +
    'that takes a path (filePath, projectPath, packagePath).';
  return { content: [{ type: 'text' as const, text }], isError: true };
}
