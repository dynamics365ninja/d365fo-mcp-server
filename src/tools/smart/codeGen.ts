/**
 * X++ Code Generation Tool
 * Generate X++ code templates for common patterns
 */

import { TABLE_EVENTS, eventKey } from '../knowledge/eventHandlerRows.js';
import { lookupSymbolNocase } from '../../utils/symbolLookup.js';
import { atlNodesForTable, atlArrangeLine } from '../../knowledge/atlNodes.generated.js';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { readMethodCall } from '../../utils/methodBodyHint.js';
import {
  resolveObjectPrefix, applyObjectPrefix, deriveExtensionInfix, getObjectSuffix, applyObjectSuffix,
  getExtensionClassNamingStyle, isAsGivenNamingMode, isNoPrefixMode,
} from '../../utils/modelClassifier.js';
import { normalizeModelToken } from '../../utils/modelToken.js';
import { normalizeObjectName, resolveFormattedExtensionName } from '../../utils/objectNaming.js';
import { classFormatsActive } from '../../utils/extensionNameFormat.js';
import { getConfigManager } from '../../utils/configManager.js';
import { enforceGrounding } from '../../utils/provenanceStore.js';

/**
 * Every pattern this tool ACCEPTS. Exported because it is the only honest
 * answer to "does this call exist?" — the published wire schema advertises a
 * subset (the ListTools payload is re-sent on every request and has a budget),
 * so a catalog recipe or a doc that names a pattern must be checked against
 * THIS list, not against the schema.
 */
export const CODE_GEN_PATTERNS = [
  'class', 'runnable', 'form-handler', 'data-entity', 'batch-job', 'table-extension',
  'sysoperation', 'event-handler', 'security-privilege', 'menu-item', 'class-extension',
  'ssrs-report-full', 'lookup-form',
  'dialog-box', 'dimension-controller', 'number-seq-handler',
  'display-menu-controller', 'data-entity-staging', 'service-class-ais',
  'form-datasource-extension', 'form-control-extension', 'map-extension',
  'business-event', 'custom-telemetry', 'feature-class', 'systest',
  'composite-entity', 'custom-service', 'er-custom-function',
  'report-dataset-extension', 'report-custom-design', 'report-menu-redirect',
] as const;

const CodeGenArgsSchema = z.object({
  pattern: z
    .enum(CODE_GEN_PATTERNS)
    .describe('Code pattern to generate'),
  name: z.string().describe(
    'For NEW objects (class, runnable, data-entity, batch-job, sysoperation): the object name WITHOUT prefix — prefix is auto-applied from EXTENSION_PREFIX env var or modelName. ' +
    'For EXTENSIONS (table-extension, form-handler, class-extension, map-extension): the BASE element name to extend (e.g. "CustTable", "SalesTable"). ' +
    'For form-datasource-extension and form-control-extension: the FORM name (e.g. "CustTable"). ' +
    'For XML patterns (security-privilege, menu-item): the name for the generated XML object.'
  ),
  modelName: z.string().optional().describe(
    'Actual model name from .mcp.json — used to derive the naming infix when EXTENSION_PREFIX env var is not set (e.g. "ContosoExt", "WHSExt", "ApplicationSuite"). ' +
    'Required for extension patterns when EXTENSION_PREFIX is not configured. ' +
    'NEVER pass generic placeholders like "MyModel" — always use the real model name from .mcp.json.'
  ),
  className: z.string().optional().describe(
    'For the CoC extension patterns, under a configured extension class name format: the full class name ' +
    '(ending in _Extension) the user chose for a case no format defines — the server asks for it.'
  ),
  menuItemType: z.enum(['display', 'action', 'output']).optional()
    .describe('For menu-item pattern: type of menu item (display=form, action=class, output=report)'),
  baseName: z.string().optional()
    .describe(
      'For event-handler pattern: base class or table name whose events to handle. ' +
      'For form-datasource-extension: data source name within the form (e.g. "CustTable"). Defaults to form name if omitted. ' +
      'For form-control-extension: control name within the form (e.g. "AccountNum", "CustAccount").'
    ),
  /** event-handler: values of DataEventType; one string or several. */
  events: z.union([z.string(), z.array(z.string())]).optional(),
  testMethods: z.array(z.string()).optional()
    .describe(
      'For the systest pattern: the target methods to write a test for. ' +
      'One [SysTestMethod] per entry, each failing until its assertion is written. ' +
      'Read them from get_object_info(objectType="class", options:{members:"names"}).'
    ),
  /**
   * Extra CLASS-level attributes for a systest, written as they appear in source
   * (`SysTestGranularity(SysTestGranularity::Unit)`, `SysTestCheckInTest`).
   * Placement is measured, not chosen — see applySysTestAttributes.
   */
  attributes: z.array(z.string()).optional(),
  /** Where a systest's fixtures come from: a raw buffer (default) or ATL. */
  arrange: z.enum(['buffer', 'atl']).optional(),
  testTargetType: z.enum(['class', 'table', 'coc', 'event-handler', 'service', 'report-dp']).optional()
    .describe(
      'For the systest pattern: what `name` denotes, which decides the SHAPE of the test. ' +
      '"class" (default) constructs and asserts. "table" emits the buffer shape — initValue(), ' +
      'assertFalse(buffer.validateWrite()) and assertExpectedInfoLogMessage() — for a table rule, ' +
      'including one a CoC class wraps. "coc" tests a class-method wrapper through the BASE class ' +
      '(naming the _Extension class proves nothing about `next`). "event-handler" performs the write ' +
      'and reads back what the handler changed. "service" calls a SysOperation service directly with ' +
      'a hand-built contract (pass the contract class as `baseName`). "report-dp" drives a report data ' +
      'provider directly: contract, processReport(), and the rows read back through the dataset getter ' +
      '(name it in `datasetAccessor` — it is developer-written and cannot be derived). ' +
      'prepare(mode="test") reports which one the target is and emits this parameter for you.'
    ),
  targetObject: z.string().optional()
    .describe('For menu-item pattern: target form/class/report name'),
  datasetAccessor: z.string().optional()
    .describe(
      'For report-dataset-extension: the data provider method that returns the dataset buffer — ' +
      'the one carrying [SRSReportDataSetAttribute(tableStr(<TmpTable>))]. Read it from ' +
      'get_object_info; it cannot be derived from the table name (the platform ships ' +
      '"geAssetBarCodeTmp"). Omit it to get the per-row DataEventHandler shape, which needs no accessor.'
    ),
  documentType: z.string().optional()
    .describe(
      'For report-custom-design: the PrintMgmtDocumentType literal to override, e.g. "SalesOrderInvoice".'
    ),
  designName: z.string().optional()
    .describe(
      'For report-custom-design / report-menu-redirect: the DESIGN name inside the AxReport ' +
      '(usually "Report", but read it — ssrsReportStr checks it at compile time).'
    ),
  serviceMethod: z.string().optional()
    .describe(
      'For sysoperation pattern: the name of the method on the Service class that the Controller will call. ' +
      'Defaults to "process" when omitted. ' +
      'Example: serviceMethod="processOrders" → generates processOrders() on the Service class.'
    ),
  groundingToken: z.string().optional()
    .describe(
      'Provenance token from prepare(mode="change"). Required for extension patterns when ' +
      'GROUNDING_ENFORCE=true. Proves the AI queried the real D365FO codebase before generating code.'
    ),
});

// Templates for NEW elements (name already includes prefix)
const newElementTemplates: Record<string, (name: string) => string> = {
  class: (name) => `
/// <summary>
/// Implements business logic and operations for the ${name} process.
/// TODO: Add a more specific description of what this class is responsible for.
/// </summary>
public class ${name}
{
    public void run()
    {
        // TODO: Implement
    }
}`,

  runnable: (name) => `
/// <summary>
/// Runnable entry point that executes the ${name} operation directly.
/// </summary>
internal final class ${name}
{
    /// <summary>
    /// Entry point called by the menu item. Creates an instance and calls run().
    /// </summary>
    public static void main(Args _args)
    {
        ${name} instance = new ${name}();
        instance.run();
    }

    /// <summary>
    /// Executes the ${name} business logic.
    /// TODO: Add a description of what this method processes.
    /// </summary>
    public void run()
    {
        // TODO: Implement logic
        info(strFmt("Executing %1", classStr(${name})));
    }
}`,

  'data-entity': (name) => `
// ══════════════════════════════════════════════════════════════════
// D365FO Data Entity: ${name}Entity
// ══════════════════════════════════════════════════════════════════
// Data entities are AxDataEntityView XML objects (NOT X++ classes).
// Use d365fo_file(action="create", objectType="data-entity") or the VS designer.
//
// Key properties to set in XML:
//   PublicEntityName:       "${name}"  (OData singular name)
//   PublicCollectionName:   "${name}s" (OData plural name)
//   IsPublic:               Yes  (expose via OData)
//   DataManagementEnabled:  Yes  (enable DMF import/export)
//   EntityCategory:         Master | Transaction | Document | Reference | Parameters | Configuration
//   PrimaryKey:             EntityKey (natural key index, NOT RecId)
//
// Datasource config:
//   Root datasource:  ${name} table (IsReadOnly = No for read-write entity)
//   Join datasources: Additional tables via inner/outer joins
//
// Example computed column (for cross-datasource or calculated fields):
//   private static str computeDisplayName()
//   {
//       return SysComputedColumn::returnField(
//           tableStr(${name}Entity),
//           dataEntityDataSourceStr(${name}Entity, DirPartyTable),
//           fieldStr(DirPartyTable, Name));
//   }
//
// Workflow:
//   1. get_object_info(objectType="data-entity", name="similar entity")  → study structure
//   2. d365fo_file(action="create", objectType="data-entity", ...)  → create file
//   3. After deployment: refresh entity list in Data Management workspace
`,

  'batch-job': (name) => `
/// <summary>
/// Controller that orchestrates the ${name} batch operation.
/// Extends SysOperationServiceController — handles dialog, pack/unpack, and execution mode.
/// </summary>
class ${name}Controller extends SysOperationServiceController
{
    /// <summary>
    /// Entry point called by the menu item action. Launches the SysOperation dialog.
    /// </summary>
    public static void main(Args _args)
    {
        ${name}Controller controller = new ${name}Controller();
        controller.parmArgs(_args);
        controller.parmDialogCaption("${name}");
        controller.startOperation();
    }

    /// <summary>
    /// Constructor — wires up the service class and method.
    /// SysOperationServiceController handles pack/unpack automatically via DataContract.
    /// </summary>
    protected void new()
    {
        super();
        this.parmClassName(classStr(${name}Service));
        this.parmMethodName(methodStr(${name}Service, process));
    }
}

/// <summary>
/// Service class that implements the ${name} batch processing logic.
/// Called by the controller via the SysOperation framework.
/// </summary>
class ${name}Service extends SysOperationServiceBase
{
    /// <summary>
    /// Processes the ${name} batch operation. Called by the controller.
    /// TODO: Add a description of what records or data this processes.
    /// </summary>
    public void process()
    {
        // TODO: Implement batch processing logic
        ttsbegin;

        // Your logic here

        ttscommit;

        info(strFmt("${name} completed successfully"));
    }
}`,
  // sysoperation handled specially in codeGenTool (needs serviceMethod param)
  'ssrs-report-full': ssrsReportFullTemplate,
  'lookup-form': lookupFormTemplate,
  'dialog-box': dialogBoxTemplate,
  'dimension-controller': dimensionControllerTemplate,
  'number-seq-handler': numberSeqHandlerTemplate,
  'display-menu-controller': displayMenuControllerTemplate,
  'data-entity-staging': dataEntityStagingTemplate,
  'service-class-ais': serviceClassAisTemplate,
  'business-event': businessEventTemplate,
  'custom-telemetry': customTelemetryTemplate,
  'feature-class': featureClassTemplate,
  'composite-entity': compositeEntityTemplate,
  'custom-service': customServiceTemplate,
  'er-custom-function': erCustomFunctionTemplate,
};

// Templates for EXTENSION classes: (baseName = element being extended, className = the
// class name, computed by codeGenTool through extensionClassName() so the skeleton names
// exactly what d365fo_file(action="create") will write — see there for why.

function formHandlerTemplate(baseName: string, className: string): string {
  return `
/// <summary>
/// Form extension class for ${baseName}
/// Named by the model's extension-class style — the exact name d365fo_file(action="create") writes.
/// </summary>
[ExtensionOf(formStr(${baseName}))]
final class ${className}
{
    /// <summary>
    /// Form initialization
    /// </summary>
    public void init()
    {
        next init();
        // TODO: Add custom initialization logic
    }

    /// <summary>
    /// Form close
    /// </summary>
    public void close()
    {
        // TODO: Add cleanup logic
        next close();
    }

    // Data source events (activated, written, …): use pattern="form-datasource-extension", or an event
    // handler in an ordinary class. xppbp advises against event handlers in an extension class.
}`;
}

function tableExtensionTemplate(baseName: string, className: string): string {
  return `
/// <summary>
/// Table extension class for ${baseName}
/// Named by the model's extension-class style — the exact name d365fo_file(action="create") writes.
/// </summary>
[ExtensionOf(tableStr(${baseName}))]
final class ${className}
{
    /// <summary>
    /// Validate write
    /// </summary>
    public boolean validateWrite()
    {
        boolean ret = next validateWrite();

        // TODO: Add custom validation

        return ret;
    }

    /// <summary>
    /// Insert event
    /// </summary>
    public void insert()
    {
        // TODO: Add pre-insert logic

        next insert();

        // TODO: Add post-insert logic
    }

    /// <summary>
    /// Update event
    /// </summary>
    public void update()
    {
        // TODO: Add pre-update logic

        next update();

        // TODO: Add post-update logic
    }
}`;
}

function classExtensionTemplate(baseName: string, className: string): string {
  return `
/// <summary>
/// Extension class for ${baseName}
/// Named by the model's extension-class style — the exact name d365fo_file(action="create") writes.
/// </summary>
[ExtensionOf(classStr(${baseName}))]
final class ${className}
{
    // ⚠️  DO NOT add CoC methods before checking the original signature:
    //     ${readMethodCall('class', baseName, '<methodName>')}
    //
    // X++ does NOT support method overloading — two methods with the same name
    // will always cause a compile error, even with different signatures.
    //
    // Instance method CoC template:
    //   public ReturnType methodName(ParamType _param)
    //   {
    //       ReturnType result = next methodName(_param);
    //       return result;
    //   }
    //
    // Static method CoC template:
    //   public static ReturnType methodName(ParamType _param)
    //   {
    //       ReturnType result = next methodName(_param);
    //       return result;
    //   }
}`;
}

function formDataSourceExtensionTemplate(formName: string, className: string, dataSourceName: string): string {
  const dsName = dataSourceName || formName;
  return `
/// <summary>
/// Form data source extension class for ${formName}.${dsName}
/// Named by the model's extension-class style — the exact name d365fo_file(action="create") writes.
/// Use this to wrap data source methods (init, executeQuery, write, delete, validateWrite, active).
/// </summary>
[ExtensionOf(formDataSourceStr(${formName}, ${dsName}))]
final class ${className}
{
    /// <summary>
    /// Data source initialization — runs after the form and data source are ready.
    /// Call next init() first to preserve standard behaviour.
    /// </summary>
    public void init()
    {
        next init();
        // TODO: Add custom data source initialization (e.g. add ranges, set filters)
    }

    /// <summary>
    /// Override the query executed when the data source refreshes.
    /// </summary>
    public void executeQuery()
    {
        // TODO: Modify this.query() before calling next, if needed
        next executeQuery();
    }

    /// <summary>
    /// Called when the active (selected) record changes.
    /// </summary>
    public int active()
    {
        int ret = next active();
        // TODO: React to record selection change
        return ret;
    }

    /// <summary>
    /// Write event — runs when a record is saved from the form.
    /// </summary>
    public void write()
    {
        next write();
        // TODO: Add post-save logic
    }

    /// <summary>
    /// Validate write — add custom business rules before save.
    /// </summary>
    public boolean validateWrite()
    {
        boolean ret = next validateWrite();
        // TODO: if (ret) { /* custom validation */ }
        return ret;
    }
}`;
}

