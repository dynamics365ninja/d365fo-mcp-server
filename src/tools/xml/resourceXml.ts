/**
 * AxResource: an image, script, style sheet, HTML page, XML document or other file that ships
 * with a model, and its descriptor.
 *
 * A resource is two files. The descriptor sits in <Model>/AxResource/<Name>.xml; the content sits
 * beside it in <Model>/AxResource/ResourceContent/<TypeOfResource>/<FileName>, the folder named
 * after the resource type (Images when none is set). Every one of the ~2,100 shipped resources in
 * PackagesLocalDirectory has its content file at that path.
 *
 * Descriptor shape from the shipped files: no default namespace, <Name>, then FileName, HelpText,
 * Label, RelativeUriInModelStore, TypeOfResource (the serializer's order). TypeOfResource is left
 * out for Images, the default. RelativeUriInModelStore is written the way current Visual Studio
 * writes it: "<Package>\<Model>\AxResource\ResourceContent\<Type>\<FileName>".
 *
 * Tags is written after the create by the shared tags step (AxResource has a Tags property).
 */
import * as path from 'path';
import { escapeXml } from '../../utils/xmlEscape.js';
import { assertKnownEnumValue } from '../../utils/axEnumProperties.js';

/** The members of the metamodel's ResourceType enum, in member order. Images is the default. */
export const RESOURCE_TYPES = [
  'Images', 'Audio', 'Video', 'Data', 'PublishCSS', 'OnlineHelpCSS', 'ToolbarCSS', 'XmlDoc', 'Html',
  'Scripts', 'Styles', 'Text', 'Certificate', 'PowerBIReport', 'PCFControl',
] as const;

/** The type a file extension implies when the caller states none. Anything else is Data. */
const TYPE_BY_EXTENSION: Record<string, string> = {
  '.png': 'Images', '.jpg': 'Images', '.jpeg': 'Images', '.gif': 'Images', '.bmp': 'Images',
  '.ico': 'Images', '.svg': 'Images',
  '.js': 'Scripts',
  '.css': 'Styles',
  '.htm': 'Html', '.html': 'Html',
  '.xml': 'XmlDoc', '.xsd': 'XmlDoc', '.xslt': 'XmlDoc', '.xsl': 'XmlDoc',
  '.txt': 'Text',
  '.pbix': 'PowerBIReport',
  '.mp3': 'Audio', '.wav': 'Audio', '.mp4': 'Video', '.wmv': 'Video',
  '.cer': 'Certificate',
};

/** Key the create path sets (never the caller): "<Package>\<Model>", the start of the URI. */
export const RESOURCE_MODEL_STORE_KEY = '__modelStore';

const KNOWN = new Set(['file', 'content', 'fileName', 'typeOfResource', 'label', 'helpText', 'tags', RESOURCE_MODEL_STORE_KEY]);

/** `properties` keys the generator does not read; the create reply lists them. */
export function findIgnoredResourceProperties(properties?: Record<string, any>): string[] {
  return Object.keys(properties ?? {}).filter(k => !KNOWN.has(k) && properties![k] !== undefined);
}

export interface ResolvedResource {
  fileName: string;
  type: string;
  /** Copy this file, or write this text. */
  source: { kind: 'file'; path: string } | { kind: 'content'; text: string };
}

const stated = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
 * The path module for `p`: Windows rules for a path written with backslashes only (a server on
 * Linux can be handed one), the platform's own otherwise.
 */
export const pathModuleFor = (p: string): typeof path.posix =>
  p.includes('\\') && !p.includes('/') ? path.win32 : path;
const isAbsoluteAnyOs = (p: string) => path.isAbsolute(p) || path.win32.isAbsolute(p);
const baseNameAnyOs = (p: string) => p.split(/[\\/]/).pop() ?? '';

/** Check the caller's properties and settle file name, type and source. Throws on what cannot be written. */
export function resolveResource(name: string, properties?: Record<string, any>): ResolvedResource {
  const p = properties ?? {};
  const hasFile = stated(p.file);
  const hasContent = typeof p.content === 'string';
  if (hasFile === hasContent) {
    throw new Error(
      `resource '${name}': pass exactly one of properties.file (absolute path of the file to copy in) and ` +
      `properties.content (the text of the file, with properties.fileName). A resource is its descriptor AND ` +
      `that file — without the file the build has nothing to deploy.`,
    );
  }
  if (hasFile && !isAbsoluteAnyOs(String(p.file))) {
    throw new Error(`resource '${name}': properties.file must be an absolute path, got '${String(p.file)}'.`);
  }
  const fileName = stated(p.fileName) ? String(p.fileName).trim() : hasFile ? baseNameAnyOs(String(p.file)) : '';
  if (!fileName) {
    throw new Error(`resource '${name}': properties.fileName is required with properties.content (e.g. "${name}.js").`);
  }
  if (/[\\/:*?"<>|]/.test(fileName) || fileName === '.' || fileName === '..') {
    throw new Error(`resource '${name}': fileName '${fileName}' is not a plain file name.`);
  }
  const type = stated(p.typeOfResource)
    ? assertKnownEnumValue(`resource '${name}': typeOfResource`, String(p.typeOfResource), RESOURCE_TYPES, 'Images')
    : TYPE_BY_EXTENSION[path.extname(fileName).toLowerCase()] ?? 'Data';
  return {
    fileName,
    type,
    source: hasFile ? { kind: 'file', path: String(p.file) } : { kind: 'content', text: p.content as string },
  };
}

/** Where the content file of the descriptor at `descriptorPath` goes. */
export function resourceContentPath(descriptorPath: string, type: string, fileName: string): string {
  const p = pathModuleFor(descriptorPath);
  return p.join(p.dirname(descriptorPath), 'ResourceContent', type, fileName);
}

export function buildAxResourceXml(name: string, properties?: Record<string, any>): string {
  const p = properties ?? {};
  const { fileName, type } = resolveResource(name, p);
  const store = stated(p[RESOURCE_MODEL_STORE_KEY]) ? String(p[RESOURCE_MODEL_STORE_KEY]) : '';
  const lines = [
    `\t<FileName>${escapeXml(fileName)}</FileName>`,
    stated(p.helpText) ? `\t<HelpText>${escapeXml(String(p.helpText))}</HelpText>` : '',
    stated(p.label) ? `\t<Label>${escapeXml(String(p.label))}</Label>` : '',
    store
      ? `\t<RelativeUriInModelStore>${escapeXml(`${store}\\AxResource\\ResourceContent\\${type}\\${fileName}`)}</RelativeUriInModelStore>`
      : '',
    type === 'Images' ? '' : `\t<TypeOfResource>${type}</TypeOfResource>`,
  ].filter(Boolean);
  return `<?xml version="1.0" encoding="utf-8"?>
<AxResource xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${name}</Name>
${lines.map(l => `${l}\n`).join('')}</AxResource>
`;
}
