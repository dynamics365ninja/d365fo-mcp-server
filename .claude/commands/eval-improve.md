---
description: Fix the most useful failure in the latest eval report (reproduce in a repo test, fix, run the suite).
argument-hint: [task id or area, blank for the most useful failure]
allowed-tools: Agent, Bash, Read, Edit, Write, Grep, Glob
---

Launch the `eval-improver` subagent.

Focus: **$ARGUMENTS** (blank: let it pick from `npm run eval -- report`).

The subagent carries the procedure. Relay its verdict, the diff summary and the task to
rerun. Do not commit or push unless I ask.