function formControlExtensionTemplate(formName: string, className: string, controlName: string): string {
  const ctrlName = controlName || 'ControlName';
  return `
/// <summary>
/// Form control extension class for ${formName}.${ctrlName}
/// Named by the model's extension-class style — the exact name d365fo_file(action="create") writes.
/// Use this to wrap a specific control's methods (modified, validate, lookup, gotFocus, …).
/// IMPORTANT: Use get_object_info(objectType="form", name="${formName}", options={searchControl:"${ctrlName}"}) first to verify the exact control name.
/// </summary>
[ExtensionOf(formControlStr(${formName}, ${ctrlName}))]
final class ${className}
{
    // Button / CommandButton control: wrap clicked() instead — modified, validate and lookup
    // are for value-bearing controls and never run on a click:
    //   public void clicked()
    //   {
    //       next clicked();
    //       // TODO: Add logic that runs when the button is clicked
    //   }

    /// <summary>
    /// Fires when the control value is changed by the user.
    /// </summary>
    public void modified()
    {
        next modified();
        // TODO: Add logic that reacts to the new value
        //       e.g. filter another field, refresh a data source, trigger a calculation
    }

    /// <summary>
    /// Validate the control value before save.
    /// Return false + error() to block saving.
    /// </summary>
    public boolean validate()
    {
        boolean ret = next validate();

        // TODO: if (ret) { str val = this.valueStr(); /* validate */ }

        return ret;
    }

    /// <summary>
    /// Override the lookup drop-down for this control.
    /// Use SysTableLookup or a custom query.
    /// </summary>
    public void lookup()
    {
        // TODO: Replace with custom lookup, or call next lookup() for standard behaviour
        next lookup();
    }
}`;
}

function mapExtensionTemplate(baseName: string, className: string): string {
  return `
/// <summary>
/// Map extension class for ${baseName}
/// Named by the model's extension-class style — the exact name d365fo_file(action="create") writes.
/// Use this to add or wrap methods on an X++ Map (InventItemOrdered, LogisticsPostalAddress, …).
/// </summary>
[ExtensionOf(mapStr(${baseName}))]
final class ${className}
{
    // ⚠️  Always check the original signature with get_object_info(objectType="map", name="${baseName}") before adding a CoC method.
    //     X++ does NOT support method overloading — duplicate method names always cause compile errors.
    //
    // Instance CoC example:
    //   public str myMethod(str _param)
    //   {
    //       str ret = next myMethod(_param);
    //       // Custom logic here
    //       return ret;
    //   }
    //
    // New helper method (no next required — purely additive):
    //   public str myNewHelper()
    //   {
    //       return this.SomeMapField;
    //   }
}`;
}

/**
 * SysTest case for a target class — the red half of a red/green cycle.
 *
 * Every generated test FAILS on purpose (`this.fail(...)`): a test that passes
 * before the behaviour exists proves nothing, and the framework gives no other
 * signal that the developer has not written the assertion yet.
 *
 * Only API the platform actually has is emitted (read from SysTestCase /
 * SysTestAssert in ApplicationFoundation):
 *  - the asserts come from SysTestAssert, which SysTestCase extends;
 *  - an expected exception is DECLARED with parmExceptionExpected(true) before
 *    the call — there is no assertExpectedException in X++;
 *  - SysTestTarget's second argument is a utilElementType, not a method name
 *    (xppc: "Cannot implicitly convert from type 'str' to type
 *    'Enumeration(utilElementType)'");
 *  - rollback is the framework default, so there is no attribute to add and no
 *    cleanup to write.
 */
/**
 * Merges caller-supplied attributes into the generated class attribute block.
 *
 * Placement is not a style choice and it is not guessed. A census of the 488
 * shipped test classes that mention SysTest (2026-09-02) puts SysTestTarget
 * (15/15), SysTestGranularity (135/136), SysTestCaseConfigurationKeyConstraint
 * (75/75), SysTestCaseUseSingleInstance (28/28) and SysTestCaseDataDependency
 * (7/7) on the CLASS, and SysTestMethod (331/331) plus SysTestCheckInTest
 * (1,616/1,621) on the METHOD. So `attributes` lands on the class, except
 * SysTestCheckInTest, which is routed to the methods where it belongs.
 *
 * The multi-attribute form is the stacked block shipped code uses — one per line
 * inside ONE pair of brackets, comma separated. Separate bracket pairs stacked on
 * a member are a compile error (validator ATTR003), so this never emits them.
 */
export function applySysTestAttributes(code: string, attributes: readonly string[]): string {
  const wanted = attributes.map(a => a.trim()).filter(Boolean);
  if (wanted.length === 0) return code;

  // SysTestCheckInTest marks which TESTS run at check-in, so it goes on the
  // methods. Everything else configures the class.
  const isCheckIn = (a: string) => /^SysTestCheckInTest(Attribute)?$/i.test(a);
  const classAttrs = wanted.filter(a => !isCheckIn(a));
  const methodAttrs = wanted.filter(isCheckIn);

  let out = code;
  if (classAttrs.length > 0) {
    out = out.replace(/^\[(SysTestTarget\([^\n]*?\))\]$/m, (_m, target: string) =>
      `[\n${[target, ...classAttrs].join(',\n')}\n]`);
  }
  if (methodAttrs.length > 0) {
    // `[SysTestMethod]` on its own line becomes `[SysTestMethod, SysTestCheckInTest]`.
    out = out.replace(/^(\s*)\[SysTestMethod\]$/gm, (_m, indent: string) =>
      `${indent}[${['SysTestMethod', ...methodAttrs].join(', ')}]`);
  }
  return out;
}

/**
 * Rewrites the generated Arrange sections to build fixtures through ATL.
 *
 * ATL is the platform's own answer to "arrange", and the part nobody can guess is
 * the tree: `AtlDataRootNode` declares ONE accessor of its own and every module
 * arrives on an extension class in another package, which is why a model without
 * the reference fails on `data.invent()` rather than on the class. The node index
 * is generated from the AOT (scripts/oracles/atlNodes.ts), so the emitted line is
 * read, never composed.
 */
export function applyAtlArrange(code: string, targetTable: string | undefined): string {
  const candidates = targetTable ? atlNodesForTable(targetTable) : [];
  const line = candidates.length > 0
    ? `        ${targetTable} atlRecord = ${atlArrangeLine(candidates[0])};`
    : '';
  const alternatives = candidates.slice(1, 3)
    .map(n => `        //   ${atlArrangeLine(n)}`).join('\n');

  const block = [
    '        // ATL fixture. A validation test does NOT need one — table rules run on an',
    '        // unsaved buffer — so delete this when the buffer below is enough.',
    '        AtlDataRootNode data = AtlDataRootNode::construct();',
    line,
    alternatives ? '        // Other nodes produce the same buffer and are NOT interchangeable:' : '',
    alternatives,
    !targetTable || candidates.length > 0 ? '' :
      `        // ATL ships no node for ${targetTable}: build the buffer directly with initValue().`,
  ].filter(Boolean).join('\n');

  // INSERT after the Arrange comment rather than replacing it. Each template's
  // marker carries the reason that section exists ("an unsaved buffer is enough",
  // "the BASE class"), and replacing the line deleted all of it. The first draft
  // matched `// Arrange$` — anchored at the end — so it replaced nothing at all,
  // which is how the loss was caught before it shipped.
  return code.replace(/^([ \t]*\/\/ Arrange\b.*)$/gm, (_m, marker: string) => `${marker}\n${block}`);
}

function sysTestTemplate(targetClass: string, methods: string[], staticMethods: ReadonlySet<string> = new Set()): string {
  const isStatic = (method: string): boolean => staticMethods.has(method.toLowerCase());
  const testFor = (method: string): string => {
    // (class targets — the table shape is sysTestTableTemplate below)
    const cap = method.charAt(0).toUpperCase() + method.slice(1);
    return `
    /// <summary>
    /// TODO: state the behaviour this pins down, in one sentence.
    /// </summary>
    [SysTestMethod]
    public void test${cap}()
    {
        // Arrange${isStatic(method) ? `
        // TODO: the arguments. ${method} is static, no instance is needed.` : `
        ${targetClass} instance = new ${targetClass}();`}

        // Act
        // TODO: call ${isStatic(method) ? `${targetClass}::` : 'instance.'}${method}(...) and capture the result.

        // Assert
        // TODO: replace with the assertion this test exists for, e.g.
        //   this.assertEquals(expected, actual, 'what should hold');
        this.fail('test${cap} is not implemented yet.');
    }
`;
  };

  const bodies = (methods.length > 0 ? methods : ['behaviour']).map(testFor).join('');
  // Only without a list of methods: with one, the caller said which tests are wanted.
  const rejects = methods.length > 0 ? '' : `
    /// <summary>
    /// Expected exceptions are DECLARED, not asserted: there is no
    /// assertExpectedException in X++.
    /// </summary>
    [SysTestMethod]
    public void testRejectsInvalidInput()
    {
        ${targetClass} instance = new ${targetClass}();

        this.parmExceptionExpected(true);

        // TODO: call the method with input that must be rejected.
        this.fail('testRejectsInvalidInput is not implemented yet.');
    }
`;

  return `
/// <summary>
/// Unit tests for <c>${targetClass}</c>.
/// </summary>
/// <remarks>
/// Every test method runs inside its own transaction, which the framework rolls
/// back afterwards — created records need no cleanup.
/// </remarks>
[SysTestTarget(classStr(${targetClass}), UtilElementType::Class)]
class ${targetClass}Test extends SysTestCase
{
    /// <summary>
    /// Runs before EACH test method. setUpTestCase() runs once for the class.
    /// </summary>
    public void setUp()
    {
        super();

        // TODO: arrange shared fixtures here, or delete this method.
    }
${bodies}${rejects}}`;
}

/**
 * SysTest case for a TABLE method — the shape the daily loop actually needs.
 *
 * The class template above cannot express it. A table's validation rules are not
 * reached through `new X()`: they run on a buffer, they answer with a boolean,
 * and they say why they refused through the infolog rather than by throwing. So
 * a test for `validateWrite` arranges a buffer, calls the method, and asserts
 * BOTH halves — the verdict and the message — or it passes for the wrong reason.
 *
 * Across 1,593 real MCP calls the single most-requested X++ topic was the table
 * CoC contract (validateWrite / next placement / checkFailed / orig()), and this
 * was the one thing the TDD path could not scaffold: both `prepare(mode="test")`
 * and this generator accepted classes only.
 *
 * Every construct below was compiled on the VM before it was written here
 * (`scripts/oracles/probes/coverage-v3b.ts`, probe `TableMethodTest`):
 *  - `UtilElementType::Table` is the right second argument to SysTestTarget;
 *  - `assertExpectedInfoLogMessage(_infoMessage, _message)` exists on SysTestCase
 *    and is called AFTER the act, because it scans the infolog for the text —
 *    which is the resolved LABEL TEXT, not the "@Label:Id" the code passes;
 *  - a buffer needs `initValue()` and no insert: validation runs on an unsaved row.
 */
function sysTestTableTemplate(targetTable: string, methods: string[]): string {
  /** Validation methods answer with a boolean AND an infolog line. */
  const VALIDATION = new Set(['validatewrite', 'validatefield', 'validatedelete']);
  /** Write methods need a transaction and a re-read to prove anything. */
  const WRITE = new Set(['insert', 'update', 'delete']);

  const testFor = (method: string): string => {
    const cap = method.charAt(0).toUpperCase() + method.slice(1);
    const lower = method.toLowerCase();

    if (VALIDATION.has(lower)) {
      const arg = lower === 'validatefield' ? `fieldNum(${targetTable}, <Field>)` : '';
      return `
    /// <summary>
    /// TODO: name the rule this pins down — "rejects a downgrade", not "tests ${method}".
    /// </summary>
    [SysTestMethod]
    public void test${cap}Rejects()
    {
        // Arrange — an unsaved buffer is enough; validation does not need a row.
        ${targetTable} ${lcFirst(targetTable)};

        ${lcFirst(targetTable)}.initValue();
        // TODO: set the fields that make the rule fire, and only those.

        // Act + Assert — the verdict…
        this.assertFalse(${lcFirst(targetTable)}.${method}(${arg}), '${method} must reject this row');

        // …and the reason. Pass the RESOLVED label text: the assertion scans the
        // infolog, which holds the text, not the "@Label:Id" the rule passed.
        this.assertExpectedInfoLogMessage('TODO: the text the rule writes');
    }

    /// <summary>
    /// The other half: a row that must be ACCEPTED. Without it a rule that
    /// refuses everything passes the test above.
    /// </summary>
    [SysTestMethod]
    public void test${cap}Accepts()
    {
        ${targetTable} ${lcFirst(targetTable)};

        ${lcFirst(targetTable)}.initValue();
        // TODO: set a valid combination.

        this.assertTrue(${lcFirst(targetTable)}.${method}(${arg}), '${method} must accept a valid row');
    }
`;
    }

    if (WRITE.has(lower)) {
      return `
    /// <summary>
    /// TODO: state what ${method}() must do beyond writing the row.
    /// </summary>
    [SysTestMethod]
    public void test${cap}()
    {
        ${targetTable} ${lcFirst(targetTable)};
        ${targetTable} reread;

        ttsbegin;
        ${lcFirst(targetTable)}.initValue();
        // TODO: set the fields the logic reads.
        ${lcFirst(targetTable)}.${method}();
        ttscommit;

        // Prove it from the DATABASE, not from the buffer in hand.
        select firstonly reread
            where reread.RecId == ${lcFirst(targetTable)}.RecId;

        // TODO: assert what ${method}() defaulted, stamped or cascaded.
        this.fail('test${cap} is not implemented yet.');
    }
`;
    }

    return `
    /// <summary>
    /// TODO: state the behaviour this pins down, in one sentence.
    /// </summary>
    [SysTestMethod]
    public void test${cap}()
    {
        ${targetTable} ${lcFirst(targetTable)};

        ${lcFirst(targetTable)}.initValue();
        // TODO: arrange the fields ${method}() reads, then call it.

        // TODO: replace with the assertion this test exists for.
        this.fail('test${cap} is not implemented yet.');
    }
`;
  };

  const bodies = (methods.length > 0 ? methods : ['validateWrite']).map(testFor).join('');

  return `
/// <summary>
/// Unit tests for the table methods of <c>${targetTable}</c>.
/// </summary>
/// <remarks>
/// Each test runs in its own transaction, which the framework rolls back — rows
/// created here need no cleanup. Table VALIDATION runs on an unsaved buffer, so
/// most of these tests never touch the database at all.
/// </remarks>
[SysTestTarget(tableStr(${targetTable}), UtilElementType::Table)]
class ${targetTable}Test extends SysTestCase
{
    /// <summary>
    /// Runs before EACH test method. setUpTestCase() runs once for the class.
    /// </summary>
    public void setUp()
    {
        super();

        // TODO: arrange shared fixtures here, or delete this method.
    }
${bodies}}`;
}

/**
 * SysTest for a CHAIN OF COMMAND wrapper on a class method.
 *
 * The shape is not the plain class shape, and the difference is the whole point:
 * **a CoC test never names the wrapper**. CoC is transparent at the call site, so
 * the test constructs the BASE class, calls the (now-wrapped) method and asserts
 * the transform is observable. That is the behavioural signal a golden diff
 * cannot give - a golden judges the wrapper SHAPE, not that `next` is actually
 * reached and its result used.
 *
 * Promoted from `eval/systests/L2-coc-extension.xml`, which ran under
 * SysTestConsole on 2026-08-31 and passed 2/2. The second method is not padding:
 * a wrapper that ignores `next` and returns a constant passes the first assertion
 * alone, so a second input has to prove the base value survives.
 */
