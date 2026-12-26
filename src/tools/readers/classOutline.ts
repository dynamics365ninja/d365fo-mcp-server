/**
 * The outline get_object_info(include="xml") answers with for a large class: declaration,
 * and one line per method of its own with the signature, line range and size.
 *
 * Agents read whole classes to use one or two methods of them. Large ones were about a
 * quarter of such reads and well over half of their characters.
 */

/** A class file up to this many characters is returned whole. */
export const CLASS_OUTLINE_OVER = 10_000;

/** With fewer methods the outline saves little and only costs a second call. */
const MIN_METHODS = 3;
const MAX_DECLARATION = 3_000;
const MAX_SIGNATURE = 200;
/** A longer list of signatures is given as names only: some shipped classes have hundreds of methods. */
const MAX_SIGNATURE_LIST = 15_000;
/** As much as the reply had room for before there was an outline. */
const MAX_OUTLINE = 40_000;

const METHOD =
  /<Method>\s*<Name>([^<]*)<\/Name>\s*(?:<Source>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/Source>)?[\s\S]*?<\/Method>/g;
const DECLARATION = /<Declaration>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/Declaration>/;

/** What stands before the body, without comments, on one line. */
function signatureOf(source: string, name: string): string {
  const code = source.replace(/^\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*/, '');
  const head = code
    .split(/^\s*\{/m)[0]
    .replace(/\s+/g, ' ')
    .trim();
  if (!head.toLowerCase().includes(name.toLowerCase())) return name;
  return head.length > MAX_SIGNATURE ? `${head.slice(0, MAX_SIGNATURE)}…` : head;
}

/** The outline of an AxClass file, or null when the file should be returned as it is. */
export function classOutline(content: string, fileLine: string, objectName: string): string | null {
  if (content.length <= CLASS_OUTLINE_OVER || !/<AxClass[\s>]/.test(content.slice(0, 500))) return null;

  // Line numbers in file order: each lookup counts on from the one before.
  let counted = 0;
  let line = 1;
  const lineAt = (offset: number): number => {
    for (; counted < offset; counted++) if (content.charCodeAt(counted) === 10) line++;
    return line;
  };

  const declaration = DECLARATION.exec(content);
  // The declaration goes first: its comments may hold text that looks like a method element.
  const declarationEnd = declaration ? declaration.index + declaration[0].length : 0;
  const declarationLines = declaration ? `${lineAt(declaration.index)}-${lineAt(declarationEnd)}` : '';

  const methods: string[] = [];
  const names: string[] = [];
  METHOD.lastIndex = declarationEnd;
  for (let m = METHOD.exec(content); m; m = METHOD.exec(content)) {
    const lines = `${lineAt(m.index)}-${lineAt(m.index + m[0].length)}`;
    methods.push(`- \`${signatureOf(m[2] ?? m[3] ?? '', m[1])}\` · lines ${lines} · ${m[0].length} chars`);
    names.push(`${m[1]} ${lines}`);
  }
  if (methods.length < MIN_METHODS) return null;

  const code = (declaration?.[1] ?? declaration?.[2] ?? '').trim();
  const shown =
    code.length > MAX_DECLARATION
      ? `${code.slice(0, MAX_DECLARATION)}\n// … cut: read lines ${declarationLines}`
      : code;
  const signatures = methods.join('\n');
  const list = signatures.length <= MAX_SIGNATURE_LIST ? signatures : `Name and lines:\n${names.join(' · ')}`;
  const text =
    `# class ${objectName} — outline, not the whole file\n\n` +
    `${fileLine}\n` +
    `**Size:** ${content.length} chars, ${lineAt(content.length)} lines\n\n` +
    `> Large class: read only the methods you need, several in one call: ` +
    `objects:[{"objectType":"class","objectName":"${objectName}","options":{"method":"…","include":"source"}}, …]. ` +
    `Exact XML of a part: options={"include":"xml","startLine":…,"endLine":…}. ` +
    `Whole file: options={"include":"xml","full":true}.\n\n` +
    (code ? `## Declaration (lines ${declarationLines})\n\n\`\`\`xpp\n${shown}\n\`\`\`\n\n` : '') +
    `## Methods of this class (${methods.length}, inherited ones not listed)\n\n${list}`;
  return text.length <= MAX_OUTLINE
    ? text
    : `${text.slice(0, MAX_OUTLINE)}…\n\n> ✂️ Cut at ${MAX_OUTLINE} chars. Find a method with options={"members":"names","prefix":"…"}.`;
}
