/**
 * AxSkill: a built-in business skill the Dynamics 365 ERP MCP server serves to agents
 * (Microsoft Learn: "Create built-in business skills").
 *
 * A skill is two things on disk, both in the model's AxSkill folder:
 *
 *   AxSkill\<Name>.xml            the element: Name, Instructions, optional FeatureClass
 *   AxSkill\<Name>\SKILL.md       the instructions, YAML front matter + Markdown body
 *   AxSkill\<Name>\<relativePath> optional resources the element lists
 *
 * Shapes are taken from the 55 AxSkill files shipped in PackagesLocalDirectory
 * (platform 10.0.2919) and the bridge's roundTripXml:
 *   - the root is in the Metadata.V1 namespace. A V2 root is refused by the reader.
 *   - children in this order: Name, Instructions, IsObsolete, Tags, Visibility,
 *     Resources, FeatureClass. An element out of order is dropped without a word
 *     (Instructions after Visibility read back as absent).
 *   - Instructions is the path of SKILL.md from the packages root:
 *     <Package>\<Model>\AxSkill\<Name>\SKILL.md.
 *   - an AxSkillResource keeps only RelativePath, in the root namespace.
 *   - FeatureClass names a class implementing IFeature (every shipped one extends
 *     Flight). The platform skips the skill while that feature is off.
 *   - SKILL.md is UTF-8 without a BOM, CRLF line ends, front matter first.
 *
 * The SKILL.md checks mirror the platform's own (ApplicationFoundation
 * McpBusinessSkillParser and McpBusinessSkill.isValidName/isValidVersion and the
 * field sizes of McpBusinessSkill), so a skill this tool writes is one the skill
 * sync accepts, not one that fails on the environment after a deployment.
 */
import * as path from 'path';
import { escapeXml } from '../../utils/xmlEscape.js';

/** McpBusinessSkill.Name: StringSize 64. */
export const SKILL_NAME_MAX = 64;
/** McpBusinessSkill.Description: StringSize 1000. */
export const SKILL_DESCRIPTION_MAX = 1000;

/** The `properties` keys the skill create reads. */
const KNOWN_KEYS = new Set(['instructions', 'instructionsFile', 'featureClass', 'resources']);

export interface SkillFrontMatter {
  /** False when the text does not open with `---` or the block is never closed. */
  hasFrontMatter: boolean;
  name: string;
  description: string;
  version: string;
  author: string;
  /** The `fno-is-listed` value as written, '' when absent. */
  listed: string;
}

export interface SkillResourceInput {
  relativePath: string;
  content: string;
}

/** Strip one pair of matching quotes, as McpBusinessSkillParser.parseScalar does. */
function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) {
    const inner = v.slice(1, -1);
    return v[0] === "'" ? inner.replace(/''/g, "'") : inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  // An unquoted scalar ends at a comment.
  const hash = v.search(/\s#/);
  return (hash >= 0 ? v.slice(0, hash) : v).trim();
}

/**
 * Read the front matter the way the platform does: `---` on the first line, keys at the
 * root indentation, `metadata:` children one level in, `|` block scalars, closed by a
 * `---` line. Only what the skill sync reads is returned.
 */
export function parseSkillFrontMatter(markdown: string): SkillFrontMatter {
  const empty: SkillFrontMatter = { hasFrontMatter: false, name: '', description: '', version: '', author: '', listed: '' };
  const text = markdown.replace(/^\uFEFF/, '');
  if (!text.startsWith('---')) return empty;
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return empty;

  const root = new Map<string, string>();
  const metadata = new Map<string, string>();
  let rootIndent = -1;
  let metadataIndent = -1;
  let inMetadata = false;
  let closed = false;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line === '---') { closed = true; break; }
    const trimmed = line.trimStart();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const indent = line.length - trimmed.length;
    if (rootIndent < 0) rootIndent = indent;
    const key = line.slice(0, colon).trim();
    let value = line.slice(colon + 1).trim();
    const isMapping = value === '' || value.startsWith('#');
    if (/^\|[-+0-9]*\s*(#.*)?$/.test(value)) {
      // Block scalar: the more-indented lines that follow, joined with \n.
      const block: string[] = [];
      let blockIndent = -1;
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (next === '---') break;
        const nextTrim = next.trimStart();
        const nextIndent = next.length - nextTrim.length;
        if (nextTrim) {
          if (blockIndent < 0) {
            if (nextIndent <= indent) break;
            blockIndent = nextIndent;
          } else if (nextIndent < blockIndent) break;
        }
        block.push(nextTrim ? next.slice(blockIndent) : '');
        i++;
      }
      value = block.join('\n').replace(/\n+$/, '');
    } else {
      value = unquote(value);
    }
    if (indent === rootIndent) {
      root.set(key, value);
      inMetadata = key === 'metadata' && isMapping;
      metadataIndent = -1;
    } else if (inMetadata && indent > rootIndent) {
      if (metadataIndent < 0) metadataIndent = indent;
      if (indent === metadataIndent) metadata.set(key, value);
    }
  }
  if (!closed) return empty;
  return {
    hasFrontMatter: true,
    name: root.get('name') ?? '',
    description: root.get('description') ?? '',
    version: metadata.get('version') ?? '',
    author: metadata.get('author') ?? '',
    listed: root.get('fno-is-listed') ?? '',
  };
}

