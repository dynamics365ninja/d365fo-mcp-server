/**
 * The content file of a resource create: <Model>/AxResource/ResourceContent/<Type>/<FileName>,
 * copied from properties.file or written from properties.content (see ../xml/resourceXml.ts).
 *
 * Runs before the descriptor is written, so a refusal here leaves nothing behind.
 */
import * as fs from 'fs/promises';
import { pathModuleFor, resolveResource, resourceContentPath } from '../xml/resourceXml.js';
import { writeFileAtomic } from '../../utils/atomicFileWrite.js';

/** `created`: no file was at contentPath before, so an undo of the create may remove it. */
export type ResourceContentResult =
  | { ok: true; message: string; contentPath: string; created: boolean }
  | { ok: false; message: string };

const exists = (p: string) => fs.access(p).then(() => true, () => false);

export async function writeResourceContent(
  descriptorPath: string,
  name: string,
  properties: Record<string, any> | undefined,
  overwrite: boolean,
): Promise<ResourceContentResult> {
  let resolved;
  try {
    resolved = resolveResource(name, properties);
  } catch (e) {
    return { ok: false, message: `❌ ${e instanceof Error ? e.message : String(e)} Nothing was written.` };
  }
  const { fileName, type, source } = resolved;
  const target = resourceContentPath(descriptorPath, type, fileName);
  if (source.kind === 'file' && source.path.replace(/\\/g, '/').toLowerCase() === target.replace(/\\/g, '/').toLowerCase()) {
    return { ok: false, message: `❌ resource '${name}': properties.file is already the content file ${target}. Nothing was written.` };
  }
  const existedBefore = await exists(target);
  if (!overwrite && existedBefore) {
    return {
      ok: false,
      message:
        `❌ resource '${name}': the content file ${target} exists already. Pass overwrite=true to replace it, ` +
        `or another fileName. Nothing was written.`,
    };
  }
  // Checked before the folder is made, so a refusal leaves no empty ResourceContent folder behind.
  if (source.kind === 'file' && !(await exists(source.path))) {
    return { ok: false, message: `❌ resource '${name}': properties.file ${source.path} does not exist. Nothing was written.` };
  }
  try {
    await fs.mkdir(pathModuleFor(target).dirname(target), { recursive: true });
    if (source.kind === 'file') {
      await fs.copyFile(source.path, target);
    } else {
      await writeFileAtomic(target, source.text);
    }
  } catch (e) {
    return {
      ok: false,
      message: `❌ resource '${name}': could not write the content file ${target}: ${e instanceof Error ? e.message : String(e)}. Nothing was written.`,
    };
  }
  return {
    ok: true,
    contentPath: target,
    created: !existedBefore,
    message:
      `📎 Content file (${type}): ${target} — ${source.kind === 'file' ? `copied from ${source.path}` : 'written from properties.content'}. ` +
      `Add it to source control with the descriptor.`,
  };
}
