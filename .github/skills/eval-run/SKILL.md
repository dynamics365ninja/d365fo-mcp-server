---
name: eval-run
description: Run eval tasks of this repository on the D365FO VM and report the results. Use only when asked to run the eval loop or eval tasks.
argument-hint: "[task ids, \"failed\", or blank for all]"
disable-model-invocation: true
---

Run a wave of the eval loop. Read `eval/README.md` — "Harnesses" and "Running a wave" —
and follow them. The text after the command selects the tasks.

Your `--harness` is `github-copilot`.

Start each task as a subagent with the `eval-copilot-implementer` agent, giving it the
task id and the sandbox model folder. This session is not limited to the sandbox server,
so it must not write to any D365FO model itself: for the preflight use only the
`d365fo-eval` tools. If you cannot start that agent, stop and ask the user to select it
and give it one task id.
