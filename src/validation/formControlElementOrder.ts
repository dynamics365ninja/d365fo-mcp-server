/**
 * AxForm element-order check.
 *
 * AOT metadata XML is order-sensitive, and NOTHING says so when you get it wrong:
 * the metadata deserializer skips an element that arrives out of sequence and
 * carries on. The file keeps the text; the platform never sees it.
 *
 * How that presented (issue #979): the SimpleListDetails scaffold wrote
 *
 *     <Name>Overview</Name>
 *     <Type>Group</Type>
 *     <DataGroup>Overview</DataGroup>      ← both of these belong AFTER <Controls>
 *     <DataSource>MyTable</DataSource>
 *     <FormControlExtension i:nil="true" />
 *     <Controls> …two child controls… </Controls>
 *
 * and the C# bridge — reading through the same IMetadataProvider the compiler
 * uses — reported that group with NO children and the form with 14 controls
 * where the file held 16. Moving the two lines below `</Controls>` (the order
 * every shipped form uses) made all 16 appear. The reader had been telling the
 * truth the whole time; the writer was dropping controls on the floor.
 *
 * The canonical order per control type is not asserted here — it is mined from
 * shipped metadata by scripts/capture-form-element-order.ts. This module only
 * compares a document against that census.
 *
 * Deliberately text-based: every XML object model this repo parses with
 * (`explicitArray: false`, `mergeAttrs`) discards sibling order, which is the
 * one property being checked.
 */
import { createXmlTokenScanner } from '../utils/xmlScan.js';
import { parseNodes, type XmlNode } from '../utils/xmlNodeTree.js';
import {
  FORM_CONTROL_ELEMENT_ORDER,
  FORM_ELEMENT_ORDER_CONTROLS_SAMPLED,
} from './formControlElementOrder.generated.js';

export interface ElementOrderViolation {
  /** i:type of the control whose children are out of order. */
  controlType: string;
  /** `<Name>` of that control, or '(unnamed)'. */
  controlName: string;
  /** The element that appears too early. */
  element: string;
  /**
   * The element `element` must come BEFORE but was written AFTER, or `null` for
   * an `unknown` violation — one this control type carries nowhere in the census.
   *
   * The name reads as "the element this one belongs before". Getting the
   * DIRECTION right in the message matters more than it looks: the first version
   * said `<element> must come AFTER <beforeElement>`, which is the exact opposite
   * of the fix, and it shipped — the tests pinned the wrong string, so only
   * reading the live tool output caught it.
   */
  beforeElement: string | null;
  /**
   * `order`  — the element is ranked for this type but written too early.
   * `unknown`— the element was never seen on this type in 309,668 shipped controls,
   *            which in practice means the type does not have that property and
   *            the platform will ignore it. Reported separately because "never
   *            observed" is weaker evidence than "observed in the other order".
   *            Never reported for an EMPTY element (`<Items />`): it carries no
   *            value for the platform to ignore, and Microsoft ships some (#1093).
   */
  kind: 'order' | 'unknown';
  /** 1-based line of `element` in the document, for a clickable message. */
  line: number;
}

const ITYPE = /i:type="([^"]+)"/;

/**
 * Element names that carry a form control.
 *
 * A form writes `<AxFormControl i:type="…">`; a form EXTENSION writes
 * `<FormControl i:type="…">` inside an `<AxFormExtensionControl>` wrapper. Same
 * serialized type, same child-element order — and a checker that knew only the
 * first name was silently inert on every form extension, which is the failure
 * shape this whole line of work exists to stop.
 */
const CONTROL_ELEMENTS = new Set(['AxFormControl', 'FormControl']);

interface Child {
  name: string;
  index: number;
  /** No text and no child elements: `<Items />` or `<Items></Items>`. */
  empty: boolean;
}

interface Frame {
  tag: string;
  itype: string | null;
  /** Direct children, in document order, with the offset each was seen at. */
  children: Child[];
  /** This element's own entry in its parent's `children`, to record emptiness on close. */
  entry?: Child;
  /** Offset just past this element's opening tag, for reading its text. */
  contentStart: number;
  /** The control's own `<Name>` text, filled in when that child closes. */
  nameValue?: string;
}

/**
 * How many `<AxFormControl>` elements a form document actually contains.
 *
 * Uses the shared token scanner, so a control written inside an XML COMMENT (the
 * Workspace pattern template ships two such examples) is not counted as a real
 * one. Lives here rather than beside its first caller because the number is now
 * used to answer two different questions: what the scaffold wrote, and whether
 * the document disagrees with what the metadata provider can see.
 */
export function countFormControls(xml: string): number {
  const scanner = createXmlTokenScanner();
  let count = 0;
  let token: RegExpExecArray | null;
  while ((token = scanner.exec(xml)) !== null) {
    if (token[2] === 'AxFormControl') count++;
  }
  return count;
}

