/**
 * Method operations of d365fo_file modify: add-method, add-display-method,
 * add-table-method and remove-method.
 *
 * Moved unchanged from the operation switch in modifyD365File.ts, which still runs
 * the shared steps before and after every operation (see ../operation.ts).
 */

import { addMethodWithXmlFallback, removeMethodWithXmlFallback } from '../../methodXmlFallback.js';
import type { ModifyBridgeResult, ModifyOpContext, ModifyOperation } from '../operation.js';
import { METHOD_OP_SPECS } from './specs.js';
import { countTopLevelMethodBodies, extractMethodNameFromSource, splitTopLevelMethodBodies } from './methodSource.js';
import { generateDisplayMethodSource, generateTableMethodSource } from './tableMethodSource.js';

/** Add (or update in place) one method, through the bridge or the direct-XML fallback. */
function addMethodOrXml({ bridge, objectType, objectName, actualFilePath }: ModifyOpContext, methodName: string, source: string) {
  return addMethodWithXmlFallback(bridge, objectType, objectName, actualFilePath, methodName, source);
}

export const addMethod: ModifyOperation = {
  name: 'add-method',
  spec: METHOD_OP_SPECS['add-method'],
  async run(ctx) {
    const { args } = ctx;
    let bridgeResult: ModifyBridgeResult | null = null;
    // sourceCode and methodCode are aliases; sourceCode wins when both are set.
    const methodSource = args.sourceCode ?? (args as any).methodCode;
    if (methodSource) {
      // A single call may carry several methods — split and add each as its own
      // <Method> so callers don't have to issue one tool call per method.
      const bodies = countTopLevelMethodBodies(methodSource) > 1
        ? splitTopLevelMethodBodies(methodSource)
        : [methodSource];

      if (bodies.length > 1) {
        const added: string[] = [];
        const replaced: string[] = [];
        let lastResult: { success: boolean; message: string; viaXmlFallback?: boolean } | null = null;
        let failed = false;
        for (const body of bodies) {
          const mName = extractMethodNameFromSource(body);
          if (!mName) {
            // A body without a derivable method name is typically a class/extension declaration
            // (e.g. "[ExtensionOf(tableStr(T))] final class T_Extension { }"). Such blocks are
            // NOT methods and do not belong in add-method — skip and continue.
            // The regex handles: optional attribute block(s) → optional modifiers (final/abstract/
            // public/static/…) → class or interface keyword.
            const trimmed = body.trim();
            if (/^\s*(?:\[[^\]]*\]\s*)*(?:(?:public|private|protected|final|abstract|static|internal|sealed)\s+)*(?:class|interface)\b/i.test(trimmed)) {
              console.warn(`[add-method] Skipping class/interface declaration block (not a method): ${trimmed.slice(0, 80)}...`);
              continue;
            }
            throw new Error(
              `⛔ add-method: could not derive a method name from one of the ${bodies.length} method bodies. ` +
              `Ensure each method has a complete signature (e.g. "public void foo()").`,
            );
          }
          lastResult = await addMethodOrXml(ctx, mName, body);
          if (!lastResult) {
            throw new Error(
              `Bridge add-method failed for '${mName}' (${added.length} of ${bodies.length} method(s) added successfully: ${added.join(', ') || 'none'}).`,
            );
          }
          // Stop at the first refusal and hand it to the shared failure path
          // with its own message — summarising it as "Added N methods" made a
          // failed write read as a list of successes.
          if (!lastResult.success) {
            failed = true;
            bridgeResult = {
              ...lastResult,
              message: `${lastResult.message} ('${mName}'; ${added.length} of ${bodies.length} method(s) added before it: ${added.join(', ') || 'none'})`,
            };
            break;
          }
          added.push(mName);
          if (lastResult.message.includes('Replaced the existing method')) replaced.push(mName);
        }
        // Summarize as a single result for the downstream success message.
        if (!failed) {
          bridgeResult = lastResult
            ? { ...lastResult, message: `Added ${added.length} methods: ${added.join(', ')}` + (replaced.length > 0 ? ` (replaced existing: ${replaced.join(', ')})` : '') }
            : null;
        }
      } else if (args.methodName) {
        bridgeResult = await addMethodOrXml(ctx, args.methodName, methodSource);
      }
    }
    return { bridgeResult };
  },
};

export const addDisplayMethod: ModifyOperation = {
  name: 'add-display-method',
  spec: METHOD_OP_SPECS['add-display-method'],
  async run(ctx) {
    const { args } = ctx;
    let bridgeResult: ModifyBridgeResult | null = null;
    let generationNote: string | undefined;
    // Explicit source wins; otherwise generate a stub from displayMethodReturnEdt.
    let methodSource = args.sourceCode ?? (args as any).methodCode;
    const methodName = args.methodName;
    if (!methodSource && methodName && (args as any).displayMethodReturnEdt) {
      methodSource = generateDisplayMethodSource(
        methodName,
        (args as any).displayMethodReturnEdt,
      );
      generationNote =
        `\n\n> 🔧 Display method \`${methodName}\` generated returning ` +
        `\`${(args as any).displayMethodReturnEdt}\` (stub — fill in the computation).`;
    }
    if (methodName && methodSource) {
      bridgeResult = await addMethodOrXml(ctx, methodName, methodSource);
    }
    return { bridgeResult, generationNote };
  },
};

export const addTableMethod: ModifyOperation = {
  name: 'add-table-method',
  spec: METHOD_OP_SPECS['add-table-method'],
  async run(ctx) {
    const { objectName, args, symbolIndex } = ctx;
    let bridgeResult: ModifyBridgeResult | null = null;
    let generationNote: string | undefined;
    // Explicit source wins; otherwise generate from tableMethodType.
    let methodSource = args.sourceCode ?? (args as any).methodCode;
    let methodName = args.methodName;
    if (!methodSource && (args as any).tableMethodType) {
      const gen = generateTableMethodSource(
        objectName,
        (args as any).tableMethodType,
        (args as any).tableKeyField,
        symbolIndex.getReadDb(),
      );
      methodName = gen.methodName;
      methodSource = gen.source;
      generationNote =
        `\n\n> 🔧 Table method \`${gen.methodName}\` generated from ` +
        `tableMethodType="${(args as any).tableMethodType}".` +
        (gen.note ? `\n> ${gen.note}` : '');
    }
    // When caller supplies custom source (methodCode/sourceCode) + tableMethodType
    // but omits methodName, the method name equals the tableMethodType value
    // (find / exist / findByRecId / validateWrite / validateDelete / initValue).
    if (!methodName && (args as any).tableMethodType && methodSource) {
      methodName = (args as any).tableMethodType as string;
    }
    if (methodName && methodSource) {
      bridgeResult = await addMethodOrXml(ctx, methodName, methodSource);
    }
    return { bridgeResult, generationNote };
  },
};

export const removeMethod: ModifyOperation = {
  name: 'remove-method',
  spec: METHOD_OP_SPECS['remove-method'],
  async run({ objectType, objectName, actualFilePath, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if (args.methodName) {
      bridgeResult = await removeMethodWithXmlFallback(
        bridge, objectType, objectName, actualFilePath, args.methodName,
      );
    }
    return { bridgeResult };
  },
};
