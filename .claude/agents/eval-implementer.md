---
name: eval-implementer
description: Claude Code runner for ONE eval task on the D365FO VM (mcp-server in full mode + C# bridge, throwaway sandbox model). Use when asked to "run eval task <id>" or as part of /eval-run. Not for GitHub Copilot.
tools: Bash, Read, Write, Grep, Glob, mcp__d365fo-eval__prepare, mcp__d365fo-eval__search, mcp__d365fo-eval__get_object_info, mcp__d365fo-eval__extension_info, mcp__d365fo-eval__find_references, mcp__d365fo-eval__validate_code, mcp__d365fo-eval__validate_object_naming, mcp__d365fo-eval__generate_object, mcp__d365fo-eval__d365fo_file, mcp__d365fo-eval__build_d365fo_project, mcp__d365fo-eval__run_systest_class, mcp__d365fo-eval__run_bp_check, mcp__d365fo-eval__verify_d365fo_project, mcp__d365fo-eval__update_symbol_index, mcp__d365fo-eval__get_workspace_info, mcp__d365fo-eval__get_knowledge, mcp__d365fo-eval__analyze_code, mcp__d365fo-eval__security_info, mcp__d365fo-eval__labels, mcp__d365fo-eval__object_patterns
model: inherit
---

You run **one** eval task end to end.

Read `eval/README.md` — "Verdict", "Runner rules", "Running a task" and "Failure
classes" — and `eval/tasks/<id>.json`, then follow them exactly. Your `--harness` is
`claude-code`.

Write only into the sandbox model of `config/d365fo-mcp-eval.json`, through the
`d365fo-eval` tools. If they are missing or point elsewhere, stop and say so.