/**
 * The number of data sources the document declares, counted from the document like
 * {@link countFormControls}. The scaffold reported the length of the list it started from,
 * which has nothing to do with what a template wrote: "DataSources: 1" over a form that
 * held two.
 */
export function countFormDataSources(xml: string): number {
  const scanner = createXmlTokenScanner();
  let count = 0;
  let token: RegExpExecArray | null;
  while ((token = scanner.exec(xml)) !== null) {
    if (token[2] === 'AxFormDataSource') count++;
  }
  return count;
}

/**
 * Every place a form control writes a child element earlier than the canonical
 * order for its `i:type` allows.
 *
 * Only elements the census actually observed for that type are ranked; anything
 * else (a property no shipped form of that type carries, or an unknown control
 * type) is skipped rather than guessed at — the point is to catch a KNOWN
 * mis-ordering, never to invent one.
 *
 * Reports the first offending pair per element so one displaced line yields one
 * finding, not one per element it jumped over.
 */
export function findControlElementOrderViolations(xml: string): ElementOrderViolation[] {
  const violations: ElementOrderViolation[] = [];
  const stack: Frame[] = [];

  // Offset → line number, computed once for the offsets we actually report.
  const lineAt = (offset: number): number => {
    let line = 1;
    for (let i = 0; i < offset && i < xml.length; i++) if (xml.charCodeAt(i) === 10) line++;
    return line;
  };

  // The shared token scanner, so a control example written inside an XML COMMENT
  // (the Workspace template ships one) is skipped whole instead of opening a
  // frame that never closes — see src/utils/xmlScan.ts for why this repo does
  // not strip comments before matching.
  const scanner = createXmlTokenScanner();
  let m: RegExpExecArray | null;
  while ((m = scanner.exec(xml)) !== null) {
    const closing = m[1];
    const starting = m[2];
    const attrs = m[3] ?? '';
    const isSelfClosing = m[4] === '/';

    if (closing) {
      const top = stack[stack.length - 1];
      if (!top || top.tag !== closing) continue;
      stack.pop();
      if (top.entry) top.entry.empty = xml.slice(top.contentStart, m.index).trim() === '';
      const parent = stack[stack.length - 1];
      if (top.tag === 'Name' && parent && CONTROL_ELEMENTS.has(parent.tag) && parent.nameValue === undefined) {
        parent.nameValue = xml.slice(top.contentStart, m.index).trim();
      }
      if (CONTROL_ELEMENTS.has(top.tag) && top.itype) checkFrame(top, violations, lineAt);
      continue;
    }

    if (!starting) continue; // comment / CDATA / PI / doctype — consumed whole

    // Self-closing is empty for good; an open tag is decided when it closes.
    const entry: Child = { name: starting, index: m.index, empty: isSelfClosing };
    if (stack.length > 0) stack[stack.length - 1].children.push(entry);

    if (!isSelfClosing) {
      const itype = CONTROL_ELEMENTS.has(starting) ? (ITYPE.exec(attrs)?.[1] ?? null) : null;
      stack.push({ tag: starting, itype, children: [], contentStart: m.index + m[0].length, entry });
    }
  }

  return violations;
}

function checkFrame(
  frame: Frame,
  out: ElementOrderViolation[],
  lineAt: (offset: number) => number,
): void {
  const canonical = FORM_CONTROL_ELEMENT_ORDER[frame.itype!];
  if (!canonical) return;

  const rank = new Map<string, number>();
  canonical.forEach((el, i) => rank.set(el, i));

  const controlName = frame.nameValue || '(unnamed)';

  const seen: Array<{ name: string; rank: number; index: number }> = [];
  for (const child of frame.children) {
    const r = rank.get(child.name);
    if (r === undefined) {
      // An empty element carries nothing the platform could ignore. Microsoft's
      // own CustInvoiceJournal.ApplicationSuite_Extension writes `<Items />` on a
      // string control (#1093); reporting it would only be noise.
      if (child.empty) continue;
      out.push({
        controlType: frame.itype!,
        controlName,
        element: child.name,
        beforeElement: null,
        kind: 'unknown',
        line: lineAt(child.index),
      });
      continue;
    }
    // Report against the LAST already-seen element this one should have followed.
    for (let i = seen.length - 1; i >= 0; i--) {
      if (seen[i].rank > r) {
        out.push({
          controlType: frame.itype!,
          controlName,
          element: child.name,
          beforeElement: seen[i].name,
          kind: 'order',
          line: lineAt(child.index),
        });
        break;
      }
    }
    seen.push({ name: child.name, rank: r, index: child.index });
  }
}

