/**
 * Parameter specs of the security operations of d365fo_file modify.
 *
 * Kept apart from the operation code on purpose: d365foFileOpSpecs.ts splices
 * these into D365FO_FILE_OP_SPECS, and that table is read by get_knowledge and
 * prepare, which must not load the write path to answer. So this file has no
 * runtime imports (tests/utils/layering.test.ts holds it to that).
 */

import type { D365FileOpSpec } from '../../../specs/d365foFileOpSpecs.js';

export const SECURITY_OP_SPECS = {
  'add-entry-point': {
    required: ['entryPointObjectName', 'entryPointObjectType'],
    optional: ['entryPointName', 'accessLevel'],
    note:
      'objectType="security-privilege". Adds one <AxSecurityEntryPointReference> — the block that ' +
      'grants a menu item or service operation through this privilege. create takes only ONE entry ' +
      'point (properties.targetObject), so this is how a privilege gets a second: without it the only ' +
      'route was create(overwrite=true, xmlContent=...), i.e. hand-authored XML. ' +
      'entryPointObjectType is a CLOSED enum (MenuItemDisplay | MenuItemAction | MenuItemOutput | ' +
      'ServiceOperation | None) — an unknown value deserializes to nothing, so the privilege would ' +
      'build clean, pass BP and grant access to no object at all. ' +
      'entryPointName defaults to entryPointObjectName (they are equal in 910 of the 1036 shipped ' +
      'entry points). accessLevel is "view"/"read" (Read) or "maintain" (Correct+Create+Delete+Read+Update, plus Invoke on a ServiceOperation); ' +
      'it defaults to "view", so pass "maintain" explicitly for a maintain privilege. ' +
      'An entry point with that <Name> already there for the same object is left as it is, or its grant ' +
      'is changed when accessLevel is sent and differs; one for another object or type is refused.',
  },
  'remove-entry-point': {
    required: [],
    optional: ['entryPointName', 'entryPointObjectName', 'entryPointObjectType'],
    mutationOneOf: ['entryPointName', 'entryPointObjectName'],
    note:
      'objectType="security-privilege". Removes one <AxSecurityEntryPointReference> — the block that '
      + 'grants a menu item through this privilege. Identify it by entryPointName, or by '
      + 'entryPointObjectName (+ entryPointObjectType when the same object is referenced through two '
      + 'entry-point types). Two matches are REFUSED rather than resolved: removing the wrong entry '
      + 'point revokes access to a different object, builds clean, and only surfaces as a user losing '
      + 'a form. Removing the last one collapses <EntryPoints> to <EntryPoints />. '
      + 'A privilege left with no entry points and no data-entity permissions grants nothing — delete '
      + 'it with d365fo_file(action="delete") and drop its BP suppression entry.',
  },
  'add-data-entity-permission': {
    required: ['dataEntityName'],
    optional: ['accessLevel', 'entityMethods'],
    note:
      'objectType="security-privilege". Adds one <AxSecurityDataEntityPermission> block to ' +
      '<DataEntityPermissions>. create takes only ONE data entity (properties.dataEntity), so this is ' +
      'how a privilege gets a second; without it the only route was create(overwrite=true, xmlContent=…), ' +
      'i.e. hand-authored XML. ' +
      'accessLevel is "view"/"read" (Read only) or "maintain" (Correct+Create+Delete+Read+Update); ' +
      'anything else is refused. Defaults to "view", so pass "maintain" explicitly for a maintain privilege. ' +
      'entityMethods grants Invoke on methods of the entity (OData actions). On an entity already granted it adds ' +
      'only the methods not listed yet, so it is also how a privilege gets a method on an entity it has. ' +
      'Idempotent on the entity name and the method names (case-insensitive): an entity already there keeps its ' +
      'grant, which is changed only when accessLevel is sent and differs.',
  },
  'add-duty': {
    required: ['dutyName'],
    optional: [],
    note:
      'objectType="security-role" or "security-role-extension". Appends one <AxSecurityDutyReference> to ' +
      '<Duties>. To a STANDARD role, add through a security-role-extension ("<BaseRole>.<Prefix>Extension"). ' +
      'Idempotent, case-insensitively: a duty already listed is SKIPPED and reported. Checked against the ' +
      'symbol index: a name that exists only as a privilege is REFUSED (use add-privilege); an unknown name ' +
      'is WARNED about and still written, because it may come later in the same batch or not be indexed ' +
      'yet. On an extension, a duty the base role already references is warned about and still written.',
  },
  'remove-duty': {
    required: ['dutyName'],
    optional: [],
    note:
      'objectType="security-role" or "security-role-extension". Removes one <AxSecurityDutyReference>. A ' +
      'name that is not listed comes back with the list that is there; a name listed twice is REFUSED ' +
      'rather than guessed. Removing the last one collapses the list to <Duties />. An extension lists ' +
      'only what it adds: a duty of the base role cannot be removed through it.',
  },
  'add-privilege': {
    required: ['privilegeName'],
    optional: [],
    note:
      'objectType="security-role", "security-duty", "security-role-extension" or "security-duty-extension". ' +
      'Appends one <AxSecurityPrivilegeReference> to <Privileges>. To a STANDARD role or duty, add through ' +
      'its extension ("<Base>.<Prefix>Extension"). Idempotent, case-insensitively: a privilege already ' +
      'listed is SKIPPED and reported. Checked against the symbol index: a name that exists only as a duty ' +
      'is REFUSED (a role takes it through add-duty); an unknown name is WARNED about and still written, ' +
      'because it may come later in the same batch or not be indexed yet. On an extension, a privilege the ' +
      'base object already references is warned about and still written.',
  },
  'remove-privilege': {
    required: ['privilegeName'],
    optional: [],
    note:
      'objectType="security-role", "security-duty", "security-role-extension" or "security-duty-extension". ' +
      'Removes one <AxSecurityPrivilegeReference>. A name that is not listed comes back with the list that ' +
      'is there; a name listed twice is REFUSED rather than guessed. Removing the last one collapses the ' +
      'list to <Privileges />. An extension lists only what it adds: a privilege of the base object cannot ' +
      'be removed through it.',
  },
} satisfies Record<string, D365FileOpSpec>;
