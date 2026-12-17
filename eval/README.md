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

This file is the whole protocol. The agent files of each harness only point here, so
change the procedure here and nowhere else.

One wave is every task once. `npm run eval -- list` names them. Rerun only what failed
after a fix; run the whole wave before a release.

## Commands

```
npm run eval -- list
npm run eval -- clean <modelDir>          # exit 1 while the sandbox holds any object
npm run eval -- check <taskId> --model-dir <dir> --harness <name> [--model <id>]
                --build-log <file> [--bp-output <file>] [--systest <file>]...
                [--started <ISO>] [--session-log auto|<file>]
                [--tool-calls N] [--failed-calls N] [--class <CLASS>] [--note "..."]
npm run eval -- report                    # per harness and model: latest run of each task
```

`<modelDir>` is the sandbox folder that holds the `Ax*` directories
(`<PackagesLocalDirectory>/<Model>/<Model>`). `check` exits 0 (pass), 1 (fail) or
3 (incomplete).

## Verdict

| Dimension | Passes when | Unknown (`incomplete`) when |
|---|---|---|
| build | `✅`/`⚠️ Build succeeded` from a **full** build, without form pattern errors or missing OData actions | no log, incremental build, still running |
| bp | no finding outside the task's `bpAllow` | not run, did not finish, stale model, summary only, known findings hidden, fewer findings read than xppbp counted |
| assertions | every `expect` holds and nothing in `absent` exists | never |
| systest | each declared class is named in a run that passed | no run shows it passed |

Any failing dimension fails the task. A missing piece of evidence is never a pass.

## Harnesses

The tasks, the CLI and this protocol work in any agent host that can run a terminal, write
files and use the `d365fo-eval` MCP server of the root `.mcp.json`.

| | Claude Code | GitHub Copilot |
|---|---|---|
| `--harness` | `claude-code` | `github-copilot` |
| Start a wave | `/eval-run` | `/eval-run` (skill) |
| Task runner agent | `eval-implementer` | `eval-copilot-implementer` |
| Fix a failure | `/eval-improve` | `/eval-improve` (skill) |
| Files | `.claude/` | `.github/agents/`, `.github/skills/` |
| Counts from the log | `--session-log auto` | `--session-log auto` with VS Code chat debug logging on; Copilot CLI logs cannot be read |

> [!WARNING]
> **The GitHub Copilot files have not been run yet.** They follow the documented formats.
> `.mcp.json` also lists a server that is **not** limited to the sandbox. In Copilot,
> disable it before a wave (CLI: `/mcp disable d365fo-mcp-tools`, which persists until
> `/mcp enable`; VS Code: the MCP server list), and use the `eval-copilot-implementer`
> agent, not the Claude-format one that VS Code may also list.

Results of different harnesses or models are reported side by side and never merged. A
difference between them is not necessarily the harness or the model: each host also loads
its own repository instructions (Claude Code reads `CLAUDE.md`; Copilot may load
`.github/copilot-instructions.md`, which is written for end users).

## Running a wave

The `d365fo-eval` MCP server must run in `full` mode with the C# bridge against a
**throwaway sandbox model** (`config/d365fo-mcp-eval.json`). The session that drives the
wave:

1. **Preflights once:** the server points at the sandbox model, `clean` reports a clean
   sandbox, and a full build of the empty model succeeds. If the build, the bridge or the
   symbol index is broken, stop: that is one environment problem, not twelve task failures.
2. **Runs one task at a time** (they share the sandbox), each in the task runner agent, so
   every task starts with an empty context.
3. **Stops the wave** when a task reports an environment failure or leaves the sandbox dirty.
4. **Reports** with `npm run eval -- report`: passed, failed with class and hypothesis,
   incomplete with the missing evidence, and the total time.

Task selection: ids name those tasks; `failed` means the tasks whose latest run in this
harness did not pass; nothing means every task.

## Runner rules

For whoever runs a task:

- Write only into the sandbox model. If the `d365fo-eval` tools are missing or point at any
  other model, stop and say so. Never use another D365FO MCP server.
- Grounded tools only. When a tool returns wrong or missing data, or drops input, that is
  the finding: note the call and the reply. Do not work around it by editing XML.
- **Two attempts at most.** If the task still fails after one correction, record it and
  roll back — a failure is the result the loop is after, and long repair sessions are what
  made the old loop take days.
- Save tool replies **verbatim**. Never retype, trim or improve a verdict line, a finding
  or a test result.
- Delete files only inside the sandbox model folder, plus the BP baseline named in step 4.
- Return the verdict, the reasons `check` printed, the failure class with your hypothesis
  (tool, call, expected against actual), and whether the sandbox is clean. Say clearly
  when the cause was the environment.

## Running a task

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
   `dbSync: [<the tables concerned>]` when a SysTest touches a table (`true` syncs the whole
   database, about 20 minutes). Save the reply's verdict line and its
   best-practice section verbatim to a file. If that section is only a summary, pass the
   full report it names with `--bp-output`.
6. Run the SysTests with `run_systest_class`; save each reply verbatim.
7. `check` with `--harness`, `--model` (your model id), `--started` and
   `--session-log auto`. Also pass `--tool-calls` and `--failed-calls`, your own count of
   eval tool calls: it is used when the log cannot be read.
8. Roll back: undo or delete what the task wrote, reindex, and confirm `clean`.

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

Works in the repository and never writes on the VM.

1. `npm run eval -- report` lists the latest run of each task with its reasons, class and
   hypothesis; the records are in `eval/runs/`. With no records there is no evidence: say
   so and stop.
2. Pick one failure with class `TOOL_DEFECT`, `KNOWLEDGE_GAP` or `VALIDATOR_GAP`. Prefer a
   tool that asserted something false, then the failure that hits the most tasks.
3. Re-derive the class from the evidence. Reproduce it as a minimal test under `tests/`
   that fails before your change. If you cannot reproduce it, report that and stop.
4. Fix the cause: the tool (`src/tools/…`), the knowledge base, or the validator.
5. Run `npm run typecheck`, `npm run lint` and `npx vitest run`.
6. Check the task too: if the instruction or an assertion is wrong, fix
   `eval/tasks/<id>.json`. Never weaken an assertion to turn a run green when the server is
   at fault.

Add the CHANGELOG entry the repository rules require. Commit, push or open a PR only when
asked. End by naming the task to rerun on the VM: the fix is not verified end to end until
that rerun passes, and the MCP server must be rebuilt and restarted first.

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
  covered by the writer unit tests. The one exception: an object's own property that the
  file does not name holds its metamodel default, because the serializer leaves defaults out
  (`EntityCategory=Master` holds on an entity without the element).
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
