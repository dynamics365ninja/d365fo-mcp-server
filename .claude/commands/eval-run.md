---
description: Run eval tasks on the VM (all, or the ids given) and report. Full mode + sandbox model only.
argument-hint: [task ids, "failed", or blank for all]
allowed-tools: Agent, Bash, Read, Grep, Glob, mcp__d365fo-eval__get_workspace_info, mcp__d365fo-eval__build_d365fo_project
---

Run a wave of the eval loop. Protocol: `eval/README.md`.

Tasks: **$ARGUMENTS** — blank means every id from `npm run eval -- list`; `failed` means
the tasks whose latest run in `npm run eval -- report` did not pass.

1. **Preflight once.** The server points at the sandbox model of
   `config/d365fo-mcp-eval.json`; `npm run eval -- clean <modelDir>` is clean; a full
   build of the empty model succeeds. If any of these fails, stop and report it.
2. **One task at a time** (they share the sandbox): launch the `eval-implementer`
   subagent with the task id and the model folder, and wait for its result.
3. **Stop the wave** when a task reports an environment failure or leaves the sandbox
   dirty.
4. Finish with `npm run eval -- report` and relay it: passed, failed with class and
   hypothesis, incomplete with the missing evidence, and the total time.