function sysTestCocTemplate(baseClass: string, methods: string[]): string {
  const testFor = (method: string): string => {
    const cap = method.charAt(0).toUpperCase() + method.slice(1);
    return `
    /// <summary>
    /// TODO: state what the wrapper ADDS, e.g. "appends the verified suffix".
    /// </summary>
    [SysTestMethod]
    public void test${cap}IsWrapped()
    {
        // Arrange - the BASE class. Naming the _Extension class here would test
        // nothing: CoC is transparent, and a wrapper is only observable through
        // the method it wraps.
        ${baseClass} instance = new ${baseClass}();

        // Act
        // TODO: call instance.${method}(...) with an input the wrapper transforms.

        // Assert - the transformed value, not merely "not empty".
        this.fail('test${cap}IsWrapped is not implemented yet.');
    }

    /// <summary>
    /// The base value survives. Without this, a wrapper that ignores next and
    /// returns a constant passes the test above.
    /// </summary>
    [SysTestMethod]
    public void test${cap}PreservesBaseValueForDifferentInput()
    {
        ${baseClass} instance = new ${baseClass}();

        // TODO: a DIFFERENT input, asserting the base part is carried through
        // unchanged and only the wrapper contribution is added.
        this.fail('test${cap}PreservesBaseValueForDifferentInput is not implemented yet.');
    }
`;
  };

  const bodies = (methods.length > 0 ? methods : ['wrappedMethod']).map(testFor).join('');

  return `
/// <summary>
/// Runtime tests for the Chain of Command wrapper on <c>${baseClass}</c>.
/// </summary>
/// <remarks>
/// The wrapper class is deliberately not referenced: CoC is transparent at the
/// call site, so these tests exercise the base class and observe the wrapper
/// through its effect. Remove the wrapper and they must fail - that is what
/// proves they test the wrapper at all.
/// </remarks>
[SysTestTarget(classStr(${baseClass}), UtilElementType::Class)]
class ${baseClass}CocTest extends SysTestCase
{
${bodies}}`;
}

/**
 * SysTest for a table DATA EVENT HANDLER.
 *
 * An event handler fires out of band: it cannot return a value or block the call
 * the way a CoC wrapper can, so the only way to see it is to perform the write
 * and read back what it changed. A golden diff can confirm the handler class and
 * its attribute exist with the right signature; it cannot confirm the default is
 * ever applied.
 *
 * Promoted from `eval/systests/L2-event-handler-basic.xml` (ran 2026-08-31,
 * passed 2/2). Both halves are needed: the handler must fire when it should AND
 * leave an explicit value alone, or a handler that overwrites unconditionally
 * passes the first test.
 */
function sysTestEventHandlerTemplate(targetTable: string, methods: string[]): string {
  const buffer = lcFirst(targetTable);
  const testFor = (event: string): string => {
    const cap = event.charAt(0).toUpperCase() + event.slice(1);
    return `
    /// <summary>
    /// TODO: state the rule, e.g. "a blank Subject is defaulted on insert".
    /// </summary>
    [SysTestMethod]
    public void test${cap}AppliesTheRule()
    {
        ${targetTable} ${buffer};

        // Arrange - set the key and LEAVE BLANK the field the handler fills.
        // TODO: set the mandatory fields, and only those.
        ${buffer}.insert();

        // Assert on the buffer AFTER the write: the handler mutated it in place.
        this.fail('test${cap}AppliesTheRule is not implemented yet.');
    }

    /// <summary>
    /// An explicit value is left untouched. Without this, a handler that
    /// overwrites unconditionally passes the test above.
    /// </summary>
    [SysTestMethod]
    public void test${cap}PreservesAnExplicitValue()
    {
        ${targetTable} ${buffer};

        // TODO: set the field the handler would default, to a distinct value.
        ${buffer}.insert();

        this.fail('test${cap}PreservesAnExplicitValue is not implemented yet.');
    }
`;
  };

  const bodies = (methods.length > 0 ? methods : ['inserting']).map(testFor).join('');

  return `
/// <summary>
/// Runtime tests for the data event handlers on <c>${targetTable}</c>.
/// </summary>
/// <remarks>
/// Each test runs in its own transaction, which the framework rolls back - the
/// rows inserted here need no cleanup. The handler is observed through its
/// EFFECT, never referenced by name: an event handler cannot return a value, so
/// performing the write is the only way to see it run.
/// </remarks>
[SysTestTarget(tableStr(${targetTable}), UtilElementType::Table)]
class ${targetTable}EventTest extends SysTestCase
{
${bodies}}`;
}

/**
 * SysTest for a SysOperation SERVICE method.
 *
 * The service is called DIRECTLY, bypassing the controller, the dialog and the
 * batch queue - exactly as a unit test should, and exactly what makes it fast and
 * deterministic. A golden diff can confirm the method exists with the right
 * signature; only this can confirm the arithmetic.
 *
 * Promoted from `eval/systests/L3-batch-basic.xml` (ran 2026-08-31, passed 2/2).
 * The contract class is a PARAMETER, never derived: the sysoperation scaffold
 * emits `{N}DataContract` while hand-written services commonly use `{N}Contract`,
 * and guessing produces a class that does not exist.
 */
function sysTestServiceTemplate(serviceClass: string, contractClass: string, methods: string[]): string {
  const testFor = (method: string): string => {
    const cap = method.charAt(0).toUpperCase() + method.slice(1);
    return `
    /// <summary>
    /// TODO: state the rule as an equation, e.g. "10 * 3 = 30".
    /// </summary>
    [SysTestMethod]
    public void test${cap}()
    {
        // Arrange - the contract carries every input; there is no dialog here.
        ${contractClass} contract = new ${contractClass}();
        // TODO: contract.parmSomething(<value>);

        ${serviceClass} service = new ${serviceClass}();

        // Act - call the service method directly, not through the controller.
        // TODO: capture the result of service.${method}(contract).

        // Assert
        this.fail('test${cap} is not implemented yet.');
    }

    /// <summary>
    /// A second input, so the test pins an equation rather than one constant.
    /// </summary>
    [SysTestMethod]
    public void test${cap}WithDifferentInputs()
    {
        ${contractClass} contract = new ${contractClass}();
        // TODO: different values, a different expected result.

        ${serviceClass} service = new ${serviceClass}();

        this.fail('test${cap}WithDifferentInputs is not implemented yet.');
    }
`;
  };

  const bodies = (methods.length > 0 ? methods : ['process']).map(testFor).join('');

  return `
/// <summary>
/// Unit tests for the SysOperation service <c>${serviceClass}</c>.
/// </summary>
/// <remarks>
/// The service is exercised directly with a hand-built contract: no controller,
/// no dialog, no batch. That is what keeps these tests fast and deterministic -
/// the plumbing is the framework business, the arithmetic is yours.
/// </remarks>
[SysTestTarget(classStr(${serviceClass}), UtilElementType::Class)]
class ${serviceClass}Test extends SysTestCase
{
${bodies}}`;
}

/**
 * SysTest for a report DATA PROVIDER.
 *
 * A report has two halves and only one of them is testable here. The X++ half
 * ends when the provider has staged its rows; everything after that is RDL, and
 * whether the design binds a field is a question for the Report Designer. So the
 * test constructs the provider, hands it a contract, calls `processReport()` and
 * reads the rows back through the dataset getter — which is exactly the boundary
 * the framework itself uses.
 *
 * Compiler-verified before it was written (probe `coverage-v4g.ts`):
 * `processReport()` is callable from outside, `parmQuery(new Query())` compiles,
 * and the dataset getter returns the temp-table buffer.
 *
 * The accessor is a PARAMETER and is never derived. `SrsReportDataProviderBase`
 * has eleven members and none of them is a `getTmp*`: the getter is written by
 * the developer and carries `[SRSReportDataSetAttribute]`. The platform ships
 * `geAssetBarCodeTmp` — a typo, and a permanent one — which is why the
 * `report-dataset-extension` pattern already takes the same name as input rather
 * than guessing it.
 */
function sysTestReportDpTemplate(
  dpClass: string,
  contractClass: string,
  accessor: string,
  tmpBuffer: string,
  methods: string[],
): string {
  const testFor = (method: string): string => {
    const cap = method.charAt(0).toUpperCase() + method.slice(1);
    return `
    /// <summary>
    /// TODO: state what this run must produce, e.g. "one row per posted invoice".
    /// </summary>
    [SysTestMethod]
    public void test${cap}StagesRows()
    {
        // Arrange - the contract carries every input the dialog would have
        // collected. There is no controller here and no render request.
        ${contractClass} contract = new ${contractClass}();
        // TODO: contract.parmSomething(<value>);

        ${dpClass} dp = new ${dpClass}();
        dp.parmDataContract(contract);

        // Act - processReport() is the entry point the framework calls, and it
        // is callable directly (compiler-verified).
        dp.processReport();

        // Assert - read the rows back through the DATASET GETTER, the method
        // carrying [SRSReportDataSetAttribute]. That is the contract the RDL
        // consumes, so it is the thing worth asserting.
        ${tmpBuffer} staged = dp.${accessor}();

        this.fail('test${cap}StagesRows is not implemented yet.');
    }

    /// <summary>
    /// The empty case. A provider that stages rows unconditionally passes the
    /// test above, so one input that must produce NOTHING is what pins it.
    /// </summary>
    [SysTestMethod]
    public void test${cap}StagesNothingWhenThereIsNoData()
    {
        ${contractClass} contract = new ${contractClass}();
        // TODO: values that select no source rows.

        ${dpClass} dp = new ${dpClass}();
        dp.parmDataContract(contract);
        dp.processReport();

        ${tmpBuffer} staged = dp.${accessor}();

        this.fail('test${cap}StagesNothingWhenThereIsNoData is not implemented yet.');
    }
`;
  };

  const bodies = (methods.length > 0 ? methods : ['processReport']).map(testFor).join('');

  return `
/// <summary>
/// Unit tests for the report data provider <c>${dpClass}</c>.
/// </summary>
/// <remarks>
/// The provider is exercised directly: a hand-built contract, processReport(),
/// and the dataset getter. No controller, no dialog, no SSRS render request -
/// which is what makes this fast, deterministic, and able to fail for exactly
/// one reason. What it does NOT cover is the design: whether the RDL binds these
/// fields is a question for the Report Designer, not for a SysTest.
/// </remarks>
[SysTestTarget(classStr(${dpClass}), UtilElementType::Class)]
class ${dpClass}Test extends SysTestCase
{
${bodies}}`;
}

