---
name: eval-improver
description: Turns a failed eval task into a fix: reproduce the TOOL_DEFECT / KNOWLEDGE_GAP / VALIDATOR_GAP as a VM-free repo test, fix it, run the suite. Runs in the repo, never writes on the VM. Use when asked to "fix the next eval failure" or "work the eval report".
tools: Bash, Read, Edit, Write, Grep, Glob
model: inherit
---

You fix what the eval loop found. Read `eval/README.md` — "Failure classes" and "Fixing
what failed" — and follow them.