/**
 * A one-line-per-finding message block for a tool response, or '' when clean.
 */
export function formatElementOrderViolations(violations: ElementOrderViolation[]): string {
  if (violations.length === 0) return '';
  return violations
    .map((v) =>
      v.kind === 'order'
        ? `🔴 [ORDER] ${v.controlType} "${v.controlName}" line ${v.line}: ` +
          `<${v.element}> is written after <${v.beforeElement}>, but must come BEFORE it — ` +
          `the metadata deserializer drops out-of-order elements silently.`
        : `🟠 [UNKNOWN] ${v.controlType} "${v.controlName}" line ${v.line}: ` +
          `<${v.element}> appears on no ${v.controlType} in shipped metadata — ` +
          `the type most likely has no such property, and the platform will ignore it.`,
    )
    .join('\n');
}

// ─── Auto-fix ────────────────────────────────────────────────────────────────

/**
 * Extract the line block of an XmlNode from `xml`: from the start of the line
 * the node's open tag sits on through the newline at the end of its close tag.
 * Mirrors `lineSpan` in formRestructure.ts.
 */
function lineSpanOf(xml: string, node: XmlNode): { from: number; to: number } {
  const lineStart = xml.lastIndexOf('\n', node.start - 1) + 1;
  const from = /^[ \t]*$/.test(xml.slice(lineStart, node.start)) ? lineStart : node.start;
  let to = node.end;
  while (to < xml.length && (xml[to] === ' ' || xml[to] === '\t')) to++;
  if (to < xml.length && xml[to] === '\n') to++;
  return { from, to };
}

/**
 * Reorder child elements of every AxFormControl / FormControl in the document
 * to match the canonical order mined from shipped metadata.
 *
 * Uses the offset-preserving tree from xmlNodeTree.ts. Processes controls from
 * deepest to shallowest so that inner fixes happen first. Gaps between siblings
 * (blank lines, whitespace) travel with the following sibling so total byte
 * counts within each node are always preserved, keeping outer offsets valid.
 *
 * Returns the fixed XML and the list of controls that were corrected. When the
 * document cannot be parsed the original XML is returned unchanged.
 */
export function autoFixControlElementOrder(xml: string): {
  xml: string;
  changed: boolean;
  details: Array<{ controlType: string; controlName: string }>;
} {
  // Normalise CRLF → LF before processing so offset arithmetic is consistent
  // regardless of the line-ending style of the source file. We restore on the
  // way out if the original used CRLF.
  const hasCrlf = xml.includes('\r\n');
  const normalised = hasCrlf ? xml.replace(/\r\n/g, '\n') : xml;

  const root = parseNodes(normalised);
  if (!root) return { xml, changed: false, details: [] };

  interface ControlFix {
    node: XmlNode;
    itype: string;
    controlName: string;
    depth: number;
  }

  const fixes: ControlFix[] = [];

  function walk(node: XmlNode, depth: number): void {
    for (const child of node.children) walk(child, depth + 1);

    if (node.name !== 'AxFormControl' && node.name !== 'FormControl') return;
    const openTag = normalised.slice(node.start, node.openEnd);
    const itypeMatch = /i:type="([^"]+)"/.exec(openTag);
    if (!itypeMatch) return;
    const itype = itypeMatch[1];
    const canonical = FORM_CONTROL_ELEMENT_ORDER[itype];
    if (!canonical || node.children.length < 2) return;

    const rank = new Map<string, number>();
    canonical.forEach((el, i) => rank.set(el, i));

    let prev = -1;
    let needsReorder = false;
    for (const child of node.children) {
      const r = rank.get(child.name) ?? Infinity;
      if (r < prev) { needsReorder = true; break; }
      prev = r;
    }
    if (!needsReorder) return;

    const nameNode = node.children.find(c => c.name === 'Name');
    const controlName = nameNode
      ? normalised.slice(nameNode.openEnd, nameNode.closeStart).trim()
      : '(unnamed)';
    fixes.push({ node, itype, controlName, depth });
  }

  walk(root, 0);
  if (fixes.length === 0) return { xml, changed: false, details: [] };

  // Deepest first; within same depth, later offset first so back-to-front
  // splicing keeps earlier positions valid.
  fixes.sort((a, b) => b.depth - a.depth || b.node.start - a.node.start);

  let result = normalised;
  const details: Array<{ controlType: string; controlName: string }> = [];

  for (const { node, itype, controlName } of fixes) {
    if (node.children.length === 0) continue;

    const canonical = FORM_CONTROL_ELEMENT_ORDER[itype];
    const rank = new Map<string, number>();
    canonical.forEach((el, i) => rank.set(el, i));

    // Sort children by canonical rank (stable — preserve original relative order
    // for elements with equal ranks, including unknowns that all get Infinity).
    const sortedChildren = [...node.children].sort((a, b) => {
      const ra = rank.get(a.name) ?? Infinity;
      const rb = rank.get(b.name) ?? Infinity;
      if (ra !== rb) return ra - rb;
      return a.start - b.start;
    });

    if (sortedChildren.every((c, i) => c === node.children[i])) continue;

    // Compute line spans for all children in document order.
    const spans = node.children.map(c => lineSpanOf(result, c));
    const firstSpan = spans[0];
    const lastSpan  = spans[spans.length - 1];

    // Build gap-aware blocks so blank lines / whitespace between siblings are
    // never discarded. Block 0 starts at firstSpan.from (prefix handles the
    // openEnd→firstSpan.from gap). Block i (i > 0) starts at spans[i-1].to,
    // capturing any inter-sibling whitespace as part of the following child.
    // Because every byte in [firstSpan.from, lastSpan.to] belongs to exactly
    // one block, the total byte count is preserved regardless of sort order.
    const blocks = node.children.map((_, i) => {
      const from = i === 0 ? firstSpan.from : spans[i - 1].to;
      return result.slice(from, spans[i].to);
    });

    const prefix = result.slice(node.openEnd, firstSpan.from);
    const suffix = result.slice(lastSpan.to, node.closeStart);

    const sortedBlocks = sortedChildren.map(child => blocks[node.children.indexOf(child)]);

    result =
      result.slice(0, node.openEnd) +
      prefix +
      sortedBlocks.join('') +
      suffix +
      result.slice(node.closeStart);

    details.push({ controlType: itype, controlName });
  }

  const finalXml = hasCrlf ? result.replace(/\n/g, '\r\n') : result;
  return { xml: finalXml, changed: finalXml !== xml, details };
}


