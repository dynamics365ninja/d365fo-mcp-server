/**
 * X++ Class Information Tool
 * Get detailed information about an X++ class including its methods
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { validateWorkspacePath } from '../../workspace/workspaceUtils.js';
import { buildObjectTypeMismatchMessage } from '../../utils/metadataResolver.js';
import { tryBridgeClass } from '../../bridge/bridgeAdapter.js';
import { COMPACT_METHODS_HINT, SOURCE_UNAVAILABLE_HINT, INDEXED_BODIES_HINT, fullBodyHint } from '../../utils/methodBodyHint.js';
import { readIndexedMethodSources } from '../../utils/indexedMethodSource.js';
import { resolveIndexedFilePath } from '../../utils/indexedFilePath.js';
import { isBinaryIsvPath } from '../../metadata/binaryModelImport.js';
import { methodOffsetPastEndNote, methodRangeText } from '../../utils/payloadBudget.js';
import { diskFallbackNote, indexFromDisk, prependNote } from './diskFallback.js';
import { canonicalSymbolName } from '../../utils/symbolLookup.js';
import { maskXpp } from '../../utils/xppLexer.js';

const METHOD_PAGE_SIZE = 15;

/** Ceiling on one method body inside a class LISTING (both render paths). */
const BODY_PREVIEW_CHARS = 200;

const ClassInfoArgsSchema = z.object({
  className: z.string().describe('Name of the X++ class'),
  includeWorkspace: z.boolean().optional().default(false).describe('Whether to search in workspace first'),
  workspacePath: z.string().optional().describe('Workspace path to search for class'),
  methodOffset: z.number().optional().default(0).describe('Offset for paginating methods (use multiples of 15)'),
  compact: z.boolean().optional().default(true).describe('Signatures only, no source bodies (default true). Set false only when you need to read a specific method body'),
});

