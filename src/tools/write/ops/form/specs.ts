/**
 * Parameter specs of the form control operations of d365fo_file modify.
 *
 * Kept apart from the operation code on purpose: d365foFileOpSpecs.ts splices
 * these into D365FO_FILE_OP_SPECS, and that table is read by get_knowledge and
 * prepare, which must not load the write path to answer. So this file has no
 * runtime imports (tests/utils/layering.test.ts holds it to that).
 */

import type { D365FileOpSpec } from '../../../specs/d365foFileOpSpecs.js';

export const FORM_OP_SPECS = {
  'add-control': {
    required: ['controlName', 'parentControl'],
    optional: [
      'controlDataSource', 'controlDataField', 'controlType', 'controlLabel',
      'positionType', 'previousSibling', 'baseFormName',
      'controlPattern', 'controlPatternVersion', 'controlChildren',
    ],
    note: 'objectType="form": parentControl="Design" adds the control at the TOP LEVEL of the '
      + 'form design — use it for the first control on a form whose design is still empty. '
      + 'Otherwise pass the exact name of an existing container (Tab, TabPage, Group, Grid). '
      + 'objectType="form-extension": parentControl may name a base-form container OR a container '
      + 'the extension itself defines — the writer picks the right XML shape from which it is, so '
      + 'just pass the name. Under a BASE-FORM parent bound to a table field group via <DataGroup>, a '
      + 'field that group lists is REFUSED: the compiler generates the group\'s members, so an explicit '
      + 'control collides — adding the field to the group is all it takes. A field outside the group is '
      + 'written (still refused when the membership cannot be read). On an EXTENSION-OWNED <DataGroup> '
      + 'parent the control IS written, with a warning: '
      + 'nothing tops that group up, so the explicit control is what puts the field on the form, and '
      + 'the field group entry is needed as well so a later designer Refresh does not discard it. '
      + 'previousSibling / positionType (Begin, End) place the control: on objectType="form" and under an '
      + 'extension-defined parent by its order among the children of the parent, under a base-form parent as '
      + '<PositionType>AfterItem</PositionType> + <PreviousSibling>. On a control the file ALREADY defines, '
      + 'add-control with previousSibling or positionType MOVES it there (same parent only; to change parent, '
      + 'move-control) — the way to put a field next to another after creating it. '
      + 'Without controlType, a surrogate foreign key (an Int64 field whose EDT derives from RefRecId, related '
      + 'to RecId of a table that has a replacement key, e.g. SalesTable.WorkerSalesTaker) gets a reference group '
      + 'bound by ReferenceField, the control the form designer adds; pass controlType="Int64" for a plain one. '
      + 'Set a reference group\'s ReplacementFieldGroup afterwards with modify-property. '
      + 'NEW TAB PAGE with a group and a bound field, with explicit names, in one call (form-extension): '
      + 'parentControl = the Tab control (base form or extension), controlType="TabPage", controlName="<Prefix>FooTab", '
      + 'controlLabel="@MyModel:Foo", controlChildren=[{controlName:"<Prefix>FooGroup", controlType:"Group", '
      + 'controlChildren:[{controlName:"<Prefix>FooField", controlDataSource:"PurchTable", controlDataField:"<Prefix>Foo"}]}]. '
      + 'The same structure can be built step by step in one operations[] batch: the TabPage first, then add-control '
      + 'with parentControl set to the name of the page, then the field with parentControl set to the name of the group. '
      + 'A TabPage is written as an AxFormExtensionControl envelope around an AxFormTabPageControl (Pattern '
      + 'FieldsFieldGroups, PatternVersion 1.1 unless controlPattern says otherwise) whose nested <Controls> hold the '
      + 'group and the field, the shape Visual Studio saves. A Tab holds only TabPages; a TabPage goes only into a Tab. '
      + 'NAMES: always pass an explicit controlName. The designer defaults (FormTabPageControl1, FormGroupControl1) '
      + 'say nothing about the control and are flagged. The AxFormExtensionControl wrapper is named "<controlName>Extension" '
      + '(numbered when taken), the same on every run; rename-control changes names later. '
      + 'A BASE-FORM parent is refused only when that parent control (or an ancestor) itself carries <DataGroup> '
      + 'in the base form XML. A group that is merely NAMED like a table field group is fine.',
  },
  'rename-control': {
    required: ['controlName', 'newControlName'],
    optional: [],
    note:
      'objectType="form-extension". Renames a control THE EXTENSION defines: its <Name>, its wrapper ' +
      '<AxFormExtensionControl> name (when that is the generated "<control>Extension" or FormExtensionControl<random> ' +
      'kind; a hand-chosen wrapper name is kept) and every <Parent> / <PreviousSibling> in the same extension that ' +
      'points at it. A control of the BASE form cannot be renamed from an extension, and a new name the base form ' +
      'already uses is refused. Other occurrences left in the extension file are counted, as is AutoDeclaration=Yes; ' +
      'X++ in other objects (formControlStr / element.<name> in CoC classes) is NOT searched or rewritten: check it ' +
      'with find_references. ' +
      'Idempotent: a second run, finding only the new name, changes nothing. This is the operation that ' +
      'modify-property on a control Name points to.',
  },
  'remove-control': {
    required: ['controlName'],
    optional: ['removeSeparator'],
    note:
      'objectType="form" or "form-extension". Removes the control WHEREVER it sits in the design — '
      + 'controls nest (ActionPane → ButtonGroup → Button), so no parentControl is needed. '
      + 'On a form-extension the whole <AxFormExtensionControl> envelope goes, not just its '
      + '<FormControl>: an envelope without its control is a <Parent> reference to nothing. '
      + 'A control the form SHOWS but does not DEFINE belongs to the base form and is reported as '
      + 'not found — a form extension cannot delete a base control, only hide it '
      + '(modify-property Visible=No on a control extension). Emptying a <Controls> collection '
      + 'collapses it to <Controls />, the spelling the serializer uses.',
  },
  'move-control': {
    required: ['controlName'],
    optional: ['parentControl', 'previousSibling', 'positionType'],
    note:
      'objectType="form" (a form of your own model). Moves an existing control, with everything under it, ' +
      'to parentControl (a Group/Tab/TabPage/Grid/… that has <Controls>; omitted or "Design" = the design ' +
      'itself) — after previousSibling, or positionType "Begin"/"End" (default End). The control\'s XML is ' +
      'kept byte for byte, only re-indented. A move into the control\'s own subtree, or into a control ' +
      'with no <Controls>, or a non-TabPage into a Tab, is refused; a control already there is skipped. To convert a form to a pattern: ' +
      'wrap-controls builds the containers, move-control fills them, modify-property sets the design\'s ' +
      'Pattern and PatternVersion (both, in one operations[] call).',
  },
  'wrap-controls': {
    required: ['controlNames', 'containerName'],
    optional: ['containerType', 'containerPattern', 'containerPatternVersion', 'containerCaption', 'containerStyle'],
    note:
      'objectType="form". Puts existing controls (controlNames, all children of ONE parent) into a NEW ' +
      'container where the first of them was, in their current order. containerType Group (default), ' +
      'TabPage or Tab (a Tab holds TabPages only). containerPattern (e.g. FieldsFieldGroups, ToolbarList) ' +
      'gets containerPatternVersion, default the newest the pattern catalogue knows. containerCaption (label ' +
      'id), containerStyle (e.g. FastTabs on a Tab). Written in shipped element order (Pattern before ' +
      '<Controls>, Caption and Style after it); a property the type never carries (Caption on a Tab) is ' +
      'refused. FastTabs: wrap each group in a TabPage, then the pages in a Tab with containerStyle=FastTabs.',
  },
  'add-part': {
    required: ['partName'],
    optional: [
      'menuItemName', 'dataSource', 'dataSourceRelation', 'isLinked', 'runMode', 'partLocation',
      'previousSibling', 'positionType',
    ],
    note:
      'objectType="form" or "form-extension". Adds a part (FactBox, info part or form part) to the form\'s ' +
      '<Parts>, the list the designer shows under Parts. partName is the <Name>; menuItemName is the DISPLAY ' +
      'menu item that opens the part and defaults to partName (a part is opened through a menu item, never ' +
      'named directly). dataSource: the form data source the part follows, dataSourceRelation: the relation ' +
      'to use when there is more than one (e.g. "CustTable.DirPartyTable_FK"). isLinked Yes/No/Auto, runMode ' +
      'Remote/Local, partLocation Auto/PreviewPane: values equal to the default (Auto, Local, Auto) are not ' +
      'written. Placement: previousSibling (a part already listed) or positionType Begin/End, default End. On ' +
      'a form-extension the part is written as <AxFormExtensionPartReference> with PositionType and ' +
      'PreviousSibling, which name a part of the BASE form. On a form, a data source the form does not have, ' +
      'or a previousSibling that is not a part of it, is refused. Idempotent on partName with the same menu ' +
      'item; the same name with another menu item is refused. The menu item is checked in the symbol index: ' +
      'one that is only an action or output menu item is refused, an unknown name is written with a warning.',
  },
  'remove-part': {
    required: ['partName'],
    optional: [],
    note:
      'objectType="form" or "form-extension". Removes the part reference named partName from <Parts>, the ' +
      'counterpart of add-part. The menu item it opened is left alone. On a form-extension only the parts the ' +
      'extension adds can be removed: a part of the base form is refused. A partName that is not there is ' +
      'refused with the parts that are. A <Parts> left empty is written as <Parts />.',
  },
} satisfies Record<string, D365FileOpSpec>;
