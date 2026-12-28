/**
 * Parameter specs of the menu operations of d365fo_file modify that live in this folder.
 *
 * No runtime imports: this file is spliced into D365FO_FILE_OP_SPECS, which is read by
 * get_knowledge and prepare without loading the write path. tests/utils/layering.test.ts
 * holds it to that constraint.
 */

import type { D365FileOpSpec } from '../../../specs/d365foFileOpSpecs.js';

export const MENU_OP_SPECS = {
  'remove-menu-element': {
    required: ['menuElementName'],
    optional: ['parentMenuElement'],
    note:
      'objectType="menu" (a menu of your own model) or "menu-extension". Removes one element this file adds: a menu item, ' +
      "tile, menu reference, separator or an EMPTY submenu. menuElementName is the element's name; when no element has it, " +
      'the menu item an element opens. parentMenuElement (optional) = the submenu it must be under. Refused with nothing ' +
      'written: a submenu that still holds elements, here or from another extension (remove those first); an element of the ' +
      'base menu or of another extension (the reply names the file). To MOVE an item, remove it and add it again with ' +
      'add-menu-item-to-menu, both in one operations[].',
  },
} satisfies Record<string, D365FileOpSpec>;