export async function classInfoTool(request: CallToolRequest, context: XppServerContext) {
  try {
    const args = ClassInfoArgsSchema.parse(request.params.arguments);
    const { symbolIndex, parser, workspaceScanner } = context;
    // Validate workspace path if provided
    if (args.includeWorkspace && args.workspacePath) {
      const validation = await validateWorkspacePath(args.workspacePath);
      if (!validation.valid) {
        return {
          content: [
            {
              type: 'text',
              text: `❌ Invalid workspace path: ${validation.error}`,
            },
          ],
          isError: true,
        };
      }
    }

    // Try workspace first if requested
    if (args.includeWorkspace && args.workspacePath && workspaceScanner) {
      const workspaceResult = await searchInWorkspace(args, workspaceScanner);
      if (workspaceResult) {
        return workspaceResult;
      }
      // If not found in workspace, continue to external search
    }

    // Try C# bridge first (IMetadataProvider — live D365FO metadata)
    const bridgeResult = await tryBridgeClass(context.bridge, args.className, args.compact !== false, args.methodOffset ?? 0);
    if (bridgeResult) {
      return bridgeResult;
    }

    // Query database next. X++ names are case-insensitive and this lookup is not: fall
    // back to the indexed spelling, which the method lookups below need too.
    const findClass = () => {
      const exact = symbolIndex.getSymbolByName(args.className, 'class');
      if (exact) return exact;
      const canonical = canonicalSymbolName(symbolIndex.getReadDb(), args.className, ['class']);
      if (!canonical || canonical === args.className) return exact;
      args.className = canonical;
      return symbolIndex.getSymbolByName(canonical, 'class');
    };
    let classSymbol = findClass();

    // Index miss: a class written outside this server is in the model folder before it is
    // in the index. Index that file and answer from it (see diskFallback.ts).
    let diskNote = '';
    if (!classSymbol) {
      const diskPath = await indexFromDisk('class', args.className, undefined, context);
      if (diskPath) {
        classSymbol = findClass();
        if (classSymbol) diskNote = diskFallbackNote(diskPath);
      }
    }

    if (!classSymbol) {
      const typeMismatch = buildObjectTypeMismatchMessage(symbolIndex.getReadDb(), args.className);
      return {
        content: [
          {
            type: 'text',
            text: `❌ Class "${args.className}" not found via bridge or symbol index.${typeMismatch}`,
          },
        ],
        isError: true,
      };
    }

    // compact=true (default): serve entirely from DB — no filesystem access, instant response
    if (args.compact !== false) {
      return prependNote(
        await buildDbOnlyResponse(args.className, classSymbol, symbolIndex, args.methodOffset ?? 0, 'compact'),
        diskNote,
      );
    }

    // compact=false: parse XML for source bodies, with timeout guard to avoid hanging
    let classInfo: any = { success: false };
    try {
      classInfo = await Promise.race([
        parser.parseClassFile(resolveIndexedFilePath(classSymbol.filePath)),
        new Promise<{ success: false; error: string }>(resolve =>
          setTimeout(() => resolve({ success: false, error: 'timeout' }), 3000)
        ),
      ]);
    } catch {
      classInfo = { success: false, error: 'file read error' };
    }

    if (!classInfo.success || !classInfo.data) {
      // Fallback to DB when XML not available (build agent, no D365FO install, timeout)
      return prependNote(
        await buildDbOnlyResponse(args.className, classSymbol, symbolIndex, args.methodOffset ?? 0, 'source-unavailable'),
        diskNote,
      );
    }

    const cls = classInfo.data;

    let output = `${diskNote}# Class: ${cls.name}\n\n`;
    
    if (cls.extends) {
      output += `**Extends:** ${cls.extends}\n`;
    }
    
    if (cls.implements.length > 0) {
      output += `**Implements:** ${cls.implements.join(', ')}\n`;
    }
    
    output += `**Model:** ${cls.model}\n`;
    // Beside the model, because the two are only useful together: `internal` is
    // package-scoped, so whether it blocks the reader depends on which model the
    // reader is writing in. Stated as a fact, with no verdict attached (#902).
    // The declaration was read here, so an absent modifier really is public.
    output += `**Access:** ${cls.visibility ?? 'public'}\n`;
    if (/^\s*(?:(?:public|internal)\s+)?interface\s/m.test(maskXpp(cls.declaration ?? ''))) output += '**Kind:** interface\n';
    output += `**Abstract:** ${cls.isAbstract ? 'Yes' : 'No'}\n`;
    output += `**Final:** ${cls.isFinal ? 'Yes' : 'No'}\n\n`;

    output += `## Declaration\n\`\`\`xpp\n${cls.declaration}\n\`\`\`\n\n`;

    const methodOffset = args.methodOffset ?? 0;
    const pagedMethods = cls.methods.slice(methodOffset, methodOffset + METHOD_PAGE_SIZE);
    const totalMethods = cls.methods.length;
    const hasMore = methodOffset + METHOD_PAGE_SIZE < totalMethods;

    output += `## Methods (${totalMethods} total`;
    if (totalMethods > METHOD_PAGE_SIZE) {
      output += methodRangeText(methodOffset, totalMethods, METHOD_PAGE_SIZE);
    }
    output += `)\n\n`;
    output += methodOffsetPastEndNote(methodOffset, totalMethods, METHOD_PAGE_SIZE);

    for (const method of pagedMethods) {
      const params = method.parameters.map((p: { type: string; name: string }) => `${p.type} ${p.name}`).join(', ');
      if (args.compact) {
        // Compact mode: one line per method, signature only
        output += `- \`${method.visibility}${method.isStatic ? ' static' : ''} ${method.returnType} ${method.name}(${params})\`\n`;
      } else {
        output += `### ${method.name}\n\n`;
        output += `- **Visibility:** ${method.visibility}\n`;
        output += `- **Returns:** ${method.returnType}\n`;
        output += `- **Static:** ${method.isStatic ? 'Yes' : 'No'}\n`;
        output += `- **Signature:** \`${method.returnType} ${method.name}(${params})\`\n\n`;
        
        if (method.documentation) {
          output += `**Documentation:**\n${method.documentation}\n\n`;
        }
        
        // include="signature" returns the signature INSTEAD of the body, so the
        // old text here named the one value that cannot answer "full body".
        output += `\`\`\`xpp\n${method.source.substring(0, BODY_PREVIEW_CHARS)}${method.source.length > BODY_PREVIEW_CHARS ? `\n// ... (${fullBodyHint(method.name)})` : ''}\n\`\`\`\n\n`;
      }
    }

    if (hasMore) {
      output += `> ⚠️ **${totalMethods - methodOffset - METHOD_PAGE_SIZE} more methods not shown.** Call again with \`methodOffset: ${methodOffset + METHOD_PAGE_SIZE}\` to see the next page.\n\n`;
    }

    return {
      content: [
        {
          type: 'text',
          text: output,
        },
      ],
    };
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error getting class info: ${error instanceof Error ? error.message : 'Unknown error'}`,
        },
      ],
      isError: true,
    };
  }
}

/**
 * Indexed bodies for the methods on THIS page, or an empty map when the DB
 * cannot be opened.
 *
 * Scoped to `methodNames` because the owner's whole body set is far larger than
 * one page of previews: measured on the production index, `Tax` is 510 methods /
 * 1.39 MB and `SalesLine` 808 / 836 KB, against the ~3 KB this renderer actually
 * prints — and `node:sqlite` is synchronous, so every byte of that is time the
 * event loop is not running.
 *
 * `getReadDb()` throws on its own (the helper's internal guard only covers the
 * query), and this renderer is the LAST fallback — throwing here would turn a
 * degraded-but-useful listing into an error.
 */
function readIndexedBodies(symbolIndex: any, className: string, methodNames: string[]) {
  try {
    return readIndexedMethodSources(symbolIndex.getReadDb(), className, methodNames);
  } catch {
    return new Map();
  }
}

/**
 * Build a response from DB data only — no filesystem access, instant.
 * Used for compact=true (default) and as fallback when XML is unavailable.
 */
async function buildDbOnlyResponse(
  className: string,
  classSymbol: any,
  symbolIndex: any,
  methodOffset: number,
  /**
   * Why this response carries signatures only. 'compact' means the caller never
   * asked for bodies and `compact:false` will get them; 'source-unavailable'
   * means they DID ask and the XML could not be read (no D365FO install, or the
   * parse timed out), where repeating "pass compact:false" would send them
   * round the same loop.
   */
  reason: 'compact' | 'source-unavailable',
): Promise<any> {
  const methods = symbolIndex.getClassMethods(className) as Array<{ name: string; signature?: string; isStatic?: boolean }>;

  // Build a concise header
  let output = `# Class: ${className}`;
  if (classSymbol.extendsClass) output += ` extends ${classSymbol.extendsClass}`;
  output += `\n**Model:** ${classSymbol.model}`;
  // Only when the column holds something. Unlike the XML path this one has not
  // read the source, and a database built before the column existed answers NULL
  // for every class — which is "not indexed yet", not "public" (#902).
  if (classSymbol.visibility) output += `  **Access:** ${classSymbol.visibility}`;
  if (classSymbol.implementsInterfaces) output += `  **Implements:** ${classSymbol.implementsInterfaces}`;
  output += '\n\n';

  // Binary ISV model: no X++ source exists anywhere, so say so instead of promising bodies.
  const isBinaryIsv = isBinaryIsvPath(classSymbol.filePath);
  if (isBinaryIsv) {
    output += `> 🔒 **Binary ISV, signatures only** — compiled model, no X++ source or method bodies exist. ${classSymbol.description ?? ''}\n\n`;
  }

  const totalMethods = methods.length;
  const paged = methods.slice(methodOffset, methodOffset + METHOD_PAGE_SIZE);
  const hasMore = methodOffset + METHOD_PAGE_SIZE < totalMethods;

  // Bodies only when they were asked for and the file could not supply them.
  // 'compact' means the caller never wanted bodies, so the index is not
  // consulted at all and the response stays the cheap one-line-per-method view.
  const bodies = reason === 'source-unavailable' && paged.length > 0
    ? readIndexedBodies(symbolIndex, className, paged.map(m => m.name))
    : new Map();

  output += `## Methods (${totalMethods} total${methodRangeText(methodOffset, totalMethods, METHOD_PAGE_SIZE)})\n\n`;
  output += methodOffsetPastEndNote(methodOffset, totalMethods, METHOD_PAGE_SIZE);
  for (const m of paged) {
    const sig = m.signature || m.name;
    const body = bodies.get(m.name.toLowerCase());
    if (!body) {
      output += `- \`${sig}\`\n`;
      continue;
    }
    // Truncated to the same BODY_PREVIEW_CHARS as the on-disk path above, for
    // the same reason: a listing of 15 method bodies is a payload, not a read.
    // The largest single body in a production index is 175k characters.
    const preview = body.source.length > BODY_PREVIEW_CHARS
      ? `${body.source.slice(0, BODY_PREVIEW_CHARS)}\n// ... (${fullBodyHint(body.name)})`
      : body.source;
    // The signature stays, above the body. An AOT method's `source` opens with
    // its `/// <summary>` doc comment, so the declaration is regularly past the
    // 200-char ceiling — measured on the production index, 44% of CustTable's
    // methods, 55% of SalesLine's and 75% of Tax's. Printing the body INSTEAD of
    // the signature would have handed Azure (where this path is the only one)
    // less than the signatures-only listing it replaced. The on-disk path above
    // keeps its **Signature:** bullet for the same reason.
    output += `### ${body.name}\n\n\`${sig}\`\n\n\`\`\`xpp\n${preview}\n\`\`\`\n\n`;
  }
  if (hasMore) {
    output += `\n> ⚠️ ${totalMethods - methodOffset - METHOD_PAGE_SIZE} more — call with \`methodOffset: ${methodOffset + METHOD_PAGE_SIZE}\`\n`;
  }
  // Was: `Use get_method(include="signature") for a full method body` — which
  // named the one `include` value that returns a signature INSTEAD of a body
  // (getMethod.ts METHOD_INCLUDES is signature|source|both), on a tool that is
  // no longer published in ListTools. An agent following it either got no body
  // or called a name it could not see. Same wording as the bridge path now, so
  // the two never disagree about the escape hatch.
  // Three outcomes, not two: bodies were never asked for, they were asked for
  // and the index supplied them, or they were asked for and nothing could.
  const hint = isBinaryIsv
    ? '> 💡 Binary ISV: bodies are not available. `options:{"method":"<name>","include":"signature"}` gives one method signature, modifiers and attributes.'
    : reason === 'compact'
    ? COMPACT_METHODS_HINT
    : bodies.size > 0 ? INDEXED_BODIES_HINT : SOURCE_UNAVAILABLE_HINT;
  output += totalMethods > 0 ? `\n${hint}\n` : '';

  return { content: [{ type: 'text', text: output }] };
}

/**
 * Search for class in workspace
 */
async function searchInWorkspace(
  args: z.infer<typeof ClassInfoArgsSchema>,
  scanner: any
): Promise<any | null> {
  try {
    const files = await scanner.searchInWorkspace(args.workspacePath!, args.className, 'class');
    
    if (files.length === 0) {
      return null;
    }

    const file = files[0];
    const fileWithMetadata = await scanner.getFileWithMetadata(file.path);

    if (!fileWithMetadata || !fileWithMetadata.metadata) {
      return null;
    }

    const metadata = fileWithMetadata.metadata;
    let output = `# 🔹 WORKSPACE Class: ${args.className}\n\n`;
    output += `**Location:** ${file.path}\n`;
    output += `**Last Modified:** ${file.lastModified.toISOString()}\n\n`;

    if (metadata.extends) {
      output += `**Extends:** ${metadata.extends}\n`;
    }

    if (metadata.implements && metadata.implements.length > 0) {
      output += `**Implements:** ${metadata.implements.join(', ')}\n`;
    }

    if (metadata.methods && metadata.methods.length > 0) {
      output += `\n## Methods (${metadata.methods.length})\n\n`;
      for (const method of metadata.methods) {
        output += `- **${method.name}**`;
        if (method.signature) {
          output += `: ${method.signature}`;
        }
        if (method.isStatic) {
          output += ' *(static)*';
        }
        output += `\n`;
      }
    }

    if (metadata.fields && metadata.fields.length > 0) {
      output += `\n## Fields (${metadata.fields.length})\n\n`;
      for (const field of metadata.fields) {
        output += `- **${field.name}**`;
        if (field.type || field.edt) {
          output += `: ${field.edt || field.type}`;
        }
        output += `\n`;
      }
    }

    output += `\n---\n\n💡 This class was found in your workspace. External D365FO version may also exist.\n`;

    return {
      content: [
        {
          type: 'text',
          text: output,
        },
      ],
    };
  } catch (error) {
    console.warn('Error searching workspace:', error);
    return null;
  }
}
