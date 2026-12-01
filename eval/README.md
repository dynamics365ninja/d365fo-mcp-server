# 🧪 Eval loop

Does the server, used through its own tools, produce D365FO artifacts that compile, are
BP-clean, carry everything that was asked for and behave correctly? The loop answers that
with a small set of **task types** run on a D365FO VM, and turns each failure into a fix.

```
eval/
├── tasks/<id>.json     one task type each: instruction + what must be true afterwards
├── systests/<name>.xml SysTest classes for the tasks judged on behaviour
├── runs/               run records (local, gitignored)
└── *.snapshot.json …   knowledge-audit and compiler-fact snapshots (not part of the loop)
```

One wave is every task once. `npm run eval -- list` names them. Rerun only what failed
after a fix; run the whole wave before a release.

## Commands

```
npm run eval -- list
npm run eval -- clean <modelDir>          # exit 1 while the sandbox holds any object
npm run eval -- check <taskId> --model-dir <dir> --build-log <file> [--bp-output <file>]
                [--systest <file>]... [--started <ISO>] [--tool-calls N] [--failed-calls N]
                [--class <CLASS>] [--note "..."]
npm run eval -- report                    # latest run per task, effort, failure details
```

`<modelDir>` is the sandbox folder that holds the `Ax*` directories
(`<PackagesLocalDirectory>/<Model>/<Model>`). `check` exits 0 (pass), 1 (fail) or
3 (incomplete).

## Verdict

| Dimension | Passes when | Unknown (`incomplete`) when |
|---|---|---|
| build | `✅`/`⚠️ Build succeeded` from a **full** build, without form pattern errors or missing OData actions | no log, incremental build, still running |
| bp | no finding outside the task's `bpAllow` | not run, did not finish, stale model, summary only, known findings hidden |
| assertions | every `expect` holds and nothing in `absent` exists | never |
| systest | each declared class is named in a run that passed | no run shows it passed |

Any failing dimension fails the task. A missing piece of evidence is never a pass.

## Running a wave (on the VM)

`/eval-run` (all tasks) or `/eval-run <id> …` drives this. The `d365fo-eval` MCP server
must run in `full` mode with the C# bridge against a **throwaway sandbox model**
(`config/d365fo-mcp-eval.json`).

**Once per wave:** `clean` reports a clean sandbox and the empty model builds. If either
the build, the bridge or the symbol index is broken, stop: that is one environment
problem, not twelve task failures.

**Per task:**

1. Note the start time (ISO, UTC).
2. Implement the instruction through the grounded tool path only
   (`prepare` → query tools → `validate_code` → `generate_object` / `d365fo_file`).
   No hand-edited XML.
3. If the task declares `systests`, create each class in the sandbox from its file
   (`d365fo_file(action="create", xmlContent=…)`).
4. Delete `.warning-baseline.json` from the eval server's data folder (next to its index
   database, `data/` in a default checkout). With a baseline present the best-practice reply
   lists new findings only, and a repeated build of the same task comes out `incomplete`.
   Do this before **every** build.
5. Build **once**, with everything in one call:
   `build_d365fo_project(modelName, fullBuild: true, force: true, bpCheck: true)`, adding
   `dbSync: true` when a SysTest touches a table. Save the reply's verdict line and its
   best-practice section verbatim to a file. If that section is only a summary, pass the
   full report it names with `--bp-output`.
6. Run the SysTests with `run_systest_class`; save each reply verbatim.
7. `check`, passing the number of tool calls spent and how many failed.
8. Roll back: undo or delete what the task wrote, reindex, and confirm `clean`.

**Two attempts at most.** If the task still fails after one correction, record it and move
on — a failure is the result the loop is after, and long repair sessions are what made the
old loop take days.

## Failure classes

Pass `--class` and a one-line `--note` (the hypothesis) on a run that did not pass.

| Class | Meaning | Becomes a fix? |
|---|---|---|
| `TOOL_DEFECT` | a tool returned wrong or missing data, or dropped input, and was faithfully used | yes |
| `KNOWLEDGE_GAP` | the knowledge base lacks or misstates a rule the task needed | yes |
| `VALIDATOR_GAP` | a gate passed a bad write, or blocked a valid one | yes |
| `MODEL_ERROR` | the tool output was correct and the agent misused it | no |
| `ENV_FLAKE` | infrastructure: build server, locking, timeout | no |

A tool that **asserts a falsehood** (success for a discarded parameter, "not found" when
the bridge was unreachable, a clean BP verdict for a check that never ran) is the most
damaging class. Making that failure honest is a real fix.

## Fixing what failed

`/eval-improve` works from `npm run eval -- report`: reproduce the defect as a VM-free
repo test that fails, fix it, run the suite, then rerun the failed task on the VM. The
running MCP server must be rebuilt and restarted before a rerun can see the fix.

## Adding or changing a task

Prefer extending an existing task type over adding one: the wave's duration is mostly one
full build per task. A task is a JSON file (the contract is `src/eval/tasks.ts`):

```jsonc
{
  "id": "data-model",                 // equals the file name
  "title": "…",
  "instruction": "…",                 // self-contained; creates its own inputs
  "expect": [{
    "object": "AxTable/*ContosoEvalAsset",        // exactly one file; * covers a model prefix
    "has":   ["Fields/AxTableField[Name=AssetId]/Mandatory=Yes"],
    "lacks": ["**/AxTableIndexField[DataField=Obsolete]"],
    "code":  ["next\\s+insert\\s*\\("],           // regex over the X++ source
    "codeLacks": []
  }],
  "absent": ["AxMenuItemDisplay/*ContosoEvalGone"],
  "systests": ["eval/systests/batch.xml"],
  "bpAllow": ["BPErrorTableMissingFormRef"]       // findings the instruction cannot avoid
}
```

- Paths start below the root element; `**` matches any depth; a trailing `=value` and
  `[Child=value]` accept `*`.
- Assert what the instruction asks for, especially properties a tool could drop silently.
  Assertions read the file, not what Microsoft's deserializer kept; element order is
  covered by the writer unit tests.
- Name objects `ContosoEval…`, unique to the task, so tasks never depend on each other.
- `bpAllow` grows only from evidence: a run that shows the finding cannot be avoided.

## Sandbox prerequisites

- The SysTests call the `ContosoEval…` objects by exactly those names. The sandbox prefix
  `Con` leaves them unchanged; a naming setting that renames them breaks the build of every
  task with a SysTest, which is a configuration problem, not a tool defect.
- `Descriptor/<Model>.xml` must list in `ModuleReferences` every package a task names
  directly (xppc does not resolve them transitively) — `coc-events` needs
  `FleetManagement`. A missing entry reads like a tool defect and is an `ENV_FLAKE`.
- If `run_systest_class` reports a database login failure, `SysTestConsole.exe.config`
  differs from the AOS `web.config`; the tool lists which settings. Changing them edits the
  platform installation, so it is the machine owner's decision.

## Safety

Every eval write targets the sandbox model. Never point the eval server, or
`D365FO_CUSTOM_PACKAGES_PATH`, at a real customisation model.

## History

The earlier loop (about 130 cases with golden XML, fixtures, a run corpus and a coverage
matrix) was replaced by this one. Source comments that cite `eval/corpus/runs/…` or
`eval/goldens/…` refer to files in git history: `git show 4209afff:<path>`.