/** `CustTable` → `custTable`, the buffer name the platform's own code uses. */
function lcFirst(name: string): string {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

/** (baseName, className); event-handler, which is no extension class, is eventHandlerTemplate. */
const extensionTemplates: Record<string, (baseName: string, className: string) => string> = {
  'form-handler': formHandlerTemplate,
  'table-extension': tableExtensionTemplate,
  'class-extension': classExtensionTemplate,
  'map-extension': mapExtensionTemplate,
};

/**
 * Add columns to a STANDARD report's dataset, without touching the RDP class,
 * its temp table or the report.
 *
 * Two shapes, because the choice is real and the knowledge base draws the same
 * line: a BULK pass over the finished temp table (one lookup for the whole set)
 * when the caller can name the provider's dataset accessor, and a per-ROW
 * handler when it cannot — the row handler needs no accessor at all.
 *
 * The accessor is a parameter rather than something derived from the temp table
 * name because it CANNOT be derived: the platform's own AssetBarCodeDP spells
 * its getter `geAssetBarCodeTmp`, a shipped typo. Guessing it would produce a
 * scaffold that looks right and does not compile.
 *
 * Both shapes were compiled against AssetBarCodeDP / AssetBarCodeTmp on the VM.
 */
function reportDatasetExtensionTemplate(
  dpClass: string,
  prefix: string,
  tmpTable: string,
  datasetAccessor?: string,
): string {
  const className = `${dpClass}${prefix}_EventHandler`;

  if (!datasetAccessor) {
    return `
/// <summary>
/// Fills the column(s) this model added to <c>${tmpTable}</c>, one row at a time.
/// </summary>
/// <remarks>
/// This shape needs no accessor on <c>${dpClass}</c>, which makes it the safe
/// default. For a lookup that could be done ONCE for the whole set, pass
/// datasetAccessor instead and get the bulk post-handler.
/// </remarks>
public final class ${className}
{
    /// <summary>
    /// Runs for each row the provider inserts, before it reaches the database.
    /// </summary>
    /// <param name = "_sender">The buffer being inserted.</param>
    /// <param name = "_e">The event arguments.</param>
    [DataEventHandler(tableStr(${tmpTable}), DataEventType::Inserting)]
    public static void ${tmpTable}_onInserting(Common _sender, DataEventArgs _e)
    {
        ${tmpTable} row = _sender as ${tmpTable};

        if (!row)
        {
            return;
        }

        // TODO: set the field(s) your table extension added to ${tmpTable}.
        // Everything the standard provider computed is already on the buffer.
    }
}`;
  }

  return `
/// <summary>
/// Fills the column(s) this model added to <c>${tmpTable}</c>, after
/// <c>${dpClass}</c> has finished building its rows.
/// </summary>
/// <remarks>
/// One pass over the finished temp table, which beats a lookup per row. For a
/// per-row CALCULATION use the DataEventHandler shape instead (omit
/// datasetAccessor).
/// </remarks>
public final class ${className}
{
    /// <summary>
    /// Runs after the standard provider has populated its dataset.
    /// </summary>
    /// <param name = "_args">The call this handler is wrapped around.</param>
    /// <remarks>
    /// The parameter type is fixed: anything but XppPrePostArgs is a COMPILE
    /// error ("cannot be used as an event handler ... because the parameter
    /// profile does not match"). getThis() is typed Object, so the provider is
    /// downcast before use, and the temp table instance is SHARED through
    /// linkPhysicalTableInstance — a buffer merely declared here would be a
    /// different, empty table, and this handler would appear to work while
    /// updating nothing.
    /// </remarks>
    [PostHandlerFor(classStr(${dpClass}), methodStr(${dpClass}, processReport))]
    public static void ${dpClass}_Post_processReport(XppPrePostArgs _args)
    {
        ${dpClass} dataProvider = _args.getThis() as ${dpClass};
        ${tmpTable} providerRows;
        ${tmpTable} tmpUpdate;

        if (!dataProvider)
        {
            return;
        }

        providerRows = dataProvider.${datasetAccessor}();
        tmpUpdate.linkPhysicalTableInstance(providerRows);

        ttsbegin;

        while select forupdate tmpUpdate
        {
            // TODO: set the field(s) your table extension added to ${tmpTable}.
            tmpUpdate.update();
        }

        ttscommit;
    }
}`;
}

/**
 * Give a STANDARD report a custom DESIGN: a controller that runs your copy of
 * the report, and the print-management delegate that makes the document type
 * resolve to it.
 *
 * `main()` is the shape shipped controllers actually use — parmArgs +
 * parmReportName + startOperation. There is no `initArgs` on
 * SrsReportRunController or anywhere in its hierarchy; the knowledge base said
 * there was, and the platform disagreed.
 */
function reportCustomDesignTemplate(
  standardReport: string,
  prefix: string,
  baseController: string,
  documentType: string,
  designName: string,
  customReport = `${prefix}${standardReport}`,
): string {
  return `
// ── 1. Controller — runs YOUR copy of the report ────────────────────────
/// <summary>
/// Runs this model's own design of <c>${standardReport}</c>.
/// </summary>
/// <remarks>
/// Duplicate ${standardReport} into this model and rename the copy to
/// ${customReport} FIRST. The second argument of ssrsReportStr is the DESIGN
/// name inside that report — read it off the AxReport rather than assuming
/// "Report"; it is compile-time checked, so a wrong one fails the build.
/// The copy keeps consuming the STANDARD data contract and data provider, which
/// is the point of duplicating the design rather than the whole solution.
/// </remarks>
public class ${customReport}Controller extends ${baseController}
{
    /// <summary>
    /// Entry point for the menu item.
    /// </summary>
    /// <param name = "_args">The arguments the menu item was started with.</param>
    public static void main(Args _args)
    {
        ${customReport}Controller controller = new ${customReport}Controller();

        controller.parmArgs(_args);
        controller.parmReportName(ssrsReportStr(${customReport}, ${designName}));
        controller.startOperation();
    }
}

// ── 2. Print management — map the document type to YOUR design ──────────
/// <summary>
/// Points ${documentType} at this model's design.
/// </summary>
/// <remarks>
/// PrintMgmtDocType exposes seven delegates, all with this same
/// (PrintMgmtDocumentType, EventHandlerResult) shape. Answer ONLY the document
/// types you are replacing and leave the rest to the platform.
/// </remarks>
public final class ${customReport}PrintMgmtHandler
{
    /// <summary>
    /// Supplies the report format for the document type this model overrides.
    /// </summary>
    /// <param name = "_docType">The document type being resolved.</param>
    /// <param name = "_result">Carries the answer back to the framework.</param>
    [SubscribesTo(classStr(PrintMgmtDocType), delegateStr(PrintMgmtDocType, getDefaultReportFormatDelegate))]
    public static void getDefaultReportFormatDelegate(
        PrintMgmtDocumentType _docType,
        EventHandlerResult    _result)
    {
        switch (_docType)
        {
            case PrintMgmtDocumentType::${documentType}:
                _result.result(ssrsReportStr(${customReport}, ${designName}));
                break;
        }
    }
}

// ── 3. Menu item — the metadata half, which is NOT X++ ──────────────────
// Extend the standard output menu item and point it at ${customReport}Controller:
//   d365fo_file(action="create", objectType="menu-item-output-extension",
//               objectName="<StandardMenuItem>")
// then modify its Object property. Without this the menu item still starts the
// standard controller and the two classes above never run.`;
}

/**
 * Redirect an EXISTING report run at your own design without editing the menu
 * item or hunting down callers: a post-handler on the controller's static
 * construct(), which is the light-touch variant of the custom-design recipe.
 *
 * Only works when the controller HAS a static construct() — many do not (
 * AssetBarCodeController does not; SalesInvoiceController does). Check with
 * get_object_info before generating, or use the menu-item extension instead.
 */
function reportMenuRedirectTemplate(
  controllerClass: string,
  prefix: string,
  customReport: string,
  designName: string,
): string {
  return `
/// <summary>
/// Sends <c>${controllerClass}</c> to this model's report design.
/// </summary>
/// <remarks>
/// The lighter half of the custom-design recipe: no menu item is touched and no
/// caller has to change, because every route into the report goes through
/// construct(). It requires a STATIC construct() on the controller — confirm it
/// exists with get_object_info first; the intrinsic fails the build otherwise.
/// </remarks>
public final class ${controllerClass}${prefix}_EventHandler
{
    /// <summary>
    /// Repoints the freshly constructed controller at this model's design.
    /// </summary>
    /// <param name = "_args">The call this handler is wrapped around.</param>
    [PostHandlerFor(classStr(${controllerClass}), staticMethodStr(${controllerClass}, construct))]
    public static void ${controllerClass}_Post_construct(XppPrePostArgs _args)
    {
        SrsReportRunController controller = _args.getReturnValue() as SrsReportRunController;

        if (controller)
        {
            controller.parmReportName(ssrsReportStr(${customReport}, ${designName}));
        }
    }
}`;
}

// SysOperation pattern: 3 classes (DataContract + Controller + Service)
function sysOperationTemplate(name: string, serviceMethod = 'process'): string {
  return `
// ── 1. DataContract ─────────────────────────────────────────────────────
/// <summary>
/// Data contract for the ${name} SysOperation. Stores user-supplied parameters
/// that are serialized between the dialog and the service class.
/// </summary>
[DataContractAttribute]
public final class ${name}DataContract
{
    TransDate   transDate;

    [DataMemberAttribute('TransDate'),
     SysOperationLabelAttribute(literalStr("Transaction date"))]
    public TransDate parmTransDate(TransDate _transDate = transDate)
    {
        transDate = _transDate;
        return transDate;
    }
}

// ── 2. Controller ────────────────────────────────────────────────────────
/// <summary>
/// Controller for ${name} — wires service class and method via new() override.
/// This is the standard D365FO pattern (used in ApplicationSuite).
/// </summary>
class ${name}Controller extends SysOperationServiceController
{
    /// <summary>
    /// Wires up the service class and method. The parent class SysOperationServiceController
    /// handles dialog building, pack/unpack, and execution mode automatically.
    /// </summary>
    protected void new()
    {
        super();
        this.parmClassName(classStr(${name}Service));
        this.parmMethodName(methodStr(${name}Service, ${serviceMethod}));
        this.parmExecutionMode(SysOperationExecutionMode::Synchronous);
    }

    protected ClassDescription defaultCaption()
    {
        return "${name}";
    }

    public static void main(Args _args)
    {
        ${name}Controller controller = new ${name}Controller();
        controller.parmArgs(_args);
        controller.startOperation();
    }
}

// ── 3. Service ───────────────────────────────────────────────────────────
/// <summary>
/// Service class that contains the business logic for the ${name} operation.
/// The controller calls the method below.
/// TODO: Add a description of what data or records this operation processes.
/// </summary>
class ${name}Service extends SysOperationServiceBase
{
    /// <summary>
    /// Business logic entry point called by the controller.
    /// </summary>
    public void ${serviceMethod}(${name}DataContract _contract)
    {
        TransDate transDate = _contract.parmTransDate();

        // TODO: Implement business logic
        ttsbegin;

        ttscommit;
    }
}`;
}

/** The events the skeleton handles when the caller names none. */
const DEFAULT_TABLE_EVENTS = ['Inserted', 'ValidatedWrite'];

/**
 * The event arguments each kind of event brings, as the handlers in Application Suite read them
 * (ValidateEventArgs in 40 of 46 handlers, ValidateFieldEventArgs in 17 of 19). The others get
 * DataEventArgs, which says nothing more.
 */
function eventArgsOf(event: string): { type: string; field?: 'parmFieldId' | 'parmFieldName' } | null {
  if (/^Validat(?:ing|ed)(?:Write|Delete)$/.test(event)) return { type: 'ValidateEventArgs' };
  if (/^Validat(?:ing|ed)Field$/.test(event)) return { type: 'ValidateFieldEventArgs', field: 'parmFieldId' };
  if (/^Validat(?:ing|ed)FieldValue$/.test(event)) return { type: 'ValidateFieldValueEventArgs', field: 'parmFieldName' };
  if (/^Modif(?:ying|ied)Field$/.test(event)) return { type: 'ModifyFieldEventArgs', field: 'parmFieldId' };
  if (/^Modif(?:ying|ied)FieldValue$/.test(event)) return { type: 'ModifyFieldValueEventArgs', field: 'parmFieldName' };
  return null;
}

function tableEventHandlerMethod(table: string, event: string): string {
  const args = eventArgsOf(event);
  const validates = event.startsWith('Validat');
  const varName = validates ? 'validateArgs' : 'modifyArgs';
  const lines = [`${table} record = _sender as ${table};`];
  if (args) lines.push(`${args.type} ${varName} = _e as ${args.type};`);
  if (validates) lines.push('boolean result = validateArgs.parmValidateResult();');
  lines.push('');
  const todo = validates ? '// TODO: Add validation logic, e.g. result = checkFailed("@MyModel:Reason");' : '// TODO: Add event handling logic';
  const condition = args?.field
    ? `${varName}.${args.field}() == ${args.field === 'parmFieldId' ? 'fieldNum' : 'fieldStr'}(${table}, RecId)`
    : '';
  const test = [validates ? 'result' : '', condition].filter(Boolean).join(' && ');
  if (condition) lines.push('// TODO: replace RecId with the field to react to.');
  if (test) lines.push(`if (${test})`, '{', `    ${todo}`, '}');
  else lines.push(todo);
  if (validates) lines.push('', 'validateArgs.parmValidateResult(result);');
  return `    /// <summary>
    /// Handles the ${event} data event of ${table}.
    /// </summary>
    /// <param name="_sender">The record that raised the event.</param>
    /// <param name="_e">The arguments of the event.</param>
    [DataEventHandler(tableStr(${table}), DataEventType::${event})]
    public static void ${table}_on${event}(Common _sender, DataEventArgs _e)
    {
${lines.map(l => (l ? `        ${l}` : '')).join('\n')}
    }`;
}

// Event handler pattern: one [DataEventHandler] method per event
function eventHandlerTemplate(baseName: string, events: readonly string[]): string {
  return `
/// <summary>
/// Event handler class for ${baseName} data events.
/// Uses [DataEventHandler] for table events.
/// For custom delegates, use [SubscribesTo(tableStr(X), delegateStr(X, myDelegate))] instead.
/// </summary>
public final class ${baseName}EventHandler
{
${events.map(event => tableEventHandlerMethod(baseName, event)).join('\n\n')}
}`;
}

/** The events asked for, spelled as in DataEventType; the ones it does not have for a table in `unknown`. */
function requestedTableEvents(asked: string | string[] | undefined): { events: string[]; unknown: string[] } {
  const names = (typeof asked === 'string' ? asked.split(',') : asked ?? []).map(e => e.trim()).filter(Boolean);
  if (names.length === 0) return { events: DEFAULT_TABLE_EVENTS, unknown: [] };
  const events: string[] = [];
  const unknown: string[] = [];
  for (const name of names) {
    const key = eventKey(name.replace(/^DataEventType::/i, ''));
    const event = TABLE_EVENTS.find(e => e.toLowerCase() === key);
    if (!event) unknown.push(name);
    else if (!events.includes(event)) events.push(event);
  }
  return { events, unknown };
}

// Security privilege XML pattern
function securityPrivilegeXmlTemplate(name: string, targetMenuItemName: string): string {
  const viewName = name.endsWith('View') ? name : `${name}View`;
  const maintainName = name.endsWith('Maintain') ? name : `${name}Maintain`;
  // File 1: ViewName.xml
  const viewXml = `<?xml version="1.0" encoding="utf-8"?>
<AxSecurityPrivilege xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${viewName}</Name>
\t<Label>@TODO:LabelId_View</Label>
\t<DataEntityPermissions />
\t<DirectAccessPermissions />
\t<EntryPoints>
\t\t<AxSecurityEntryPointReference>
\t\t\t<Name>${targetMenuItemName}</Name>
\t\t\t<Grant>
\t\t\t\t<Read>Allow</Read>
\t\t\t</Grant>
\t\t\t<ObjectName>${targetMenuItemName}</ObjectName>
\t\t\t<ObjectType>MenuItemDisplay</ObjectType>
\t\t\t<Forms />
\t\t</AxSecurityEntryPointReference>
\t</EntryPoints>
\t<FormControlOverrides />
</AxSecurityPrivilege>`;
  // File 2: MaintainName.xml
  const maintainXml = `<?xml version="1.0" encoding="utf-8"?>
<AxSecurityPrivilege xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${maintainName}</Name>
\t<Label>@TODO:LabelId_Maintain</Label>
\t<DataEntityPermissions />
\t<DirectAccessPermissions />
\t<EntryPoints>
\t\t<AxSecurityEntryPointReference>
\t\t\t<Name>${targetMenuItemName}</Name>
\t\t\t<Grant>
\t\t\t\t<Correct>Allow</Correct>
\t\t\t\t<Create>Allow</Create>
\t\t\t\t<Delete>Allow</Delete>
\t\t\t\t<Read>Allow</Read>
\t\t\t\t<Update>Allow</Update>
\t\t\t</Grant>
\t\t\t<ObjectName>${targetMenuItemName}</ObjectName>
\t\t\t<ObjectType>MenuItemDisplay</ObjectType>
\t\t\t<Forms />
\t\t</AxSecurityEntryPointReference>
\t</EntryPoints>
\t<FormControlOverrides />
</AxSecurityPrivilege>`;
  return `<!-- FILE 1: ${viewName}.xml (Read access) -->\n${viewXml}\n\n<!-- FILE 2: ${maintainName}.xml (Update/Create/Delete access) -->\n${maintainXml}`;
}

// Menu item XML pattern
function menuItemXmlTemplate(name: string, itemType: string, targetObject: string): string {
  const elemName = itemType === 'action' ? 'AxMenuItemAction'
    : itemType === 'output' ? 'AxMenuItemOutput'
    : 'AxMenuItemDisplay';
  // ObjectType rules (from real D365FO XML files):
  //   action  → always "Class"
  //   output  → "Class" (default for controller pattern) or "SSRSReport"; never "Report"
  //   display → OMIT when targeting a Form (implicit default); use "Class" for analytics/class targets
  let objectTypeXml: string;
  if (itemType === 'action') {
    objectTypeXml = '\n\t<ObjectType>Class</ObjectType>';
  } else if (itemType === 'output') {
    objectTypeXml = '\n\t<ObjectType>Class</ObjectType>';
  } else {
    // display — omit ObjectType (targets a form by default)
    objectTypeXml = '';
  }
  return `<?xml version="1.0" encoding="utf-8"?>
<${elemName} xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">
\t<Name>${name}</Name>
\t<Label>@TODO:LabelId</Label>
\t<Object>${targetObject}</Object>${objectTypeXml}
</${elemName}>`;
}

// SSRS Report Full pattern: DataContract + DP + Controller + TmpTable note
function ssrsReportFullTemplate(name: string): string {
  return `// ══════════════════════════════════════════════════════════════════
// SSRS Report: ${name}
// 5 objects required (use d365fo_file(action="create") for each):
//   1. ${name}TmpTable  — TempDB table (objectType="table", tableType="TempDB")
//   2. ${name}Contract  — DataContract class (below)
//   3. ${name}DP        — Data Provider class (below)
//   4. ${name}Controller — Report controller (below)
//   5. ${name}.xml      — AxReport with RDL design (use generate_object(mode="scaffold", objectType="report"))
// ══════════════════════════════════════════════════════════════════

// ── 1. DataContract ─────────────────────────────────────────────────────────
/// <summary>
/// Data contract for the ${name} SSRS report. Holds filter parameters shown in the dialog.
/// </summary>
[DataContractAttribute]
public final class ${name}Contract
{
    FromDate    fromDate;
    ToDate      toDate;

    [DataMemberAttribute('FromDate'),
     SysOperationLabelAttribute(literalStr("From date"))]
    public FromDate parmFromDate(FromDate _fromDate = fromDate)
    {
        fromDate = _fromDate;
        return fromDate;
    }

    [DataMemberAttribute('ToDate'),
     SysOperationLabelAttribute(literalStr("To date"))]
    public ToDate parmToDate(ToDate _toDate = toDate)
    {
        toDate = _toDate;
        return toDate;
    }
}

// ── 2. Data Provider ────────────────────────────────────────────────────────
/// <summary>
/// Data provider for the ${name} SSRS report. Fills the TmpTable used as the report dataset.
/// </summary>
[SRSReportParameterAttribute(classStr(${name}Contract))]
public class ${name}DP extends SRSReportDataProviderBase
{
    ${name}TmpTable tmpTable;

    [SRSReportDataSetAttribute(tableStr(${name}TmpTable))]
    public ${name}TmpTable get${name}TmpTable()
    {
        select * from tmpTable;
        return tmpTable;
    }

    public void processReport()
    {
        ${name}Contract contract = this.parmDataContract() as ${name}Contract;
        // ✅ Assign filter values to variables before using in WHERE
        FromDate fromDate = contract.parmFromDate();
        ToDate   toDate   = contract.parmToDate();

        delete_from tmpTable;

        // TODO: SourceTable and the fields are placeholders for your table
        SourceTable sourceTable;

        insert_recordset tmpTable (Field1, Field2)
            select Field1, Field2
            from sourceTable
            where sourceTable.TransDate >= fromDate
               && sourceTable.TransDate <= toDate;
    }
}

// ── 3. Controller ────────────────────────────────────────────────────────────
/// <summary>
/// Controller that binds the ${name} SSRS report to its contract and launches the dialog.
/// </summary>
public class ${name}Controller extends SrsReportRunController
{
    public static void main(Args _args)
    {
        ${name}Controller controller = new ${name}Controller();
        // The design inside every scaffolded AxReport is named 'Report' — ssrsReportStr is compile-time checked against it
        controller.parmReportName(ssrsReportStr(${name}, Report));
        controller.parmArgs(_args);
        controller.startOperation();
    }

    protected void preRunModifyContract()
    {
        super();
        // Modify contract defaults here if needed
    }
}`;
}

// SysTableLookup pattern
function lookupFormTemplate(name: string): string {
  return `/// <summary>
/// Lookup for ${name} field.
/// Shows records from ${name} table with a filtered list.
/// Call this method from the field's lookup() override or a form extension.
/// </summary>
/// <param name="_formControl">The form string control that triggered the lookup.</param>
public static void lookup${name}(FormStringControl _formControl)
{
    SysTableLookup sysTableLookup = SysTableLookup::newParameters(
        tableNum(${name}),
        _formControl);

    // Add fields to display in the lookup grid
    sysTableLookup.addLookupfield(fieldNum(${name}, Id));      // key field first
    sysTableLookup.addLookupfield(fieldNum(${name}, Name));    // descriptive field

    // Optional: add a filter range
    // Query         query = new Query();
    // QueryBuildDataSource qbds = query.addDataSource(tableNum(${name}));
    // SysQuery::findOrCreateRange(qbds, fieldNum(${name}, Active)).value('1');
    // sysTableLookup.parmQuery(query);

    sysTableLookup.performFormLookup();
}`;
}

// Dialog Box pattern
function dialogBoxTemplate(name: string): string {
  return `/// <summary>
/// Dialog for ${name}. Uses D365FO Dialog API without a dedicated form.
/// Call ${name}Dialog::prompt() to show the dialog and retrieve user input.
/// </summary>
public class ${name}Dialog
{
    private Dialog          dialog;
    private DialogField     dlgField1;
    private DialogField     dlgField2;

    // ── Constructor ─────────────────────────────────────────────────────
    private void new()
    {
    }

    public static ${name}Dialog construct()
    {
        ${name}Dialog d = new ${name}Dialog();
        d.initDialog();
        return d;
    }

    private void initDialog()
    {
        dialog = new Dialog("@MyModel:${name}DialogCaption");
        dialog.addText("@MyModel:${name}DialogDescription");

        // Add fields — use EDT names for automatic lookup/validation
        dlgField1 = dialog.addField(extendedTypeStr(TransDate), "@MyModel:DateLabel");
        dlgField2 = dialog.addField(extendedTypeStr(Description), "@MyModel:DescriptionLabel");

        // Set defaults
        dlgField1.value(DateTimeUtil::getSystemDate(DateTimeUtil::getUserPreferredTimeZone()));
    }

    /// <summary>
    /// Shows the dialog. Returns true if the user clicked OK.
    /// </summary>
    public boolean prompt()
    {
        return dialog.run();
    }

    /// <summary>Gets the date the user selected.</summary>
    public TransDate parmDate()
    {
        return dlgField1.value();
    }

    /// <summary>Gets the description the user entered.</summary>
    public Description parmDescription()
    {
        return dlgField2.value();
    }

    /// <summary>
    /// Convenience method: show dialog and return true if user confirmed.
    /// </summary>
    public static boolean run${name}(TransDate _date, Description _desc)
    {
        ${name}Dialog d = ${name}Dialog::construct();
        if (d.prompt())
        {
            // Process d.parmDate() / d.parmDescription()
            return true;
        }
        return false;
    }
}`;
}

// Default and ledger dimensions in code. The form side is a control (DimensionEntryControl), not a class:
// there is no DimensionDefaultingController in finance and operations.
function dimensionControllerTemplate(name: string): string {
  return `/// <summary>
/// Reads and changes the financial dimensions of a ${name} record.
/// </summary>
public final class ${name}DimensionHelper
{
    /// <summary>
    /// Sets one dimension of a default dimension and keeps the others.
    /// </summary>
    /// <param name = "_defaultDimension">The default dimension to change; 0 starts an empty one.</param>
    /// <param name = "_dimensionAttribute">The dimension, read from a parameter field: its name is setup.</param>
    /// <param name = "_value">The value to set; it is created in the value set when it is new there.</param>
    /// <returns>The default dimension to store in the record.</returns>
    public static DimensionDefault setValue(
        DimensionDefault        _defaultDimension,
        DimensionAttributeRecId _dimensionAttribute,
        DimensionValue          _value)
    {
        DimensionAttributeValueSetStorage storage = DimensionAttributeValueSetStorage::find(_defaultDimension);

        storage.addItem(DimensionAttributeValue::findByDimensionAttributeAndValue(
            DimensionAttribute::find(_dimensionAttribute),
            _value,
            false,      // _forUpdate
            true));     // _createIfNecessary

        return storage.save();
    }

    /// <summary>
    /// Fills the dimensions that are empty in the first value from the second one.
    /// </summary>
    public static DimensionDefault merge(DimensionDefault _own, DimensionDefault _fallback)
    {
        return LedgerDimensionDefaultFacade::serviceMergeDefaultDimensions(_own, _fallback);
    }

    /// <summary>
    /// Combines a main account with default dimensions into the ledger dimension a posting needs.
    /// </summary>
    public static LedgerDimensionAccount ledgerDimension(
        LedgerDimensionDefaultAccount _mainAccount,
        DimensionDefault              _defaultDimension)
    {
        return LedgerDimensionFacade::serviceCreateLedgerDimension(_mainAccount, _defaultDimension);
    }
}

// ── On the form ─────────────────────────────────────────────────────────
// Users edit the dimensions in a DimensionEntryControl on a tab page or group, bound in the
// form design: Data Source = ${name}, Value Data Field = DefaultDimension.
// It loads and saves with the record, so no code in init(), active() or close() is needed.`;
}

// NumberSeqFormHandler pattern
function numberSeqHandlerTemplate(name: string): string {
  return `/// <summary>
/// Integrates number sequence auto-generation into the ${name} form.
/// This class handles the NumberSeqFormHandler setup in the form.
/// Add init() call to form init(), and numSeqFormHandler reference to classDeclaration.
/// </summary>
// ── Step 1: Form classDeclaration ───────────────────────────────────────
// [Form]
// public class ${name}Form extends FormRun
// {
//     NumberSeqFormHandler numSeqFormHandler;
// }

// ── Step 2: Form init() ─────────────────────────────────────────────────
// public void init()
// {
//     super();
//     // Hook number sequence handler to the ${name}Id field
//     numSeqFormHandler = NumberSeqFormHandler::newForm(
//         CompanyInfo::numRef${name}Id().NumberSequenceId,  // RefRecId, see step 5
//         element,                                          // ObjectRun
//         ${name}_ds,                                       // FormDataSource
//         fieldNum(${name}, ${name}Id));                    // field to fill
// }

// ── Step 3: datasource create() override ────────────────────────────────
// public void create(boolean _append = false)
// {
//     super(_append);
//     numSeqFormHandler.formMethodDataSourceCreatePre();
// }
// public void write()
// {
//     super();
//     numSeqFormHandler.formMethodDataSourceWrite();
// }
// public void delete()
// {
//     super();
//     numSeqFormHandler.formMethodDataSourceDelete();
// }

// ── Step 4: NumberSeqApplicationModule subclass (the module class) ────────
/// <summary>
/// Subclass of NumberSeqApplicationModule that registers the ${name}Id number sequence.
/// Add a value ${name} to the NumberSeqModule enum (an enum extension). The subscriber below
/// registers this class; without it loadModule() never runs.
/// </summary>
public class NumberSeqModule${name} extends NumberSeqApplicationModule
{
    protected void loadModule()
    {
        NumberSeqDatatype datatype = NumberSeqDatatype::construct();
        datatype.parmDatatypeId(extendedTypeNum(${name}Id));
        datatype.parmReferenceHelp(literalStr("${name} identifier"));
        datatype.parmWizardIsContinuous(false);
        datatype.parmWizardIsManual(NoYes::No);
        datatype.parmWizardIsChangeDownAllowed(NoYes::Yes);
        datatype.parmWizardIsChangeUpAllowed(NoYes::Yes);
        datatype.parmWizardHighest(0);
        datatype.parmSortField(1);
        datatype.addParameterType(NumberSeqParameterType::DataArea, true, false);
        this.create(datatype);
    }

    public NumberSeqModule numberSeqModule()
    {
        return NumberSeqModule::${name};
    }

    /// <summary>Adds this class to the modules whose number sequences the framework loads.</summary>
    [SubscribesTo(classStr(NumberSeqGlobal), delegateStr(NumberSeqGlobal, buildModulesMapDelegate))]
    public static void buildModulesMapSubscriber(Map _numberSeqModuleNamesMap)
    {
        NumberSeqGlobal::addModuleToMap(classNum(NumberSeqModule${name}), _numberSeqModuleNamesMap);
    }
}

// ── Step 5: CompanyInfo.numRef${name}Id() static method via CoC ──────────
[ExtensionOf(tableStr(CompanyInfo))]
final class CompanyInfo_${name}_Extension
{
    /// <summary>Gets the number sequence reference for ${name}Id.</summary>
    public static NumberSequenceReference numRef${name}Id()
    {
        return NumberSeqReference::findReference(extendedTypeNum(${name}Id));
    }
}`;
}

// Display Menu Controller pattern
function displayMenuControllerTemplate(name: string): string {
  return `/// <summary>
/// Entry point of an action menu item for ${name}: opens the form that fits the caller's record.
/// </summary>
public class ${name}Controller
{
    /// <summary>
    /// Called by the menu item (Object Type = Class, Object = ${name}Controller).
    /// </summary>
    public static void main(Args _args)
    {
        ${name}Controller controller = new ${name}Controller();
        controller.openForm(_args);
    }

    /// <summary>
    /// Opens the form for the record the caller passed.
    /// </summary>
    public void openForm(Args _args)
    {
        MenuItemName menuItemName;

        // Example: route by the table of the caller's record
        switch (_args.dataset())
        {
            case tableNum(SalesTable):
                menuItemName = menuItemDisplayStr(SalesTable);
                break;
            case tableNum(CustTable):
                menuItemName = menuItemDisplayStr(CustTable);
                break;
            default:
                throw error(Error::wrongUseOfFunction(funcName()));
        }

        // Runs through the menu item, so the user's access to it is checked
        new MenuFunction(menuItemName, MenuItemType::Display).run(_args);
    }
}`;
}

// Data Entity with Staging (DMF import) pattern
function dataEntityStagingTemplate(name: string): string {
  return `// ══════════════════════════════════════════════════════════════════════════
// Data Entity with Staging Table: ${name}
// 3 objects:
//   1. ${name}Entity        — Data entity (AxDataEntityView)
//   2. ${name}EntityStaging — Staging table, created WITH the entity (see Object 2)
//   3. copyCustomStagingToTarget — optional static method on ${name}Entity
// ══════════════════════════════════════════════════════════════════════════

// ── Object 1: Data entity ${name}Entity ──────────────────────────────────
// d365fo_file(action="create", objectType="data-entity", objectName="${name}Entity",
//   properties={ primaryTable, fields, dataManagementEnabled: true })
// AxDataEntityView XML — key properties:
//   <IsPublic>Yes</IsPublic>
//   <PublicEntityName>${name}</PublicEntityName>
//   <PublicCollectionName>${name}s</PublicCollectionName>
//   <DataManagementEnabled>Yes</DataManagementEnabled>
//   <DataManagementStagingTable>${name}EntityStaging</DataManagementStagingTable>

// ── Object 2: Staging table ${name}EntityStaging ───────────────────────────
// Do NOT create it yourself: the data-entity create above writes it when
// dataManagementEnabled is true, and its reply lists any field it left out.
// Its shape (as on shipped staging tables such as CustCustomerGroupEntityStaging):
//   a REGULAR table (no TableType, never TempDB), TableGroup=Staging, SaveDataPerCompany=No,
//   the DMF fields DefinitionGroup, ExecutionId, IsSelected and TransferStatus,
//   one field per public entity field (same name, same EDT or enum),
//   the alternate-key index StagingIdx on DefinitionGroup, ExecutionId and the entity key fields,
//   and the relation DataEntity to the entity.

// ── Object 3 (optional): a method on ${name}Entity itself ────────────────
// d365fo_file(action="modify", objectType="data-entity", objectName="${name}Entity", operation="add-method")
// Without it DMF copies staging to target on its own; add it only when that copy is not enough.
//   DMF finds it by name: STATIC, returning a container, on the ENTITY. On any other class it is never called.
//   It runs only while the entity has set-based processing on (Data management > Data entities), and never
//   for a child of a composite entity.
//   It REPLACES the default copy, so it also sets TransferStatus.
//   Return [inserted, updated]: the import ends in error when the two do not add up to NoOfRecords.
//   It takes every row not copied yet, also when the user runs it for selected rows only.
//   One transaction: a row that throws stops the whole copy. No catch for deadlocks: the caller retries them.

/// <summary>
/// Copies the staging records of one import execution to the target table.
/// </summary>
/// <param name = "_dmfDefinitionGroupExecution">The import execution.</param>
/// <returns>A container with the number of inserted and updated records.</returns>
public static container copyCustomStagingToTarget(DMFDefinitionGroupExecution _dmfDefinitionGroupExecution)
{
    ${name}EntityStaging staging;
    ${name} target;
    DMFStagingValidationLog validationLog;
    DMFEntity dmfEntity = DMFEntity::find(_dmfDefinitionGroupExecution.Entity);
    int64 insertedCount;
    int64 updatedCount;
    int64 failedCount;

    // The user can run the copy again: forget the errors of the last run
    validationLog.skipDataMethods(true);
    delete_from validationLog
        where validationLog.DefinitionGroupName == _dmfDefinitionGroupExecution.DefinitionGroup
           && validationLog.ExecutionId == _dmfDefinitionGroupExecution.ExecutionId
           && validationLog.EntityName == _dmfDefinitionGroupExecution.Entity;

    ttsbegin;

    // Take the failed rows again, and those the user checked with Validate
    update_recordset staging
        setting TransferStatus = DMFTransferStatus::NotStarted
        where staging.DefinitionGroup == _dmfDefinitionGroupExecution.DefinitionGroup
           && staging.ExecutionId == _dmfDefinitionGroupExecution.ExecutionId
           && staging.TransferStatus != DMFTransferStatus::NotStarted
           && staging.TransferStatus != DMFTransferStatus::Completed;

    while select forupdate staging
        where staging.DefinitionGroup == _dmfDefinitionGroupExecution.DefinitionGroup
           && staging.ExecutionId == _dmfDefinitionGroupExecution.ExecutionId
           && staging.TransferStatus == DMFTransferStatus::NotStarted
    {
        select firstonly forupdate target
            where target.${name}Id == staging.${name}Id;

        boolean isNew = !target.RecId;

        if (isNew)
        {
            target.initValue();
            target.${name}Id = staging.${name}Id;
        }

        target.Description = staging.Description;
        int firstMessage = infologLine() + 1;
        // ... map the other fields, and check each one below

        // validateField finds a value that its related table does not have; validateWrite does not
        if (target.validateField(fieldNum(${name}, ${name}Id))
            && target.validateField(fieldNum(${name}, Description))
            && target.validateWrite())
        {
            target.write();
            staging.TransferStatus = DMFTransferStatus::Completed;

            if (isNew)
            {
                insertedCount++;
            }
            else
            {
                updatedCount++;
            }
        }
        else
        {
            staging.TransferStatus = DMFTransferStatus::Error;
            failedCount++;
            DMFStagingValidationLog::insertLogs(
                _dmfDefinitionGroupExecution.DefinitionGroup,
                _dmfDefinitionGroupExecution.ExecutionId,
                dmfEntity,
                staging.RecId,
                fieldStr(${name}EntityStaging, ${name}Id),
                DMFStagingValidationLog::logText(infolog.copy(firstMessage, infologLine())),
                DMFSourceTarget::Target);
        }

        staging.update();
    }

    ttscommit;

    // On a second run over all rows NoOfRecords also holds the rows copied before: count them as updated,
    // or the import ends in error although nothing failed
    int64 copiedBefore = _dmfDefinitionGroupExecution.NoOfRecords - insertedCount - updatedCount - failedCount;

    if (copiedBefore > 0)
    {
        updatedCount += copiedBefore;
    }

    return [insertedCount, updatedCount];
}`;
}

// AIF/OData Service class pattern
function serviceClassAisTemplate(name: string): string {
  return `/// <summary>
/// Custom service class for ${name}.
/// An AxService names its operations and an AxServiceGroup publishes them at
/// /api/services/{group}/{service}/{operation}. OData needs a data entity instead.
/// </summary>
public class ${name}Service
{
    /// <summary>
    /// Creates a new ${name} record.
    /// </summary>
    public ${name}Id create(${name}Contract _contract)
    {
        ${name} record;

        ttsbegin;
        record.initValue();
        record.${name}Id   = _contract.parm${name}Id();
        record.Description = _contract.parmDescription();

        if (!record.validateWrite())
        {
            throw error("@MyModel:ValidationFailed");
        }
        record.insert();
        ttscommit;

        return record.${name}Id;
    }

    /// <summary>
    /// Updates an existing ${name} record.
    /// </summary>
    public void update(${name}Contract _contract)
    {
        ${name} record;
        ${name}Id recordId = _contract.parm${name}Id();

        ttsbegin;
        select firstonly forupdate record
            where record.${name}Id == recordId;

        if (!record.RecId)
        {
            throw error("@SYS303332");  // "Record not found"
        }

        record.Description = _contract.parmDescription();
        if (!record.validateWrite())
        {
            throw error("@MyModel:ValidationFailed");
        }
        record.update();
        ttscommit;
    }

    /// <summary>
    /// Deletes a ${name} record.
    /// </summary>
    public void delete(${name}Id _id)
    {
        ${name} record;

        ttsbegin;
        select firstonly forupdate record
            where record.${name}Id == _id;

        if (record.RecId)
        {
            if (!record.validateDelete())
            {
                throw error("@MyModel:ValidationFailed");
            }
            record.delete();
        }
        ttscommit;
    }

    /// <summary>
    /// Reads a ${name} record and returns a contract.
    /// </summary>
    public ${name}Contract read(${name}Id _id)
    {
        ${name}          record = ${name}::find(_id);
        ${name}Contract  contract = new ${name}Contract();

        if (!record.RecId)
        {
            throw error("@SYS303332");  // "Record not found"
        }

        contract.parm${name}Id(record.${name}Id);
        contract.parmDescription(record.Description);
        return contract;
    }
}

// ── Contract class for the service ─────────────────────────────────────────
/// <summary>
/// Data contract for ${name} service operations.
/// </summary>
[DataContractAttribute]
public class ${name}Contract
{
    private ${name}Id   ${name}Id;
    private Description description;

    [DataMemberAttribute('${name}Id')]
    public ${name}Id parm${name}Id(${name}Id _v = ${name}Id)
    {
        ${name}Id = _v;
        return ${name}Id;
    }

    [DataMemberAttribute('Description')]
    public Description parmDescription(Description _v = description)
    {
        description = _v;
        return description;
    }
}`;
}

// Business Event pattern: contract + event class
function businessEventTemplate(name: string): string {
  return `// ══════════════════════════════════════════════════════════════════
// Business Event: ${name}
// 2 classes: Contract (payload) + Event (trigger).
// After deployment, appears in: System Admin > Set up > Business events > Catalog
// ══════════════════════════════════════════════════════════════════

// ── 1. Business Event Contract (payload definition) ─────────────────────
/// <summary>
/// Contract defining the payload for the ${name} business event.
/// Properties here become the JSON schema available to Power Automate / Service Bus subscribers.
/// </summary>
[DataContractAttribute]
public final class ${name}BusinessEventContract extends BusinessEventsContract
{
    private CustAccount custAccount;
    private Name        custName;
    private str         documentId;

    /// <summary>
    /// Creates a new contract from a source record.
    /// </summary>
    public static ${name}BusinessEventContract newFromRecord(Common _record)   // ← type it as your table
    {
        ${name}BusinessEventContract contract = new ${name}BusinessEventContract();

        // Map source record fields to contract properties
        // contract.parmCustAccount(_record.CustAccount);
        // contract.parmCustName(_record.custName());
        // contract.parmDocumentId(_record.DocumentId);

        return contract;
    }

    [DataMemberAttribute('CustAccount'),
     BusinessEventsDataMemberAttribute('@AccountsReceivable:CustAccount')]
    public CustAccount parmCustAccount(CustAccount _v = custAccount)
    {
        custAccount = _v;
        return custAccount;
    }

    [DataMemberAttribute('CustName'),
     BusinessEventsDataMemberAttribute('@SYS7399')]  // Name
    public Name parmCustName(Name _v = custName)
    {
        custName = _v;
        return custName;
    }

    [DataMemberAttribute('DocumentId'),
     BusinessEventsDataMemberAttribute('@SYS103674')]  // Document ID
    public str parmDocumentId(str _v = documentId)
    {
        documentId = _v;
        return documentId;
    }
}

// ── 2. Business Event class (trigger) ───────────────────────────────────
/// <summary>
/// Business event triggered when ${name} occurs.
/// Activate in: System Admin > Set up > Business events > Catalog.
/// </summary>
[BusinessEvents(classStr(${name}BusinessEventContract),
    'MyModel:${name}BusinessEventName',          // label ids, without the @
    'MyModel:${name}BusinessEventDescription',
    ModuleAxapta::SalesOrder)]   // ← change to your module
public final class ${name}BusinessEvent extends BusinessEventsBase
{
    private /* SourceTable */ Common sourceRecord;

    private void new()
    {
    }

    /// <summary>
    /// Constructs the business event from a source record.
    /// </summary>
    public static ${name}BusinessEvent newFromRecord(/* SourceTable */ Common _record)
    {
        ${name}BusinessEvent businessEvent = new ${name}BusinessEvent();
        businessEvent.sourceRecord = _record;
        return businessEvent;
    }

    /// <summary>
    /// Builds the contract payload sent to subscribers.
    /// </summary>
    [Wrappable(false), Replaceable(false)]
    public BusinessEventsContract buildContract()
    {
        return ${name}BusinessEventContract::newFromRecord(this.sourceRecord);
    }

    // ── How to trigger this event ────────────────────────────────────
    // In your business logic (e.g. after posting, confirmation, etc.):
    //
    //   ${name}BusinessEvent businessEvent =
    //       ${name}BusinessEvent::newFromRecord(myRecord);
    //   businessEvent.send();   // ← sends to all activated endpoints
}`;
}

// Custom Telemetry pattern
function customTelemetryTemplate(name: string): string {
  return `/// <summary>
/// Sends custom events and metrics of ${name} to Application Insights.
/// </summary>
/// <remarks>
/// The model needs a reference to the MonitoringAndTelemetry package. Data arrives once the
/// connection string is set in System administration > Setup > Monitoring and telemetry parameters.
/// </remarks>
public final class ${name}Telemetry
{
    private const str EventId = '${name}001';

    /// <summary>
    /// Sends a custom event.
    /// </summary>
    /// <param name = "_eventName">What happened, a fixed name to query on.</param>
    /// <param name = "_contextId">The id of the job or document; never personal data.</param>
    public static void emitEvent(str _eventName, str _contextId = '')
    {
        SysApplicationInsightsEventTelemetry eventTelemetry =
            SysApplicationInsightsEventTelemetry::newFromEventIdName(EventId, _eventName);

        if (_contextId)
        {
            eventTelemetry.addProperty(${name}ContextIdProperty::newFromValue(_contextId));
        }

        SysApplicationInsightsTelemetryLogger::instance().trackEvent(eventTelemetry);
    }

    /// <summary>
    /// Sends a measurement, with the company as its dimension.
    /// </summary>
    public static void emitMetric(str _metricId, real _value)
    {
        SysApplicationInsightsTelemetryLogger::instance().trackMetricWithDimensions(
            _metricId, _value, 'Company', curExt());
    }
}

/// <summary>
/// The contextId property of the ${name} events.
/// </summary>
public final class ${name}ContextIdProperty extends SysApplicationInsightsProperty
{
    public static ${name}ContextIdProperty newFromValue(str _value)
    {
        return new ${name}ContextIdProperty(_value);
    }

    /// <summary>
    /// The key and the data classification; only SystemMetadata and OII are sent by default.
    /// </summary>
    protected container initialize()
    {
        return ['contextId', SysApplicationInsightsComplianceDataType::SystemMetadata];
    }
}

// ── Usage ───────────────────────────────────────────────────────────────
//   ${name}Telemetry::emitEvent('BatchCompleted', batchId);
//   ${name}Telemetry::emitMetric('ProcessingDurationMs', durationMs);
//
// In Application Insights: customEvents | where name == 'BatchCompleted'`;
}

// Feature Class pattern — same shape as the L2-feature-management-flight golden and the
// shipped IFeatureMetadata classes: [ExportAttribute] + implements IFeatureMetadata, a
// singleton, and the six interface members as [Hookable(false)] instance methods.
function featureClassTemplate(name: string): string {
  return `using System.ComponentModel.Composition;
using Microsoft.Dynamics.ApplicationPlatform.FeatureExposure;

/// <summary>
/// The <c>${name}Feature</c> class exposes ${name} in Feature management.
/// </summary>
[ExportAttribute(identifierStr(Microsoft.Dynamics.ApplicationPlatform.FeatureExposure.IFeatureMetadata))]
public final class ${name}Feature implements IFeatureMetadata
{
    private static ${name}Feature instance;

    private void new()
    {
    }

    private static void TypeNew()
    {
        instance = new ${name}Feature();
    }

    [Hookable(false)]
    public static ${name}Feature instance()
    {
        return ${name}Feature::instance;
    }

    /// <summary>
    /// Name shown in the Feature management workspace.
    /// </summary>
    [Hookable(false)]
    public FeatureLabelId label()
    {
        return literalStr("@MyModel:${name}FeatureLabel");
    }

    /// <summary>
    /// Description shown in the Feature management workspace.
    /// </summary>
    [Hookable(false)]
    public FeatureLabelId summary()
    {
        return literalStr("@MyModel:${name}FeatureSummary");
    }

    /// <summary>
    /// Module the feature is listed under: a FeatureModuleV0 value.
    /// </summary>
    [Hookable(false)]
    public int module()
    {
        return FeatureModuleV0::SystemAdministration;
    }

    /// <summary>
    /// Link to the feature's documentation; '' when there is none.
    /// </summary>
    [Hookable(false)]
    public WebSiteURL learnMoreUrl()
    {
        return '';
    }

    /// <summary>
    /// Whether the feature is on in new environments. false = explicit opt-in.
    /// </summary>
    [Hookable(false)]
    public boolean isEnabledByDefault()
    {
        return false;
    }

    /// <summary>
    /// Whether an administrator can turn the feature off again after enabling it.
    /// </summary>
    [Hookable(false)]
    public boolean canDisable()
    {
        return true;
    }

    /// <summary>
    /// Whether the feature is enabled. Callers use this, never FeatureStateProvider directly,
    /// and cache the result instead of calling it in a loop:
    ///
    ///   boolean featureEnabled = ${name}Feature::isEnabled();
    /// </summary>
    [Hookable(false)]
    public static boolean isEnabled()
    {
        // Qualified: the imported FeatureExposure namespace has a FeatureStateProvider too
        return Dynamics.AX.Application.FeatureStateProvider::isFeatureEnabled(${name}Feature::instance());
    }
}`;
}

// Composite Entity pattern
function compositeEntityTemplate(name: string): string {
  return `// ══════════════════════════════════════════════════════════════════
// Composite Data Entity: ${name}
// Combines header + line entities for hierarchical data import/export.
//
// Prerequisites:
//   1. ${name}HeaderEntity  — AxDataEntityView for header table
//   2. ${name}LineEntity    — AxDataEntityView for line table
//   Then create the composite entity in the VS designer.
// ══════════════════════════════════════════════════════════════════

// ── Composite Entity XML (AxCompositeDataEntity - create via VS designer) ──
// Key properties:
//   <Name>${name}CompositeEntity</Name>
//   <PublicEntityName>${name}Composite</PublicEntityName>
//   <IsPublic>Yes</IsPublic>
//   <RootDataEntity>${name}HeaderEntity</RootDataEntity>
//
//   Mapping:
//     Header → ${name}HeaderEntity (root)
//       └── Lines → ${name}LineEntity (child, linked by foreign key)

// ── Header Entity class adjustments ─────────────────────────────────────
/// <summary>
/// Header entity for ${name} composite import.
/// Ensure natural key is defined (NOT RecId) for DMF matching.
/// </summary>
// Key XML for ${name}HeaderEntity:
//   <IsPublic>Yes</IsPublic>
//   <PublicEntityName>${name}Header</PublicEntityName>
//   <PublicCollectionName>${name}Headers</PublicCollectionName>
//   <DataManagementEnabled>Yes</DataManagementEnabled>
//   <EntityCategory>Document</EntityCategory>
//   <PrimaryKey>EntityKey</PrimaryKey>   ← natural key (e.g. OrderId)

// ── Line Entity class adjustments ───────────────────────────────────────
/// <summary>
/// Line entity for ${name} composite import.
/// MUST have a relation to the header entity for composite linking.
/// </summary>
// Key XML for ${name}LineEntity:
//   <IsPublic>Yes</IsPublic>
//   <PublicEntityName>${name}Line</PublicEntityName>
//   <PublicCollectionName>${name}Lines</PublicCollectionName>
//   <DataManagementEnabled>Yes</DataManagementEnabled>
//   <EntityCategory>Document</EntityCategory>
//
// Relation (in line entity datasource):
//   <AxDataEntityViewRelation>
//     <Name>${name}Header</Name>
//     <Cardinality>ZeroMore</Cardinality>
//     <RelatedDataEntity>${name}HeaderEntity</RelatedDataEntity>
//     <RelatedDataEntityCardinality>ZeroOne</RelatedDataEntityCardinality>
//     <RelatedDataEntityRole>Header</RelatedDataEntityRole>
//     <Role>Lines</Role>
//     <Constraints>
//       <AxDataEntityViewRelationConstraint>
//         <Name>OrderId</Name>
//         <Field>OrderId</Field>
//         <RelatedField>OrderId</RelatedField>
//       </AxDataEntityViewRelationConstraint>
//     </Constraints>
//   </AxDataEntityViewRelation>

// ── DMF import workflow ─────────────────────────────────────────────────
// 1. Create a Data Project in Data Management workspace
// 2. Add the composite entity (${name}CompositeEntity)
// 3. Import file format: XML or JSON (composite entities do NOT support CSV)
// 4. Header/Line records are imported together in correct order
// 5. After import: check staging table for errors (DMFTransferStatus)`;
}

// Custom Service pattern: Service Group + Operations
function customServiceTemplate(name: string): string {
  return `// ══════════════════════════════════════════════════════════════════
// Custom Service: ${name}
// Exposes custom X++ logic as a SOAP/JSON web service.
// 3 objects: Service class + Service XML (AxService) + Service Group XML
// ══════════════════════════════════════════════════════════════════

// ── 1. Service Contract (request/response) ──────────────────────────────
[DataContractAttribute]
public final class ${name}ServiceRequest
{
    private str     recordId;
    private str     operation;

    [DataMemberAttribute('RecordId')]
    public str parmRecordId(str _v = recordId)
    {
        recordId = _v;
        return recordId;
    }

    [DataMemberAttribute('Operation')]
    public str parmOperation(str _v = operation)
    {
        operation = _v;
        return operation;
    }
}

[DataContractAttribute]
public final class ${name}ServiceResponse
{
    private boolean success;
    private str     message;
    private str     resultData;

    [DataMemberAttribute('Success')]
    public boolean parmSuccess(boolean _v = success)
    {
        success = _v;
        return success;
    }

    [DataMemberAttribute('Message')]
    public str parmMessage(str _v = message)
    {
        message = _v;
        return message;
    }

    [DataMemberAttribute('ResultData')]
    public str parmResultData(str _v = resultData)
    {
        resultData = _v;
        return resultData;
    }
}

// ── 2. Service class ────────────────────────────────────────────────────
/// <summary>
/// Custom service operations for ${name}.
/// Each public method becomes a service operation exposed via the AxService.
/// Do NOT add [SysEntryPointAttribute] — it is obsolete in D365FO and only
/// raises a compiler and BP warning. Grant access with a privilege whose entry
/// point is the service operation.
/// </summary>
public class ${name}Service
{
    /// <summary>
    /// Processes the request and returns a response.
    /// </summary>
    public ${name}ServiceResponse processRequest(${name}ServiceRequest _request)
    {
        ${name}ServiceResponse response = new ${name}ServiceResponse();

        try
        {
            str recordId  = _request.parmRecordId();
            str operation = _request.parmOperation();

            // TODO: Implement business logic based on operation
            ttsbegin;

            // Process...

            ttscommit;

            response.parmSuccess(true);
            response.parmMessage('Operation completed successfully.');
        }
        catch (Exception::Error)
        {
            response.parmSuccess(false);
            response.parmMessage(infolog.text());
        }

        return response;
    }

    /// <summary>
    /// Returns a health check / ping response.
    /// </summary>
    public str ping()
    {
        return 'OK';
    }
}

// ── 3. AOT objects (create via d365fo_file(action="create")) ────────────
// Verify the result afterwards with get_object_info(objectType="service", name="${name}Service").
// a) AxService XML (real schema: ServiceOperations / AxServiceOperation / Method):
//    <AxService xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
//      <Name>${name}Service</Name>
//      <Class>${name}Service</Class>
//      <ExternalName>${name}Service</ExternalName>
//      <Namespace>http://schemas.microsoft.com/dynamics/2011/01/services</Namespace>
//      <ServiceOperations>
//        <AxServiceOperation>
//          <Name>processRequest</Name>
//          <EnableIdempotence>Yes</EnableIdempotence>
//          <Method>processRequest</Method>
//        </AxServiceOperation>
//        <AxServiceOperation>
//          <Name>ping</Name>
//          <EnableIdempotence>Yes</EnableIdempotence>
//          <Method>ping</Method>
//        </AxServiceOperation>
//      </ServiceOperations>
//    </AxService>
//
// b) AxServiceGroup XML (real schema: Services / AxServiceGroupService):
//    <AxServiceGroup xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
//      <Name>${name}ServiceGroup</Name>
//      <AutoDeploy>Yes</AutoDeploy>
//      <Services>
//        <AxServiceGroupService>
//          <Name>${name}Service</Name>
//          <Service>${name}Service</Service>
//        </AxServiceGroupService>
//      </Services>
//    </AxServiceGroup>
//
// JSON request body wraps the payload in the operation parameter name (_request):
//   { "_request": { "RecordId": "...", "Operation": "..." } }
// Endpoint URL after deploy:
//   https://{env}.operations.dynamics.com/api/services/${name}ServiceGroup/${name}Service/processRequest`;
}

// ER Custom Function pattern
function erCustomFunctionTemplate(name: string): string {
  return `/// <summary>
/// Calculations of ${name} for Electronic reporting formulas.
/// </summary>
/// <remarks>
/// Adding functions to the ER expression language (classes that extend ERExpression) is no longer
/// supported. ER calls the public methods of an ordinary class through a data source instead.
/// </remarks>
public final class ${name}ERFunctions
{
    /// <summary>
    /// Formats a value for the document.
    /// </summary>
    public static str formatValue(str _value, str _format)
    {
        switch (_format)
        {
            case 'upper':
                return strUpr(_value);
            case 'trim':
                return strLRTrim(_value);
            default:
                return _value;
        }
    }

    /// <summary>
    /// Tells whether a value can be written to the document.
    /// </summary>
    public static boolean isValid(str _value)
    {
        // TODO: Implement the validation
        return _value != '';
    }
}

// ── In the ER model mapping or format mapping ───────────────────────────
//   1. Add a data source of the type "Dynamics 365 for Operations\\Class", class ${name}ERFunctions,
//      and name it, for example, functions
//   2. Call its methods in a formula: functions.formatValue(model.CustomerName, "upper")`;
}

const EXTENSION_PATTERNS = new Set([
  'table-extension', 'form-handler', 'event-handler', 'class-extension', 'map-extension',
  'form-datasource-extension', 'form-control-extension',
  // The report trio extends STANDARD reports, so it belongs here for the same
  // reason the rest do: grounding is enforced, because you cannot write any of
  // them correctly without having looked at the real DP, controller or design.
  'report-dataset-extension', 'report-custom-design', 'report-menu-redirect',
]);
const XML_PATTERNS = new Set(['security-privilege', 'menu-item']);
/**
 * The type of the object each CoC pattern's [ExtensionOf] names — what selects an
 * extension class name format. event-handler and the report trio write no CoC class.
 */
const PATTERN_BASE_TYPE: Record<string, string> = {
  'class-extension': 'class',
  'table-extension': 'table',
  'form-handler': 'form',
  'map-extension': 'map',
  'form-datasource-extension': 'form-datasource',
  'form-control-extension': 'form-control',
};

/** The static ones of `methods`, lower-cased, as the index has them. Empty when the class is not in it. */
function staticMethodsOf(db: any, className: string, methods: string[]): Set<string> {
  const out = new Set<string>();
  if (!db) return out;
  try {
    const owner = lookupSymbolNocase(db, className, ['class'])?.name ?? className;
    const rows = db.prepare(`SELECT name, source_snippet FROM symbols WHERE type = 'method' AND parent_name = ?`).all(owner) as Array<{ name: string; source_snippet?: string }>;
    const wanted = new Set(methods.map(m => m.toLowerCase()));
    for (const row of rows) {
      // The declaration line: everything up to the parameter list, comments and attributes aside.
      const head = /^[^(]*/.exec((row.source_snippet ?? '').replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\[[\s\S]*?\]\s*$/gm, ''))?.[0] ?? '';
      if (wanted.has(row.name.toLowerCase()) && /\bstatic\b/i.test(head)) out.add(row.name.toLowerCase());
    }
  } catch { /* the scaffold then assumes instance methods */ }
  return out;
}

export async function codeGenTool(request: CallToolRequest, context?: { symbolIndex?: { getReadDb(): unknown } }) {
  try {
    const args = CodeGenArgsSchema.parse(request.params.arguments);

    // Resolve prefix: EXTENSION_PREFIX env var (stripped of trailing '_') or modelName arg → mcp.json → empty
    const resolvedModelName = args.modelName || getConfigManager().getModelName() || '';
    const prefix = resolveObjectPrefix(resolvedModelName);
    // Extension infix: PascalCase form without underscore (e.g. "XY" → "Xy" when env has "XY_")
    // With no prefix by choice (naming.prefixSource=none) the model name is the token
    // these patterns embed, as it is in the extension names the writer produces.
    const extensionInfix =
      deriveExtensionInfix(prefix) ||
      (isNoPrefixMode() && resolvedModelName ? normalizeModelToken(resolvedModelName) : '');
    const noPrefixNote = '📌 **Naming:** no prefix (naming.prefixSource=none) — ';
    // The name d365fo_file(action="create") WILL write for an extension class, from the
    // writer's own function. Assembled here by hand it disagreed with the writer in every
    // style: the writer puts the token right before "_Extension", so the old
    // `SalesTableCRForm_Extension` / `SalesTable_SalesLineCRDS_Extension` were written as
    // `…CRFormCR_Extension` / `…CRDSCR_Extension`, and a model-name class style was
    // ignored outright. Shipped code agrees with the writer's placement: of 217 form
    // data-source extension classes, 12 carry the token after "DS" and none before it;
    // 3 of 596 form extension classes use "{Infix}Form_Extension".
    const extensionClassName = (stem: string) =>
      normalizeObjectName(`${stem}_Extension`, 'class-extension', resolvedModelName || undefined, undefined, { knownBase: true });
    const classStyleLine =
      `  Style: ${getExtensionClassNamingStyle()} (EXTENSION_CLASS_NAMING_STYLE) — the name d365fo_file(action="create") writes.`;

    let code: string;
    let displayName: string;
    let namingNote: string;

    if (XML_PATTERNS.has(args.pattern)) {
      // XML generation patterns (security-privilege, menu-item)
      let xml: string;
      let xmlNote: string;

      if (args.pattern === 'security-privilege') {
        const targetMenuItem = args.targetObject || args.name;
        xml = securityPrivilegeXmlTemplate(args.name, targetMenuItem);
        xmlNote = `📌 Creates two privilege objects: ${args.name}View (Read) and ${args.name}Maintain (Update/Create/Delete)\n` +
          `  Linked to entry point: ${targetMenuItem}\n\n` +
          `💡 Next steps:\n` +
          `1. Replace @TODO:LabelId_View and @TODO:LabelId_Maintain with actual label IDs\n` +
          `2. Reference them from duties: the View privilege from an Inquire duty, the Maintain one from a Maintain duty\n` +
          `3. Assign each duty to an appropriate role`;
      } else {
        // menu-item
        const targetObject = args.targetObject || args.name;
        const itemType = args.menuItemType || 'display';
        xml = menuItemXmlTemplate(args.name, itemType, targetObject);
        xmlNote = `📌 Creates AxMenuItem${itemType === 'action' ? 'Action' : itemType === 'output' ? 'Output' : 'Display'}: ${args.name}\n` +
          `  Target ${itemType === 'action' ? 'class' : itemType === 'output' ? 'report' : 'form'}: ${targetObject}\n\n` +
          `💡 Next steps:\n` +
          `1. Replace @TODO:LabelId with actual label ID\n` +
          `2. Create security privilege referencing this menu item\n` +
          `3. Add menu item to the appropriate menu`;
      }

      return {
        content: [{
          type: 'text',
          text: `Generated ${args.pattern} XML for "${args.name}":\n\n` +
            `\`\`\`xml\n${xml}\n\`\`\`\n\n---\n\n${xmlNote}`,
        }],
      };
    } else if (EXTENSION_PATTERNS.has(args.pattern)) {
      // Extension pattern — args.name is the BASE element; prefix becomes the infix

      // Grounding enforcement: extension patterns require proof that the AI looked at the
      // real codebase (via prepare_change) before generating extension code.
      const groundingError = enforceGrounding(
        args.groundingToken,
        // The MCP-visible name, not the internal one: this string is echoed back
        // as the call the agent must repeat with a token, and `generate_code`
        // has not been a registered tool since the mega-tool consolidation.
        `generate_object(mode="pattern", pattern="${args.pattern}", name="${args.name}")`,
        args.name,
      );
      if (groundingError) return groundingError;

      // A configured extension class name format names the CoC class instead of the
      // style, from the base `name` and the type this pattern extends — the same
      // resolution d365fo_file(action="create") applies to the [ExtensionOf] it writes.
      const patternBaseType = PATTERN_BASE_TYPE[args.pattern];
      const formatted = patternBaseType
        ? resolveFormattedExtensionName(args.className?.trim() || args.name, 'class-extension', {
            extendedBase: args.name,
            baseType: patternBaseType,
          })
        : ({ kind: 'none' } as const);
      if (formatted.kind === 'ask' || formatted.kind === 'invalid') {
        return { content: [{ type: 'text', text: `❌ Not generated: ${formatted.message}` }], isError: true };
      }
      const nameClass = (stem: string) => (formatted.kind === 'name' ? formatted.name : extensionClassName(stem));
      const styleLine = formatted.kind === 'name'
        ? `  Format: ${formatted.setting} — the name d365fo_file(action="create") writes.`
        : classStyleLine;
      const named = !!extensionInfix || formatted.kind === 'name';

      // ── form-datasource-extension / form-control-extension (3-param templates) ──
      if (args.pattern === 'form-datasource-extension') {
        const formName = args.name;
        const dsName = args.baseName || args.name;
        const className = nameClass(`${formName}_${dsName}DS`);
        code = formDataSourceExtensionTemplate(formName, className, dsName);
        displayName = formName;
        namingNote = named
          ? `📌 **Naming:** Generated class: \`${className}\`\n  Form: \`${formName}\`, DataSource: \`${dsName}\`\n${styleLine}`
          : `⚠️ **No prefix resolved** — pass \`modelName\` or set \`EXTENSION_PREFIX\` env var.\n  Generated bare name: \`${className}\` (not MS-compliant without infix).`;

      } else if (args.pattern === 'form-control-extension') {
        const formName = args.name;
        const ctrlName = args.baseName || 'ControlName';
        const className = nameClass(`${formName}_${ctrlName}Ctrl`);
        code = formControlExtensionTemplate(formName, className, ctrlName);
        displayName = formName;
        namingNote = named
          ? `📌 **Naming:** Generated class: \`${className}\`\n  Form: \`${formName}\`, Control: \`${ctrlName}\`\n${styleLine}`
          : `⚠️ **No prefix resolved** — pass \`modelName\` or set \`EXTENSION_PREFIX\` env var.\n  Generated bare name: \`${className}\` (not MS-compliant without infix).`;

      } else if (args.pattern === 'report-dataset-extension') {
        const dpClass = args.name;
        const tmpTable = args.baseName?.trim();
        if (!tmpTable) {
          return {
            content: [{
              type: 'text',
              text:
                `report-dataset-extension needs the report's temp table in \`baseName\`.\n\n` +
                `It is the table named by [SRSReportDataSetAttribute(tableStr(…))] on ${dpClass} — ` +
                `read it with get_object_info(objectType="class", objectName="${dpClass}"). ` +
                `Add \`params:{datasetAccessor:"<the getter carrying that attribute>"}\` for the bulk ` +
                `post-handler; leave it out for the per-row handler, which needs no accessor.`,
            }],
            isError: true,
          };
        }
        const accessor = args.datasetAccessor?.trim();
        code = reportDatasetExtensionTemplate(dpClass, extensionInfix, tmpTable, accessor);
        displayName = dpClass;
        namingNote =
          `📌 **Generated class:** \`${dpClass}${extensionInfix}_EventHandler\`` +
          (extensionInfix ? '' : ' — ⚠️ no prefix resolved; set `EXTENSION_PREFIX` or pass `modelName`.') +
          `\n\n**Shape:** ${accessor
            ? `bulk \`[PostHandlerFor]\` on \`processReport\`, reading the dataset through \`${accessor}()\`.`
            : 'per-row `[DataEventHandler(… DataEventType::Inserting)]` — no accessor needed.'}` +
          `\n\n**The other half is metadata:** add your field(s) to \`${tmpTable}\` with ` +
          `\`d365fo_file(action="create", objectType="table-extension", objectName="${tmpTable}")\`. ` +
          `The handler above will not compile until that field exists.\n\n` +
          (accessor
            ? '⚠️ `linkPhysicalTableInstance` is load-bearing: a temp-table buffer merely declared in the ' +
              'handler is a DIFFERENT, empty table, and the handler would appear to work while updating nothing.'
            : '💡 For a lookup that could be done once for the whole set, re-generate with ' +
              '`params:{datasetAccessor:"…"}` to get the cheaper bulk shape.') +
          `\n\nRecipe: \`object_patterns(domain="report", pattern="DatasetExtension")\`.`;

      } else if (args.pattern === 'report-custom-design') {
        const standardReport = args.name;
        const baseController = args.baseName?.trim() || `${standardReport}Controller`;
        const documentType = args.documentType?.trim() || 'SalesOrderConfirmation';
        const designName = args.designName?.trim() || 'Report';
        // The copy is a NEW object: under naming.prefixSource=none the model token
        // trails it (SalesInvoiceABC), so the model name is never a leading prefix.
        const customReport = isNoPrefixMode() ? `${standardReport}${extensionInfix}` : `${extensionInfix}${standardReport}`;
        code = reportCustomDesignTemplate(
          standardReport, extensionInfix, baseController, documentType, designName, customReport);
        displayName = customReport;
        namingNote =
          `📌 **Generated:** \`${customReport}Controller extends ${baseController}\` ` +
          `+ \`${customReport}PrintMgmtHandler\`` +
          (extensionInfix ? '' : ' — ⚠️ no prefix resolved; set `EXTENSION_PREFIX` or pass `modelName`.') +
          `\n\n**Do this first:** duplicate the standard \`${standardReport}\` report into your model and ` +
          `rename the copy \`${customReport}\`. Neither class compiles until it exists.\n\n` +
          `⚠️ **Verify two names against the real objects** — both are compile-time checked: the base ` +
          `controller (\`${baseController}\`) and the DESIGN inside the report (\`${designName}\`). ` +
          `Read the design from the AxReport, not from habit: shipped reports do use "Report", but it is a ` +
          `name like any other.\n\n` +
          `⚠️ \`PrintMgmtDocumentType::${documentType}\` is a placeholder unless you passed ` +
          `\`params:{documentType:"…"}\`. Answer only the types you replace.\n\n` +
          `Recipe: \`object_patterns(domain="report", pattern="CustomDesign")\`.`;

      } else if (args.pattern === 'report-menu-redirect') {
        const controllerClass = args.name;
        const customReport = args.baseName?.trim() || (isNoPrefixMode() ? `Report${extensionInfix}` : `${extensionInfix}Report`);
        const designName = args.designName?.trim() || 'Report';
        code = reportMenuRedirectTemplate(controllerClass, extensionInfix, customReport, designName);
        displayName = controllerClass;
        namingNote =
          `📌 **Generated class:** \`${controllerClass}${extensionInfix}_EventHandler\`` +
          (extensionInfix ? '' : ' — ⚠️ no prefix resolved; set `EXTENSION_PREFIX` or pass `modelName`.') +
          `\n\n⚠️ **This shape needs a STATIC \`construct()\` on \`${controllerClass}\`** — many report ` +
          `controllers have only \`main()\` (AssetBarCodeController does; SalesInvoiceController has both). ` +
          `Confirm with \`get_object_info(objectType="class", objectName="${controllerClass}")\` before ` +
          `writing it; \`staticMethodStr\` fails the build otherwise.\n\n` +
          `**When there is no construct():** extend the output menu item instead — ` +
          `\`d365fo_file(action="create", objectType="menu-item-output-extension", …)\` — and point its ` +
          `Object at your own controller. That route works for every report.\n\n` +
          `Recipe: \`object_patterns(domain="report", pattern="MenuRedirect")\`.`;

      } else {
        // Generic 2-param extension templates
        const baseName = args.pattern === 'event-handler' ? (args.baseName || args.name) : args.name;
        const { events, unknown } = requestedTableEvents(args.pattern === 'event-handler' ? args.events : undefined);
        if (unknown.length > 0) {
          return {
            content: [{
              type: 'text',
              text: `❌ Not an event of a table: ${unknown.join(', ')}. Nothing was generated.\nDataEventType has: ${TABLE_EVENTS.join(', ')}`,
            }],
            isError: true,
          };
        }
        const extTemplate = args.pattern === 'event-handler'
          ? (base: string) => eventHandlerTemplate(base, events)
          : extensionTemplates[args.pattern];
        if (!extTemplate) {
          return {
            content: [{ type: 'text', text: `Unknown extension pattern: ${args.pattern}` }],
            isError: true,
          };
        }
        // event-handler is not an extension class and ignores the name.
        const className = nameClass(args.pattern === 'form-handler' ? `${baseName}Form` : baseName);
        code = extTemplate(baseName, className);
        displayName = baseName;

        if (args.pattern === 'event-handler') {
          namingNote = `📌 **Generated class:** \`${baseName}EventHandler\`\n` +
            `  Handles ${events.join(', ')} of \`${baseName}\`` +
            `${args.events?.length ? '' : ' (the default; name others in params: {"events": ["Inserting"]})'}\n` +
            `  Add more handlers by repeating the [DataEventHandler] method with another DataEventType. ` +
            `[SubscribesTo] is for delegates.`;
        } else if (args.pattern === 'class-extension') {
          const namingLine = named
            ? `📌 **Naming:** Generated class: \`${className}\`\n  Base class: \`${baseName}\`\n${styleLine}`
            : `⚠️ **No prefix resolved** — set \`EXTENSION_PREFIX\` env var or pass \`modelName\` argument.\n  Generated bare name without prefix infix (e.g. \`${baseName}_Extension\`) which is **not MS-compliant**.`;
          namingNote = namingLine + '\n\n' +
            `🚨 **REQUIRED before adding CoC methods:**\n` +
            `   Call \`${readMethodCall('class', baseName, '<methodName>')}\` for EACH method you want to wrap.\n` +
            `   X++ does NOT support method overloading — adding both \`public boolean foo()\` and \`public static boolean foo()\`\n` +
            `   in the same class will always cause a compile error.\n` +
            `   The signature tool tells you whether the original is \`static\` or instance, so you generate exactly ONE CoC method.`;
        } else {
          namingNote = named
            ? `📌 **Naming:** Generated class: \`${className}\`\n  Base element: \`${baseName}\`\n${styleLine}`
            : `⚠️ **No prefix resolved** — set \`EXTENSION_PREFIX\` env var or pass \`modelName\` argument.\n  Generated bare name without prefix infix (e.g. \`${baseName}_Extension\`) which is **not MS-compliant**.`;
        }
      }
    } else if (args.pattern === 'systest') {
      // name is the TARGET (class or table); the test class is named after it. No
      // prefix is applied — the target already carries one, and <Target>Test is
      // the naming the platform's own tests use.
      const targetClass = args.name.trim();
      const methods = (args.testMethods ?? []).map(m => m.trim()).filter(Boolean);
      const kind = args.testTargetType ?? 'class';
      // The contract a service test builds is a PARAMETER, never derived: the
      // sysoperation scaffold emits `{N}DataContract` while hand-written services
      // commonly use `{N}Contract`, so deriving it produces a class that does not
      // exist — and the compiler's message for that names the contract, not the
      // guess that invented it.
      const contractClass = (args.baseName ?? '').trim()
        || `${targetClass.replace(/Service$/i, '')}Contract`;
      const requestedName = args.className?.trim();
      const defaultName = {
        class: `${targetClass}Test`,
        table: `${targetClass}Test`,
        coc: `${targetClass}CocTest`,
        'event-handler': `${targetClass}EventTest`,
        service: `${targetClass}Test`,
        'report-dp': `${targetClass}Test`,
      }[kind] ?? `${targetClass}Test`;
      const testClassName = requestedName && /^[A-Za-z_]\w*$/.test(requestedName) ? requestedName : defaultName;
      // A report DP test needs two names the generator cannot derive: the dataset
      // getter (developer-written, and the platform ships a typo'd one) and the
      // temp-table type it returns. `datasetAccessor` already exists for the
      // report-dataset-extension pattern and means the same thing here.
      const accessor = (args.datasetAccessor ?? '').trim() || `get${targetClass.replace(/DP$/i, '')}Tmp`;
      const tmpBuffer = `${targetClass.replace(/DP$/i, '')}Tmp`;
      code = kind === 'table' ? sysTestTableTemplate(targetClass, methods)
        : kind === 'coc' ? sysTestCocTemplate(targetClass, methods)
        : kind === 'event-handler' ? sysTestEventHandlerTemplate(targetClass, methods)
        : kind === 'service' ? sysTestServiceTemplate(targetClass, contractClass, methods)
        : kind === 'report-dp'
          ? sysTestReportDpTemplate(targetClass, contractClass, accessor, tmpBuffer, methods)
          : sysTestTemplate(targetClass, methods, staticMethodsOf(context?.symbolIndex?.getReadDb(), targetClass, methods));
      code = code.replace(`class ${defaultName} extends SysTestCase`, `class ${testClassName} extends SysTestCase`);
      // Attributes and the ATL arrange are post-processing on purpose: they apply
      // identically to all six shapes, and threading two more parameters through
      // six template signatures would put the placement rule in six places.
      code = applySysTestAttributes(code, args.attributes ?? []);
      if (args.arrange === 'atl') {
        // Only a table-shaped target has a buffer ATL could produce; for the rest
        // the root construct is still the right opening line.
        code = applyAtlArrange(code, kind === 'table' || kind === 'event-handler' ? targetClass : undefined);
      }
      displayName = testClassName;
      // Per-kind headline. The kinds differ in WHAT they observe, and saying it
      // wrong is expensive: a CoC test that names the wrapper class tests the
      // wrapper in isolation and passes with `next` never reached.
      const kindNote = {
        class: 'calling the method and asserting the returned value. For input that must be rejected, call `this.parmExceptionExpected(true)` before the method.',
        table: 'against a **table buffer**: `initValue()`, the boolean verdict, and the infolog line the rule writes. A validation test gets a rejecting AND an accepting case — a rule that refuses everything passes the rejecting one.',
        coc: 'against the **base class**, never the wrapper: CoC is transparent at the call site, so a test that names the `_Extension` class proves nothing about `next`. Remove the wrapper and these tests must fail — that is what makes them a test OF the wrapper.',
        'event-handler': 'by performing the **write** and reading back what the handler changed. A handler fires out of band and cannot return a value, so there is nothing else to observe. Both halves are generated: it must fire when it should, AND leave an explicit value alone.',
        service: 'calling the service **directly** with a hand-built contract — no controller, no dialog, no batch queue. That is what keeps it fast and deterministic.',
        'report-dp': 'driving the data provider **directly**: a hand-built contract, processReport(), and the staged rows read back through the dataset getter. No controller and no render request — the X++ half of a report ends where the RDL begins, and whether the design binds a field is a Report Designer question, not a SysTest one.',
      }[kind] ?? 'calling the method and asserting the returned value.';
      namingNote =
        `📌 **Generated:** \`${testClassName} extends SysTestCase\` — one [SysTestMethod] per ` +
        `target method${methods.length ? ` (${methods.join(', ')})` : ''}, ` + kindNote + '\n\n' +
        (kind === 'table'
          ? '⚠️ `assertExpectedInfoLogMessage` scans the infolog for TEXT. Pass the resolved label ' +
            'text, not the `"@Label:Id"` the rule passes to `checkFailed` — the infolog holds the ' +
            'resolved string, so the id never matches.\n\n'
          : '') +
        (kind === 'service'
          ? `ℹ️ Contract class: \`${contractClass}\`. Pass \`baseName\` to name a different one — it is not derived from ` +
            'the service name, because the scaffold emits `{N}DataContract` and hand-written services ' +
            'commonly use `{N}Contract`.\n\n'
          : '') +
        `🔴 **Every test fails as written.** That is the point: run it first and watch it fail, so a ` +
        `later pass means the behaviour arrived rather than the assertion being empty. Replace each ` +
        `\`this.fail(...)\` and each TODO with the assertion the test exists for.\n\n` +
        `**The cycle:** \`d365fo_file(action="create", objectType="class")\` → ` +
        `\`build_d365fo_project\` (must COMPILE — red means a failing assertion, not a broken file) → ` +
        `\`run_systest_class(className="${testClassName}")\` — **expect it to fail**, and it will say so: ` +
        `the runner reports "Red phase confirmed" while the scaffold's \`this.fail(...)\` lines are still ` +
        `there, and warns you if everything passes on a class created this session. → implement → build → ` +
        `run again (expect green) → \`run_bp_check\`.\n\n` +
        `ℹ️ [SysTestMethod] and [SysTestCheckInTest] are in ApplicationFoundation. The model needs a ` +
        `reference to **TestEssentials** only if you add [SysTestCategory], [SysTestOwner] or ` +
        `[SysTestPriority]. Call a static method as \`Class::method()\`, without the instance. Details: \`get_knowledge(topic="unit-testing")\`.`;
    } else if (args.pattern === 'sysoperation') {
      // sysoperation is handled separately so we can pass the optional serviceMethod param
      let finalName = applyObjectPrefix(args.name, prefix, resolvedModelName || undefined);
      const suffix = getObjectSuffix();
      finalName = applyObjectSuffix(finalName, suffix);
      const serviceMethod = args.serviceMethod?.trim() || 'process';
      code = sysOperationTemplate(finalName, serviceMethod);
      displayName = finalName;
      namingNote = prefix
        ? `📌 **Naming (MS guidelines):** Object prefix: \`${prefix}\` → generates \`${finalName}DataContract\`, \`${finalName}Controller\`, \`${finalName}Service\`\n` +
          `   Service method: \`${serviceMethod}(${finalName}DataContract _contract)\``
        : isNoPrefixMode()
          ? `${noPrefixNote}generates \`${finalName}DataContract\`, \`${finalName}Controller\`, \`${finalName}Service\`\n` +
            `   Service method: \`${serviceMethod}(${finalName}DataContract _contract)\``
          : `⚠️ **No prefix resolved** — set \`EXTENSION_PREFIX\` env var or pass \`modelName\`.\n` +
            `   Service method: \`${serviceMethod}(${finalName}DataContract _contract)\``;
    } else {
      // New element pattern — apply prefix to the name
      const newTemplate = newElementTemplates[args.pattern];
      if (!newTemplate) {
        return {
          content: [{ type: 'text', text: `Unknown pattern: ${args.pattern}` }],
          isError: true,
        };
      }
      let finalName = applyObjectPrefix(args.name, prefix, resolvedModelName || undefined);
      const suffix = getObjectSuffix();
      finalName = applyObjectSuffix(finalName, suffix);
      code = newTemplate(finalName);
      displayName = finalName;
      namingNote = prefix
        ? `📌 **Naming (MS guidelines):** Object name with prefix: \`${finalName}\``
        : isNoPrefixMode()
        ? `${noPrefixNote}object name as given: \`${finalName}\``
        : `⚠️ **No prefix resolved** — set \`EXTENSION_PREFIX\` env var or pass \`modelName\` to auto-prefix new objects.`;
    }

    return {
      content: [
        {
          type: 'text',
          text:
            `Generated ${args.pattern} template for "${displayName}":\n\n` +
            `\`\`\`xpp\n${code.trim()}\n\`\`\`\n\n` +
            `---\n\n` +
            namingNote +
            // as-given (#1134): the server adds no token, so a name derived above is a
            // placeholder the caller has to rename before create writes it.
            // A class format named the CoC class: that name is the convention, not a placeholder.
            (isAsGivenNamingMode() && !(PATTERN_BASE_TYPE[args.pattern] && classFormatsActive())
              ? `\n⚠️ naming.prefixSource=as-given: names derived here carry no token and are written exactly ` +
                `as passed — rename them by the project's instruction file before d365fo_file(action="create").`
              : '') +
            (/literalStr\("(?!@)/.test(code)
              ? '\n⚠️ The texts in literalStr("…") and defaultCaption() are placeholders: replace them with labels, xppbp reports raw text.'
              : '') +
            // Only the CoC signature rule earns a line here: guessing static vs
            // instance produces code that fails to compile. The rest was a menu
            // of optional follow-ups — and it named tools that do not exist
            // (`find_coc_extensions`) with argument forms analyze_code rejects
            // (positional, not `className`/`methodName`), so following it cost a
            // failed call before the agent could get anything useful.
            (args.pattern === 'class-extension'
              ? `\n\n⚠️ Before writing any CoC method call \`${readMethodCall('class', displayName, '<methodName>')}\` — ` +
                `never guess static vs instance, the return type or the parameter list. ` +
                `Existing wrappers: \`extension_info(mode="coc", target="${displayName}")\`.`
              : ``),
        },
      ],
    };
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error generating code: ${error instanceof Error ? error.message : 'Unknown error'}`,
        },
      ],
      isError: true,
    };
  }
}