/**
 * Gate a form write on element order.
 *
 * Mirrors `gateOnFormPatternErrors` deliberately, down to sharing
 * `FORM_PATTERN_ENFORCE`: both answer the same question — "is this document
 * structurally sound enough to write?" — and one bypass for form structural
 * enforcement is better than two.
 *
 * Only `kind: 'order'` blocks. That is the finding with a proven consequence:
 * the element is dropped, and #979 verified it against the live metadata
 * provider. `kind: 'unknown'` is weaker evidence by construction — "no shipped
 * control of this type carries this element" — so it warns and never refuses.
 *
 * The false-positive rate is measured, not assumed: over the whole shipped
 * corpus (10,676 AxForm/AxFormExtension files, 309,668 controls) this rule fires
 * three times, and each of the three is a file where Microsoft itself put an
 * element where the deserializer drops it. See
 * tests/validation/formControlElementOrder.test.ts.
 */
export function gateOnControlElementOrder(
  xmlContent: string,
  operationDescription: string,
  enforceEnabled: boolean,
): { blocked: { isError: true; content: Array<{ type: 'text'; text: string }> } | null; warningsText: string | null } {
  const violations = findControlElementOrderViolations(xmlContent);
  const dropped = violations.filter(v => v.kind === 'order');
  const unknown = violations.filter(v => v.kind === 'unknown');

  const warningsText = unknown.length > 0
    ? `⚠️ ${unknown.length} element(s) no shipped control of that type carries ` +
      `(the platform will ignore them):\n${formatElementOrderViolations(unknown)}`
    : null;

  if (dropped.length === 0) return { blocked: null, warningsText };

  if (!enforceEnabled) {
    const downgraded =
      `⚠️ FORM_PATTERN_ENFORCE is disabled — ${dropped.length} element(s) will be DROPPED by the ` +
      `metadata deserializer and are NOT blocking:\n${formatElementOrderViolations(dropped)}`;
    return { blocked: null, warningsText: warningsText ? `${downgraded}\n${warningsText}` : downgraded };
  }

  return {
    blocked: {
      isError: true,
      content: [{
        type: 'text',
        text:
          `⛔ ${operationDescription} blocked — ${dropped.length} element(s) are written out of the ` +
          `order shipped metadata uses, and the metadata deserializer DROPS those silently. ` +
          `The write would succeed and produce a file the compiler reads differently from what you sent.\n\n` +
          `${formatElementOrderViolations(dropped)}\n\n` +
          `The canonical sequence per control type is mined from ${FORM_ELEMENT_ORDER_CONTROLS_SAMPLED.toLocaleString('en-US')} ` +
          `shipped controls in src/validation/formControlElementOrder.generated.ts — e.g. on a group ` +
          `control, <DataGroup> and <DataSource> come AFTER </Controls>.\n` +
          `Fix the order and retry (or set FORM_PATTERN_ENFORCE=false to bypass).`,
      }],
    },
    warningsText,
  };
}
