/**
 * One fix line per BP moniker, for the monikers a run_bp_check reports most often.
 *
 * The catalog says what a rule checks. This says what to do about it, naming the
 * tool call where one exists, so an agent does not have to look the moniker up
 * before it can act. A moniker without an entry gets no fix line: guessing a fix is
 * worse than none, and get_knowledge("bp-moniker") stays the route for the rest.
 */
const PROPERTY_FIX = (property: 'OperationalDomain' | 'SubscriberAccessLevel', objectType: string) =>
  `Set ${property} to the value the message expects: d365fo_file(action="modify", objectType="${objectType}", ` +
  `operation="modify-property", propertyPath="${property}", propertyValue=` +
  (property === 'OperationalDomain' ? '"Company" | "Shared" | "Local"' : '"Read" | "NoAccess" | "All"') +
  '). xppbp on a UDE does not run this rule, the build pipeline does.';

export const BP_MONIKER_FIXES: Readonly<Record<string, string>> = {
  BPErrorUnknownLabel:
    'Create the label with labels(action="create") or correct the id. If the label exists, the labels ' +
    'were not compiled before the check: build the model (build_d365fo_project) and run the check again.',
  BPErrorLabelIsText:
    'Replace the literal text in that property with a label id: find one with labels(action="search", ' +
    'exact=true) or create one with labels(action="create").',
  BPXmlDocNoDocumentationComments:
    'Add a /// <summary> comment (with <param> and <returns> where they apply) directly above the public ' +
    'class or method the finding names.',
  BPUnusedStrFmtArgument:
    'Make the %1, %2, … placeholders and the strFmt() arguments match. When the format is a label and ' +
    'BPErrorUnknownLabel is also reported, compile the labels and run the check again first: the finding ' +
    'is then usually gone.',
  BPDeprecatedClass:
    'Use the replacement the SysObsoleteAttribute of that class names (get_object_info on the class shows ' +
    'it). Suppress only when no replacement exists yet.',
  BPDeprecatedClassMethod:
    'Call the replacement the SysObsoleteAttribute of that method names (get_object_info on the class ' +
    'shows it). Suppress only when no replacement exists yet.',
  BPErrorEDTNotMigrated:
    'Make sure the table has the relation (d365fo_file(action="modify", operation="add-relation")), then set ' +
    'IgnoreEDTRelation on the field: d365fo_file(action="modify", operation="modify-field", fieldName=..., ' +
    'fieldIgnoreEdtRelation=true). A table relation alone does not clear the finding: the rule accepts only ' +
    'one whose constraint carries SourceEDT, which add-relation does not write.',
  BPErrorDeveloperDocumentationNotDefined:
    'Set DeveloperDocumentation to a label that says what the table holds: d365fo_file(action="modify", ' +
    'operation="modify-property", propertyPath="DeveloperDocumentation", propertyValue="@<File>:<Id>").',
  BPErrorFormCaptionIsEmpty:
    'Set the form\'s Design Caption to a label: d365fo_file(action="modify", objectType="form", ' +
    'operation="modify-property", propertyPath="Caption", propertyValue="@<File>:<Id>").',
  BPCheckAlternateKeyAbsent:
    'Give the table a unique index over its natural key and set AlternateKey=Yes on it (AllowDuplicates=No). ' +
    'Data entities find records by it.',
  BPErrorTableNoPrimaryIndex:
    'Set the table\'s PrimaryIndex to its unique alternate-key index (modify-property, ' +
    'propertyPath="PrimaryIndex"). Add the index first when there is none.',
  BPErrorTablePrimaryIndexNotUnique:
    'Point PrimaryIndex at an index with AllowDuplicates=No, or make the current one unique.',
  BPErrorSelectUsingFirstOnly:
    'Add firstonly to the select when one record is read (`select firstonly ...`). When the loop needs ' +
    'every record, use while select instead.',
  BPErrorClassNewNotProtected:
    'Make new() protected and add a static construct() that returns new <Class>(). A final class may ' +
    'keep new() private.',
  BPParameterNotUsed:
    'Remove the parameter when no caller needs it. When the signature is fixed (an override, a delegate, ' +
    'an event handler), keep it and suppress the finding with a justification.',
  BPCheckMissingIndexOnCode:
    'Add an index on the field the message names (unique, and the alternate key, when the code ' +
    'identifies a record), so lookups by that code use an index.',
  BPCheckTableOperationalDomainPropertyNotSpecified: PROPERTY_FIX('OperationalDomain', 'table'),
  BPCheckTableOperationalDomainPropertyUnexpected: PROPERTY_FIX('OperationalDomain', 'table'),
  BPCheckTableSubscriberAccessLevelPropertyNotSpecified: PROPERTY_FIX('SubscriberAccessLevel', 'table'),
  BPCheckTableSubscriberAccessLevelPropertyUnexpected: PROPERTY_FIX('SubscriberAccessLevel', 'table'),
  BPCheckMenuItemOperationalDomainPropertyNotSpecified: PROPERTY_FIX('OperationalDomain', 'menu-item-display'),
  BPCheckMenuItemOperationalDomainPropertyUnexpected: PROPERTY_FIX('OperationalDomain', 'menu-item-display'),
  BPCheckMenuItemSubscriberAccessLevelPropertyNotSpecified: PROPERTY_FIX('SubscriberAccessLevel', 'menu-item-display'),
  BPCheckMenuItemSubscriberAccessLevelPropertyUnexpected: PROPERTY_FIX('SubscriberAccessLevel', 'menu-item-display'),
};

/**
 * The fix line for a moniker, or undefined. A menu-item finding names its kind in the
 * path (dynamics://MenuItemAction/...), so the objectType in the line follows it.
 */
export function bpFixFor(moniker: string | null | undefined, path?: string): string | undefined {
  if (!moniker) return undefined;
  const key = Object.keys(BP_MONIKER_FIXES).find(k => k.toLowerCase() === moniker.toLowerCase());
  if (!key) return undefined;
  const fix = BP_MONIKER_FIXES[key];
  const kind = /dynamics:\/\/MenuItem(Action|Output)\//i.exec(path ?? '')?.[1];
  return kind ? fix.replace('menu-item-display', `menu-item-${kind.toLowerCase()}`) : fix;
}