/** McpBusinessSkill.isValidName: lowercase letters, digits and hyphens, no hyphen at either end. */
export function isValidSkillName(name: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name) && name.length <= SKILL_NAME_MAX;
}

/** McpBusinessSkill.isValidVersion: MAJOR.MINOR.PATCH without leading zeros. */
export function isValidSkillVersion(version: string): boolean {
  return /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(version);
}

/** Every reason the skill sync would refuse or mangle this SKILL.md. Empty when it is fine. */
export function skillInstructionProblems(markdown: string): string[] {
  if (!markdown || !markdown.trim()) return ['instructions is empty: pass the whole SKILL.md text, front matter first.'];
  const fm = parseSkillFrontMatter(markdown);
  if (!fm.hasFrontMatter) {
    return ['SKILL.md has no front matter: it must open with a `---` line and close the block with another ' +
      '`---` line. Without it the platform reads the whole file as the body and the skill has no name.'];
  }
  const problems: string[] = [];
  if (!fm.name) problems.push('front matter has no `name`.');
  else if (!isValidSkillName(fm.name)) {
    problems.push(`front matter name "${fm.name}" is invalid: lowercase letters, digits and hyphens only, ` +
      `no hyphen at the start or end, at most ${SKILL_NAME_MAX} characters (McpBusinessSkill.isValidName).`);
  }
  if (!fm.description.trim()) problems.push('front matter has no `description`: agents pick a skill by it.');
  else if (fm.description.length > SKILL_DESCRIPTION_MAX) {
    problems.push(`front matter description is ${fm.description.length} characters, the limit is ` +
      `${SKILL_DESCRIPTION_MAX} (McpBusinessSkill.Description).`);
  }
  if (fm.version && !isValidSkillVersion(fm.version)) {
    problems.push(`metadata.version "${fm.version}" is not MAJOR.MINOR.PATCH (McpBusinessSkill.isValidVersion).`);
  }
  if (fm.listed && !/^(true|false)$/i.test(fm.listed)) {
    problems.push(`fno-is-listed is "${fm.listed}": write true or false.`);
  }
  return problems;
}

/**
 * A resource path the element can list: relative, inside the skill folder, not SKILL.md
 * itself. Returns the path with forward slashes, or a problem.
 */
export function normalizeSkillResourcePath(relativePath: unknown): { path?: string; problem?: string } {
  if (typeof relativePath !== 'string' || !relativePath.trim()) return { problem: 'a resource has no relativePath.' };
  const p = relativePath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (/^[A-Za-z]:/.test(p) || p.startsWith('/')) return { problem: `resource "${relativePath}" is absolute: give a path inside the skill folder.` };
  if (p.split('/').some(seg => seg === '..' || seg === '')) {
    return { problem: `resource "${relativePath}" leaves the skill folder or has an empty segment.` };
  }
  if (p.toLowerCase() === 'skill.md') return { problem: 'SKILL.md is the instructions, not a resource.' };
  return { path: p };
}

/** CRLF line ends, no BOM, as every shipped SKILL.md. */
export function toSkillFileText(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
}

/** `<Package>\<Model>\AxSkill\<Name>\SKILL.md`, from the packages root and the AxSkill folder. */
export function skillInstructionsPath(basePath: string, modelPath: string, objectName: string): string {
  // Packages paths are Windows paths: path.win32 keeps a drive-letter root absolute on any host.
  const rel = path.win32.relative(basePath, modelPath);
  return `${rel}\\${objectName}\\SKILL.md`;
}

