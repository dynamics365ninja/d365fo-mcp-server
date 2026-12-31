/**
 * Extension classes and event handlers that do not compile. Messages read from xppc
 * 7.0.8358.21; no file shipped with 10.0.50 has any of these shapes.
 *
 *   EXT002  what an [ExtensionOf] class cannot have: a base class, an interface, a protected
 *           field, a delegate, a constructor with parameters, or any field on a table, view,
 *           map or data entity
 *   COC007  `next` with another method name, or with fewer arguments than the wrapper has
 *   EVT004  a handler that is not public static (void), has the wrong parameters, or whose
 *           attribute names its target with a string or with the wrong intrinsic
 */
import { type XppClass, type XppMembers, type XppMethod, closingBracketOf, methodsWithOwner, splitTopLevel } from '../../utils/xppMembers.js';
import type { Report } from './memberShapeRules.js';

const EXTENSION_OF = /\bExtensionOf\s*\(\s*(\w+)\s*\(/i;
/** Targets whose extension can hold state; for the rest the compiler rejects static and const fields as well. */
const WITH_STATE = /^(?:class|form|formdatasource|formdatafield|formcontrol)str$/i;

function checkExtensionClass(cls: XppClass, report: Report): void {
  const target = EXTENSION_OF.exec(cls.attributes)?.[1];
  if (!target) return;
  const inherits = /\b(extends|implements)\b/i.exec(cls.tail);
  if (inherits) {
    report('EXT002', cls.offset, `An extension class has no "${inherits[1]}": it adds to the class it extends. ` +
      'Put shared code in a class of its own and call it from the extension.');
  }
  for (const field of cls.fields) {
    if (/^using\b/i.test(field.text)) continue;
    if (!WITH_STATE.test(target)) {
      report('EXT002', field.offset, `An extension of a ${target.replace(/str$/i, '')} cannot have fields, not even static or const ones: ` +
        'the compiler allows them only on classes and forms. Add a table field with a table extension, or keep the value in a class of its own.');
      break;
    }
    if (/^(?:\w+\s+)*?protected\b/i.test(field.text)) {
      report('EXT002', field.offset, 'A field of an extension class can be private, internal or public, but not protected: make it private.');
      break;
    }
  }
  for (const method of cls.methods) {
    if (method.modifiers.includes('delegate')) {
      report('EXT002', method.offset, `An extension class cannot declare the delegate ${method.name}(): declare it in a class of your own.`);
    } else if (method.name.toLowerCase() === 'new' && method.params?.length) {
      report('EXT002', method.offset, 'The new() of an extension class takes no parameters: it creates the extension, not the extended class. ' +
        'Set the state from a method that you wrap or add.');
    } else if (method.modifiers.includes('protected') && !/\bnext\b|#/i.test(method.body)) {
      report('EXT002', method.offset, `A protected method in an extension class only makes sense when it wraps one: call next ${method.name}(…), ` +
        `or make ${method.name}() private or public.`, 'warning');
    }
  }
}

function checkNextCall(method: XppMethod, report: Report): void {
  if (!method.params) return;
  for (const m of method.body.matchAll(/(?<![\w.:])next\s+([A-Za-z_]\w*)\s*(\()/gi)) {
    const at = method.bodyOffset + 1 + m.index;
    if (m[1].toLowerCase() !== method.name.toLowerCase()) {
      report('COC007', at, `next must call the method it is in: write "next ${method.name}(…)". To call another method, call it without next.`);
      continue;
    }
    const open = m.index + m[0].length - 1;
    const close = closingBracketOf(method.body, open);
    if (close < 0) continue;
    const passed = splitTopLevel(method.body.slice(open + 1, close)).length;
    if (passed < method.params.length) {
      report('COC007', at, `next ${method.name}() passes ${passed} of ${method.params.length} parameters. The compiler wants all of them, ` +
        `the optional ones too: next ${method.name}(${method.params.map(p => p.name).join(', ')}).`);
    }
  }
}

interface HandlerKind {
  attribute: RegExp;
  /** Parameter types the compiler insists on; null when they depend on the target. */
  params: [string, string] | null;
  /** The intrinsic that names the target, for the message. */
  intrinsic: string;
  mustBeVoid: boolean;
}

const HANDLERS: HandlerKind[] = [
  { attribute: /\bDataEventHandler(?:Attribute)?\s*(\()/i, params: ['Common', 'DataEventArgs'],
    intrinsic: 'tableStr(…)', mustBeVoid: true },
  { attribute: /\bFormEventHandler(?:Attribute)?\s*(\()/i, params: ['xFormRun', 'FormEventArgs'],
    intrinsic: 'formStr(…)', mustBeVoid: true },
  { attribute: /\bFormDataSourceEventHandler(?:Attribute)?\s*(\()/i, params: ['FormDataSource', 'FormDataSourceEventArgs'],
    intrinsic: 'formDataSourceStr(…)', mustBeVoid: true },
  { attribute: /\bFormControlEventHandler(?:Attribute)?\s*(\()/i, params: ['FormControl', 'FormControlEventArgs'],
    intrinsic: 'formControlStr(…)', mustBeVoid: true },
  { attribute: /\bFormDataFieldEventHandler(?:Attribute)?\s*(\()/i, params: ['FormDataObject', 'FormDataFieldEventArgs'],
    intrinsic: 'formDataFieldStr(…)', mustBeVoid: true },
  { attribute: /\bSubscribesTo(?:Attribute)?\s*(\()/i, params: null,
    intrinsic: 'classStr(…)', mustBeVoid: true },
  { attribute: /\b(?:Pre|Post)HandlerFor(?:Attribute)?\s*(\()/i, params: null,
    intrinsic: 'classStr(…)', mustBeVoid: false },
];

function checkHandler(method: XppMethod, owner: XppClass | undefined, report: Report): void {
  if (!method.attributes) return;
  for (const kind of HANDLERS) {
    const m = kind.attribute.exec(method.attributes);
    if (!m) continue;
    const name = m[0].replace(/\s*\($/, '');
    const open = m.index + m[0].length - 1;
    const close = closingBracketOf(method.attributes, open);
    if (close < 0) return;
    const args = splitTopLevel(method.attributes.slice(open + 1, close));
    const at = method.attributesOffset + m.index;

    if (args[0] && /^["']/.test(args[0])) {
      report('EVT004', at, `[${name}] names its target with ${kind.intrinsic}, not with a string: the compiler checks that it exists.`);
      return;
    }
    const second = args[1] ?? '';
    if (/^["']/.test(second)) {
      report('EVT004', at, `[${name}] names the ${/^Subscribes/i.test(name) ? 'delegate with delegateStr(…)' : 'method with methodStr(…) or staticMethodStr(…)'}, not with a string.`);
      return;
    }
    if (/^Subscribes/i.test(name) && /^(?:static)?(?:method|tablemethod|formmethod|tablestaticmethod)str\s*\(/i.test(second)) {
      report('EVT004', at, '[SubscribesTo] binds a delegate: use delegateStr(…). For a method use [PreHandlerFor] or [PostHandlerFor].');
      return;
    }
    if (/^P(?:re|ost)/i.test(name) && /^(?:static)?delegatestr\s*\(/i.test(second)) {
      report('EVT004', at, `[${name}] binds a method. For a delegate use [SubscribesTo(…, delegateStr(…))].`);
      return;
    }
    const missing = [
      // internal compiles, and shipped handlers use it.
      ...(method.modifiers.some(w => w === 'private' || w === 'protected') ? ['public'] : []),
      // An extension of a form may handle its events in instance methods; 200 shipped handlers do.
      ...(method.modifiers.includes('static') || !owner || EXTENSION_OF.test(owner.attributes) ? [] : ['static']),
      ...(kind.mustBeVoid && method.returnType && !/^void$/i.test(method.returnType) ? ['void'] : []),
    ];
    if (missing.length) {
      report('EVT004', method.offset, `The handler ${method.name}() must be ${missing.join(' and ')}: "public static void ${method.name}(…)". ` +
        'The runtime calls it without an object.');
      return;
    }
    if (kind.params && method.params) {
      const types = method.params.map(p => p.type.toLowerCase());
      const [first, last] = kind.params;
      if (types.length !== 2 || types[0] !== first.toLowerCase() || types[1] !== last.toLowerCase()) {
        report('EVT004', method.offset, `[${name}] needs exactly (${first} _sender, ${last} _e). Assign the sender to a variable of the ` +
          'specific type inside the handler; a specific type in the header does not compile.');
      }
    }
    return;
  }
}

export function checkExtensionShapes(members: XppMembers, report: Report): void {
  for (const cls of members.classes) checkExtensionClass(cls, report);
  for (const { method, owner } of methodsWithOwner(members)) {
    checkNextCall(method, report);
    checkHandler(method, owner, report);
  }
}
