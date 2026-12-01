---
description: Run eval tasks on the VM (all, or the ids given) and report. Full mode + sandbox model only.
argument-hint: [task ids, "failed", or blank for all]
allowed-tools: Agent, Bash, Read, Grep, Glob, mcp__d365fo-eval__get_workspace_info, mcp__d365fo-eval__build_d365fo_project
---

Run a wave of the eval loop. Read `eval/README.md` — "Harnesses" and "Running a wave" —
and follow them.

Tasks: **$ARGUMENTS**

Your `--harness` is `claude-code`. Run each task in the `eval-implementer` subagent, giving
it the task id and the sandbox model folder, and wait for it before starting the next.