/** The folder that holds SKILL.md and the resources: the XML path without `.xml`. */
export function skillContentDir(xmlPath: string): string {
  return xmlPath.replace(/\.xml$/i, '');
}

/** True when the file is an element of an AxSkill folder. */
export function isSkillElementPath(filePath: string): boolean {
  return /[\\/]AxSkill[\\/][^\\/]+\.xml$/i.test(filePath);
}

export function buildAxSkillXml(name: string, properties?: Record<string, any>): string {
  const instructions = String(properties?.instructionsPath ?? '').trim();
  const featureClass = typeof properties?.featureClass === 'string' ? properties.featureClass.trim() : '';
  const resources: string[] = Array.isArray(properties?.resourcePaths) ? properties!.resourcePaths : [];
  const resourceXml = resources.length
    ? `\t<Resources>\n${resources.map(r =>
      `\t\t<AxSkillResource>\n\t\t\t<RelativePath>${escapeXml(r)}</RelativePath>\n\t\t</AxSkillResource>\n`).join('')}\t</Resources>\n`
    : '';
  return `<?xml version="1.0" encoding="utf-8"?>
<AxSkill xmlns="Microsoft.Dynamics.AX.Metadata.V1" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${name}</Name>
${instructions ? `\t<Instructions>${escapeXml(instructions)}</Instructions>\n` : ''}${resourceXml}${
    featureClass ? `\t<FeatureClass>${escapeXml(featureClass)}</FeatureClass>\n` : ''}</AxSkill>
`;
}

/** The `properties` keys the skill create did not read. */
export function findIgnoredSkillProperties(properties?: Record<string, any>): string[] {
  if (!properties || typeof properties !== 'object') return [];
  return Object.keys(properties).filter(k => !KNOWN_KEYS.has(k) && k !== 'instructionsPath' && k !== 'resourcePaths');
}

export interface PreparedSkill {
  /** Refusal text; nothing may be written when set. */
  error?: string;
  /** SKILL.md text as it will be written (CRLF). */
  instructions?: string;
  resources?: Array<{ path: string; content: string }>;
  frontMatter?: SkillFrontMatter;
}

/**
 * Read and check what the caller passed. `readFile` reads `instructionsFile` (an
 * absolute path to a Markdown file) so a long SKILL.md need not travel inside the call.
 */
export async function prepareSkill(
  properties: Record<string, any> | undefined,
  readFile: (p: string) => Promise<string>,
): Promise<PreparedSkill> {
  let text: string | undefined = typeof properties?.instructions === 'string' ? properties.instructions : undefined;
  const file = typeof properties?.instructionsFile === 'string' ? properties.instructionsFile.trim() : '';
  if (text && file) return { error: 'Pass instructions OR instructionsFile, not both.' };
  if (!text && file) {
    if (!path.win32.isAbsolute(file) && !path.posix.isAbsolute(file)) return { error: `instructionsFile must be an absolute path: ${file}` };
    try {
      text = await readFile(file);
    } catch (e: any) {
      return { error: `Could not read instructionsFile ${file}: ${e?.message ?? e}` };
    }
  }
  if (!text) {
    return {
      error: 'A skill needs its SKILL.md: pass properties.instructions (the whole text, front matter first) or ' +
        'properties.instructionsFile (an absolute path to it). The platform skips a skill without SKILL.md.',
    };
  }
  const problems = skillInstructionProblems(text);
  const resources: Array<{ path: string; content: string }> = [];
  const raw = properties?.resources;
  if (raw !== undefined && !Array.isArray(raw)) problems.push('resources must be an array of {relativePath, content}.');
  for (const r of Array.isArray(raw) ? raw : []) {
    const norm = normalizeSkillResourcePath(r?.relativePath);
    if (norm.problem) { problems.push(norm.problem); continue; }
    if (typeof r?.content !== 'string') { problems.push(`resource "${norm.path}" has no content.`); continue; }
    if (resources.some(x => x.path.toLowerCase() === norm.path!.toLowerCase())) {
      problems.push(`resource "${norm.path}" is listed twice.`);
      continue;
    }
    resources.push({ path: norm.path!, content: r.content });
  }
  if (problems.length) {
    return { error: `SKILL.md or its resources would be refused by the platform's skill sync:\n- ${problems.join('\n- ')}` };
  }
  return { instructions: toSkillFileText(text), resources, frontMatter: parseSkillFrontMatter(text) };
}
