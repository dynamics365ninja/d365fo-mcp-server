/**
 * get_object_info(objectType="ignore-diagnostic-list") — read a model's BP suppression
 * list ({Model}_BPSuppressions.xml in AxIgnoreDiagnosticList): every <Diagnostic>
 * with its path, moniker, severity and justification.
 *
 * Reads the file from disk (a suppression list is not an indexed AOT object). The
 * name is the list's file name, or just the model name, in which case
 * "{Model}_BPSuppressions" is tried. Optional filters: options.path (substring of the
 * <Path>) and options.moniker (substring of the moniker), both case-insensitive.
 */

import * as fs from 'fs/promises';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { findD365FileOnDisk } from '../../utils/objectFileLookup.js';
import { listDiagnosticSuppressions, type DiagnosticSuppressionDetail } from '../../utils/ignoreDiagnosticListXml.js';

const ArgsSchema = z.object({
  name: z.string().min(1),
  modelName: z.string().optional(),
  packagePath: z.string().optional(),
  path: z.string().optional().describe('Keep only entries whose <Path> contains this text (case-insensitive).'),
  moniker: z.string().optional().describe('Keep only entries whose moniker contains this text (case-insensitive).'),
}).passthrough();

const contains = (haystack: string, needle?: string) =>
  !needle || haystack.toLowerCase().includes(needle.toLowerCase());

/** Render a parsed list. Split out so it is testable without config or disk. */
export function renderSuppressionList(
  name: string,
  entries: DiagnosticSuppressionDetail[],
  filter: { path?: string; moniker?: string } = {},
  filePath?: string,
): string {
  const shown = entries.filter(e => contains(e.path, filter.path) && contains(e.moniker, filter.moniker));
  const lines: string[] = [`# AxIgnoreDiagnosticList: \`${name}\``, ''];
  if (filePath) lines.push(`**File:** \`${filePath}\``);
  const active = [filter.path && `path contains "${filter.path}"`, filter.moniker && `moniker contains "${filter.moniker}"`]
    .filter(Boolean).join(', ');
  lines.push(`**Entries:** ${active ? `${shown.length} of ${entries.length} (${active})` : entries.length}`, '');
  if (shown.length === 0) {
    lines.push(entries.length === 0 ? 'The list holds no <Diagnostic> entries.' : 'No entry matches the filter.');
    return lines.join('\n');
  }
  for (const e of shown) {
    lines.push(`- \`${e.moniker || '(no moniker)'}\`${e.severity ? ` (${e.severity})` : ''} — \`${e.path || '(no path)'}\``);
    if (e.justification) lines.push(`  Justification: ${e.justification}`);
  }
  return lines.join('\n');
}

export async function getIgnoreDiagnosticListInfoTool(request: CallToolRequest, _context?: XppServerContext) {
  try {
    const args = ArgsSchema.parse(request.params.arguments);
    // The name is the list's file name or the model's. A model name given as the name (or
    // inside it) is the model to look in, unless options.modelName says otherwise: the
    // configured model is only the fallback, never the answer for another model's list.
    const fileName = args.name.replace(/\.xml$/i, '');
    const bare = fileName.replace(/_BPSuppressions$/i, '');
    const candidates = /_BPSuppressions$/i.test(fileName) ? [fileName] : [fileName, `${fileName}_BPSuppressions`];
    const models: Array<string | undefined> = args.modelName ? [args.modelName] : [bare, undefined];
    let filePath: string | null = null;
    let resolvedName = args.name;
    search:
    for (const model of models) {
      for (const candidate of candidates) {
        filePath = await findD365FileOnDisk('ignore-diagnostic-list', candidate, model, args.packagePath);
        if (filePath) { resolvedName = candidate; break search; }
      }
    }
    if (!filePath) {
      return {
        content: [{ type: 'text', text:
          `No suppression list found for "${args.name}" (tried ${candidates.join(', ')} in ` +
          `${args.modelName ? `model "${args.modelName}"` : `model "${bare}" and the configured model`}). ` +
          `That is "not found", not "nothing is suppressed": it also happens when the list belongs to another ` +
          `model (pass options.modelName / options.packagePath) or no model could be resolved. ` +
          `A model that has never suppressed anything has no list yet. ` +
          `Add the first entry with d365fo_file(action="modify", objectType="ignore-diagnostic-list", operation="add-diagnostic-suppression").` }],
        isError: true,
      };
    }
    const xml = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '');
    return {
      content: [{ type: 'text', text: renderSuppressionList(resolvedName, listDiagnosticSuppressions(xml), args, filePath) }],
    };
  } catch (error) {
    return {
      content: [{ type: 'text', text: `❌ Error reading suppression list: ${error instanceof Error ? error.message : 'Unknown error'}` }],
      isError: true,
    };
  }
}
