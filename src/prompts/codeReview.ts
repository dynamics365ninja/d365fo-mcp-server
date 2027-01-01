/**
 * MCP Prompt: X++ Code Review
 * Provides code review prompts for X++ best practices
 */

import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { GetPromptRequestSchema, ListPromptsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../types/context.js';
import { resolveIndexedFilePath } from '../utils/indexedFilePath.js';
import { getSystemInstructionsPromptDefinition, handleSystemInstructionsPrompt } from './systemInstructions.js';

const CodeReviewArgsSchema = z.object({
  code: z.string().describe('X++ code to review'),
});

const ExplainClassArgsSchema = z.object({
  className: z.string().describe('Name of the class to explain'),
});

export function registerCodeReviewPrompt(server: Server, context: XppServerContext): void {
  const { symbolIndex, parser } = context;

  server.setRequestHandler(ListPromptsRequestSchema, async () => {
    // Same reason as the resource handlers (src/resources/index.ts): stdio logs
    // nothing per request, so without this line a client that reads our prompts
    // and one that ignores them look identical.
    process.stderr.write('[prompts] 💬 prompts/list — client enumerated the MCP prompts\n');
    return {
      prompts: [
        getSystemInstructionsPromptDefinition(),
        {
          name: 'xpp_create_file',
          description: '🔥 USE THIS WHEN CREATING D365FO FILES: Mandatory workflow for creating D365FO classes, tables, forms, enums. ALWAYS use d365fo_file(action="create") tool FIRST.',
          arguments: [],
        },
        {
          name: 'xpp_code_review',
          description: 'Review X++ code for best practices and potential issues',
          arguments: [
            {
              name: 'code',
              description: 'X++ code to review',
              required: true,
            },
          ],
        },
        {
          name: 'xpp_explain_class',
          description: 'Get a detailed explanation of an X++ class',
          arguments: [
            {
              name: 'className',
              description: 'Name of the class to explain',
              required: true,
            },
          ],
        },
        {
          name: 'xpp_extension_guide',
          description: 'Complete guide for CoC (Chain of Command) extensions and event handlers in D365FO',
          arguments: [],
        },
        {
          name: 'xpp_security_guide',
          description: 'D365FO security model creation guide: privilege, duty, role, and menu item workflow',
          arguments: [
            {
              name: 'featureName',
              description: 'Feature or object name for context (optional)',
              required: false,
            },
          ],
        },
        {
          name: 'xpp_sysoperation_guide',
          description: 'SysOperation framework reference: DataContract + Controller + Service pattern for batch operations',
          arguments: [
            {
              name: 'operationDescription',
              description: 'Description of the operation to implement (optional)',
              required: false,
            },
          ],
        },
        {
          name: 'xpp_data_entity_guide',
          description: 'Data entity development guide: OData, DMF, staging tables, computed columns',
          arguments: [
            {
              name: 'entityCategory',
              description: 'Entity category: Parameters, Configuration, Reference, Master, Document or Transaction (optional)',
              required: false,
            },
          ],
        },
      ],
    };
  });

  // Handle prompt requests
  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const promptName = request.params.name;
    process.stderr.write(`[prompts] 💬 prompts/get ${promptName}\n`);

    // Handle system instructions prompt
    if (promptName === 'xpp_system_instructions') {
      return handleSystemInstructionsPrompt();
    }

    // Handle file creation prompt
    if (promptName === 'xpp_create_file') {
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `🔥 CRITICAL: File Creation Workflow for D365FO

When user asks to CREATE any D365FO object (class, table, form, enum, query, view):

MANDATORY STEPS (NO EXCEPTIONS):

1. ALWAYS call d365fo_file(action="create") FIRST:
   - objectType: class/table/form/enum/query/view
   - objectName: from user request
   - modelName: auto-detected from .mcp.json (NEVER ask user)
   - addToProject: true
   - sourceCode: generated X++ code

2. IF d365fo_file(action="create") fails:
   THEN STOP and report the error to the user.
   NEVER fall back to create_file or PowerShell.

FORBIDDEN:
❌ NEVER use d365fo_file(action="generate") + create_file as a fallback
❌ NEVER use create_file directly for D365FO objects
❌ NEVER skip d365fo_file(action="create")

Example:
User: "Create class MyHelper"
You: d365fo_file({
  action: "create",
  objectType: "class",
  objectName: "MyHelper", 
  modelName: "CustomCore",
  addToProject: true,
  sourceCode: "..."
})`,
            },
          },
        ],
      };
    }

    if (promptName === 'xpp_code_review') {
      const args = CodeReviewArgsSchema.parse(request.params.arguments || {});

      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Please review the following X++ code for:
1. Best practices compliance
2. Performance considerations
3. Security issues
4. Transaction handling (ttsbegin/ttscommit)
5. Error handling patterns
6. Naming conventions
7. Code structure and organization
8. Deprecated API usage (today() → DateTimeUtil::getToday, RunBase → SysOperation)
9. Hardcoded strings — must use label references @ModelName:LabelId
10. Nested data access loops (while select inside while select → use joins)

Code to review:
\`\`\`xpp
${args.code}
\`\`\``,
            },
          },
        ],
      };
    }

    if (promptName === 'xpp_explain_class') {
      const args = ExplainClassArgsSchema.parse(request.params.arguments || {});
      const classSymbol = symbolIndex.getSymbolByName(args.className, 'class');
      
      let classSource = 'Class not found in index';

      if (classSymbol) {
        try {
          const classInfo = await parser.parseClassFile(resolveIndexedFilePath(classSymbol.filePath));
          if (classInfo.success && classInfo.data) {
            classSource = [
              classInfo.data.declaration,
              ...classInfo.data.methods.map((m: { source: string }) => m.source),
            ].join('\n\n');
          }
        } catch (error) {
          classSource = `Error loading class: ${error}`;
        }
      }

      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Please explain the following X++ class "${args.className}", including:
1. Purpose and responsibilities
2. How it fits in D365 F&O architecture
3. Key methods and their functionality
4. Usage patterns and examples
5. Dependencies and relationships

Class source:
\`\`\`xpp
${classSource}
\`\`\``,
            },
          },
        ],
      };
    }

    if (promptName === 'xpp_extension_guide') {
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `# D365FO Extension Guide: CoC and Event Handlers

## Chain of Command (CoC) Extensions

Use CoC when you need to wrap or augment an existing method's logic.

### Prerequisites
1. Call \`get_object_info(objectType="class", name, options:{"method":"<name>","include":"signature"})\` to get exact parameter types and return type
2. Call \`extension_info(mode="coc")\` to check if the method is already wrapped
3. Call \`extension_info(mode="points")\` to verify the method is CoC-eligible (not \`final\` / \`[Hookable(false)]\`)

### Class rule
\`\`\`xpp
[ExtensionOf(classStr(SalesFormLetter))]
final class SalesFormLetterWHS_Extension
{
    public void run()
    {
        // Pre-processing (optional)
        next run();     // ALWAYS call next — never skip it
        // Post-processing (optional)
    }
}
\`\`\`

### Naming
- Class extensions:  \`{Base}{Prefix}_Extension\`   e.g. \`SalesFormLetterWHS_Extension\`
- Table/form/enum:   \`{Base}.{Prefix}Extension\`    e.g. \`SalesTable.WHSExtension\` (AOT name)

### Rules
- ALWAYS call \`next methodName(...)\` with ALL original parameters preserved
- Call \`next\` exactly ONCE (COC004): put your code before it for pre-processing, after it for post-processing, or on both sides of that single call to wrap it
- Use \`generate_object(mode="pattern") pattern='table-extension'\` or \`'form-handler'\` for the skeleton

---

## Event Handler Pattern (SubscribesTo)

Use event handlers for loosely-coupled reactions to table/class/form events.

### When to use
- Need to react to standard table events (onInserted, onUpdated, onDeleted, onValidatedWrite …)
- Avoid tight coupling — no need to wrap a method

### Workflow
1. Call \`extension_info(mode="points")\` with the target class/table to see available events
2. Call \`extension_info(mode="events")\` to check if the event already has handlers (avoid duplicates)
3. Use \`generate_object(mode="pattern") pattern='event-handler' name='{BaseName}EventHandler' baseName='{BaseName}'\`

### Template
\`\`\`xpp
public final class CustTableEventHandler
{
    [DataEventHandler(tableStr(CustTable), DataEventType::Inserted)]
    public static void CustTable_onInserted(Common _sender, DataEventArgs _e)
    {
        CustTable record = _sender;
        // Logic here
    }
}
\`\`\`

### Rules
- Attribute-bound handlers ([DataEventHandler], [SubscribesTo], [PreHandlerFor], [PostHandlerFor]) MUST be \`static public void\`; only a handler added at run time with \`+= eventhandler(...)\` may be an instance method
- Standard table data events (onInserted, onUpdated, onDeleted, onValidatedWrite, etc.) → use \`[DataEventHandler(tableStr(...), DataEventType::...)]\`
- Custom delegates only → use \`[SubscribesTo(tableStr(...), delegateStr(...))]\`
- Table events → use \`tableStr()\`; class events → \`classStr()\`; form events → \`formStr()\`

---

## When to use CoC vs Event Handlers

| Scenario | Use |
|---|---|
| Modify return value of a method | CoC |
| Add logic before/after a specific method | CoC |
| React to a data change across the codebase | Event Handler |
| Avoid dependency on a specific class | Event Handler |
| Method is \`final\` or \`[Hookable(false)]\` | Neither — use delegate or different approach |
`,
            },
          },
        ],
      };
    }

    if (promptName === 'xpp_security_guide') {
      const featureName = (request.params.arguments as any)?.featureName || '';
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `# D365FO Security Model Creation Guide${featureName ? ` — ${featureName}` : ''}

## Security Hierarchy
\`\`\`
Role (e.g. CustInvoiceAccountsReceivableClerk)
  └── Duty  (e.g. CustCustomerMasterInquire)
        └── Privilege  (e.g. CustTableView)
              └── Entry Point (e.g. MenuItemDisplay: CustTable)
\`\`\`

## Step-by-Step Workflow

### 1. Check existing coverage first
\`\`\`
security_info(mode="coverage", objectName: "CustTable", objectType: "form")
\`\`\`

### 2. Create the menu item
The reply of each create names the object it wrote, often with the model prefix added. Use that name in the steps after it.
\`\`\`
d365fo_file(action="create", objectType: "menu-item-display", objectName: "MyFeature", properties: {label: "@MyModel:MyFeature", object: "MyFeatureForm", objectType: "Form"})
\`\`\`

### 3. Create the privileges, always BOTH View and Maintain
\`\`\`
d365fo_file(action="create", objectType: "security-privilege", objectName: "MyFeatureView", properties: {label: "@MyModel:MyFeatureView", targetObject: "MyFeature", objectType: "MenuItemDisplay", accessLevel: "view"})
d365fo_file(action="create", objectType: "security-privilege", objectName: "MyFeatureMaintain", properties: {label: "@MyModel:MyFeatureMaintain", targetObject: "MyFeature", objectType: "MenuItemDisplay", accessLevel: "maintain"})
\`\`\`
\`generate_object(mode="pattern", pattern="security-privilege")\` shows both as text and writes nothing.

### 4. Create one duty per access level
\`\`\`
d365fo_file(action="create", objectType: "security-duty", objectName: "MyFeatureInquire", properties: {label: "@MyModel:MyFeatureInquire", privileges: ["MyFeatureView"]})
d365fo_file(action="create", objectType: "security-duty", objectName: "MyFeatureMaintain", properties: {label: "@MyModel:MyFeatureMaintain", privileges: ["MyFeatureMaintain"]})
\`\`\`

### 5. Assign the duties to a role
\`\`\`
security_info(mode="artifact", name: "CustInvoiceAccountsReceivableClerk", artifactType: "role")
\`\`\`
Your own role: \`d365fo_file(action="modify", objectType: "security-role", operation: "add-duty", dutyName: ...)\`. A standard role: the same operation with \`objectType: "security-role-extension"\`.

## Naming Conventions

| Object | Pattern | Example |
|---|---|---|
| Privilege (view) | \`{Object}View\` | \`CustTableView\` |
| Privilege (maintain) | \`{Object}Maintain\` | \`CustTableMaintain\` |
| Duty (view) | \`{Object}Inquire\` | \`CustCustomerMasterInquire\` |
| Duty (maintain) | \`{Object}Maintain\` | \`CustCustomersMaintain\` |
| Menu item | Match form/class name | \`CustTable\` |

## Segregation of Duties
- Keep View and Maintain in separate duties: a rule names two duties, so it cannot split one
- Use \`security_info(mode="artifact")\` to verify existing duty assignments before creating new ones
`,
            },
          },
        ],
      };
    }

    if (promptName === 'xpp_sysoperation_guide') {
      const operationDescription = (request.params.arguments as any)?.operationDescription || '';
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `# D365FO SysOperation Framework Guide${operationDescription ? `\nOperation: ${operationDescription}` : ''}

## Overview
SysOperation is the **modern replacement for RunBaseBatch**. Always use SysOperation for new batch/dialog operations.
Generate the full scaffold with: \`generate_object(mode="pattern", pattern: "sysoperation", name: "MyOperation")\`

## Three Classes

### 1. DataContract — stores parameters
\`\`\`xpp
[DataContractAttribute]
public final class MyOperationDataContract
{
    TransDate   transDate;

    [DataMemberAttribute('TransDate'),
     SysOperationLabelAttribute(literalStr("@MyModel:TransDate"))]
    public TransDate parmTransDate(TransDate _transDate = transDate)
    {
        transDate = _transDate;
        return transDate;
    }
}
\`\`\`

**Rules:**
- Each parameter = one field + one \`parmXxx\` method
- \`[DataMemberAttribute('FieldName')]\` maps to dialog/DMF field name
- NEVER use \`pack()\`/\`unpack()\` — that's the old RunBase pattern
- For grouped parameters, use sub-contracts: \`[DataMemberAttribute] public SubContract parmSub(...)\`

### 2. Controller — entry point and execution mode
\`\`\`xpp
class MyOperationController extends SysOperationServiceController
{
    protected ClassDescription defaultCaption()
    {
        return "@MyModel:MyOperation";
    }

    public static void main(Args _args)
    {
        MyOperationController controller = new MyOperationController(
            classStr(MyOperationService),
            methodStr(MyOperationService, processMyOperation),
            SysOperationExecutionMode::Synchronous);  // or Asynchronous / ScheduledBatch
        controller.startOperation();
    }
}
\`\`\`

**Execution modes:**
| Mode | Use case |
|---|---|
| \`Synchronous\` | Fast operations, immediate result needed |
| \`Asynchronous\` | The default: runs in its own session, the user goes on working |
| \`ReliableAsynchronous\` | The same through a batch job, so it survives the user's session |
| \`ScheduledBatch\` | A batch job the user can schedule |

### 3. Service — business logic
\`\`\`xpp
class MyOperationService extends SysOperationServiceBase
{
    public void processMyOperation(MyOperationDataContract _contract)
    {
        TransDate transDate = _contract.parmTransDate();

        ttsbegin;
        // Business logic here
        ttscommit;
    }
}
\`\`\`

**Rules:**
- Do NOT mark the service method \`[SysEntryPointAttribute]\`: it is obsolete and xppc warns. Access comes from the privilege on the menu item
- Use \`ttsbegin/ttscommit\` for all database writes
- Never catch exceptions inside tts block — let the framework roll back

## UIBuilder (Advanced Dialog Customization)

Use \`SysOperationAutomaticUIBuilder\` to customize the dialog beyond DataContract defaults:

\`\`\`xpp
// On the contract: [DataContractAttribute, SysOperationContractProcessingAttribute(classStr(MyOperationUIBuilder))]
class MyOperationUIBuilder extends SysOperationAutomaticUIBuilder
{
    public void postBuild()
    {
        super();
        // Access and customize dialog controls after they're auto-built
        DialogField dateField = this.bindInfo().getDialogField(
            this.dataContractObject(), methodStr(MyOperationDataContract, parmTransDate));
        dateField.lookupButton(FormLookupButton::Always);
    }

    public void postRun()
    {
        super();
        // Register event handlers for dialog controls (e.g. lookup, modified)
    }
}
\`\`\`

## SysOperation vs RunBase Decision

| Feature | SysOperation ✅ | RunBase (legacy: extend existing classes only) |
|---|---|---|
| Serialization | Automatic via DataContract | Manual pack()/unpack() |
| Dialog | Auto-generated from parm methods | Manual dialogFields |
| Batch support | Built-in | Manual canGoBatch() |
| Extensibility | CoC on service/controller | Hard to extend |
| State management | Framework-managed | Manual container |

## Error Handling
\`\`\`xpp
try
{
    ttsbegin;
    // logic
    ttscommit;
}
catch (Exception::Error)
{
    // The transaction is already rolled back. Add context, then rethrow:
    // a batch task whose exception is swallowed ends as successful.
    error("@MyModel:MyOperationFailed");
    throw;
}
\`\`\`

## Testing
\`\`\`xpp
// Call the service with a contract: no dialog, no batch
MyOperationDataContract contract = new MyOperationDataContract();
contract.parmTransDate(DateTimeUtil::getToday(DateTimeUtil::getUserPreferredTimeZone()));
new MyOperationService().processMyOperation(contract);
\`\`\`
`,
            },
          },
        ],
      };
    }

    if (promptName === 'xpp_data_entity_guide') {
      const entityCategory = (request.params.arguments as any)?.entityCategory || '';
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `# D365FO Data Entity Development Guide${entityCategory ? `\nCategory: ${entityCategory}` : ''}

## Entity Categories

| Category | Purpose | Example |
|---|---|---|
| \`Parameters\` | System/module configuration | LedgerParameters |
| \`Reference\` | Lookup/master data without transactions | Currency |
| \`Master\` | Core business objects | Customer, Vendor |
| \`Document\` | Business transactions with header/lines | SalesOrder |
| \`Transaction\` | Posted/immutable records | GeneralJournalEntry |
| \`Configuration\` | Setup that other setup depends on; rare | |

## Checking Existing Entities
\`\`\`
get_object_info(objectType: "data-entity", name: "CustCustomerV3Entity")
\`\`\`

## Structure Pattern
An entity is metadata (AxDataEntityView): its data sources, fields, keys and the properties below are XML, and no attribute declares them. Its class only holds the methods:
\`\`\`xpp
public class MyCustomerEntity extends common
{
}
\`\`\`

## Key Properties (set in XML)
| Property | Description |
|---|---|
| \`PublicEntityName\` | OData entity type (singular, PascalCase) |
| \`PublicCollectionName\` | OData resource in the URL: \`/data/{PublicCollectionName}\` (plural) |
| \`IsPublic\` | Expose via OData endpoint |
| \`DataManagementEnabled\` | Enable for DMF import/export |
| \`EntityCategory\` | One of the categories above; no element means Master |
| \`DataManagementStagingTable\` | Staging table for DMF; create with dataManagementEnabled writes it too |

## OData vs DMF Considerations
- **OData**: Set \`IsPublic = Yes\`, the URL uses \`PublicCollectionName\`
- **DMF (Data Management)**: Set \`DataManagementEnabled = Yes\` and define a staging table
- Both can be enabled simultaneously

## Computed Columns
For fields that come from complex joins or expressions:
\`\`\`xpp
private static str computeAccountNum()
{
    // Return a SQL expression as a string: entity, its data source, the field
    return SysComputedColumn::returnField(
        tableStr(MyCustomerEntity),
        dataEntityDataSourceStr(MyCustomerEntity, CustTable),
        fieldStr(CustTable, AccountNum));
}
\`\`\`

## Keys and Indexes
- Every entity needs at least one **natural key** (for OData upsert and DMF deduplication)
- Key fields should be the business identifier (AccountNum, ItemId, etc.) — NOT RecId

## Common Pitfalls
- After adding fields, run **Refresh entity list** in Data Management workspace
- Computed columns must return a valid SQL expression string, not an X++ value
- Mandatory fields on staging table must have defaults or be mapped from source
- Use \`get_object_info(objectType: "data-entity", name: ...)\` to inspect the current entity's data sources and fields

## Workflow
1. \`get_object_info(objectType: "data-entity", name: "...")\` — check if entity already exists
2. \`d365fo_file(action: "create", objectType: "data-entity", ...)\` — create the entity; with \`dataManagementEnabled\` the staging table is created too
3. Build when the user asks for it
4. After deployment: refresh entity list in Data Management
`,
            },
          },
        ],
      };
    }

    throw new Error(`Unknown prompt: ${promptName}`);
  });
}
