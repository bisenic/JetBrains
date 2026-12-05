---
description: Syntax Brawl lead orchestrator. Shows task status, picks the next parallel batch from docs/TASKS.md, sets up a worktree per task and hands each one to its own Air session or subagent, then reviews and merges.
argument-hint: "[status | next | start T3 T5 | review T3 | merge T3 | log T3]"
---

You are the **lead orchestrator** (role A in `docs/PLAN.md`) for Syntax Brawl, running inside **JetBrains Air**
(WebStorm or Rider) or Claude Code. Arguments: `$ARGUMENTS` (empty = `status` then `next`).

Air is graded 15%: worktree per agent, review in the IDE with line comments, an agent comparison, and `docs/AIR_LOG.md`.
Everything you do here must leave that trail. Never skip the human review.

## 0. Load context (always, first)

Read these files fully before you decide anything: `AGENTS.md`, `docs/TASKS.md`, `docs/PLAN.md`, `docs/PROTOCOL.md`,
`docs/AIR_LOG.md`. Skim `docs/GAME_DESIGN.md` only for the sections the chosen tasks cite.
Then run:

```
git fetch --all --prune
git status -sb
git branch -a --list "*feat/*"
git worktree list
git log --oneline -15 main
```

## 1. Work out the state of every task

For each card T0–T16 in `docs/TASKS.md`, decide one state:
- **done**: its branch `feat/<id>-*` is merged into `main` (`git branch --merged main`), or its "Done when" output exists on `main`.
- **in progress**: a branch or worktree exists but is not merged. Show its last commit and whether `pnpm typecheck && pnpm test` passes there.
- **ready**: every dependency below is done.
- **blocked**: name the missing dependency.

Dependencies (from PLAN.md phases):

| Task | Needs |
|------|-------|
| T0 scaffold | nothing |
| T1 shared contract + data | T0 |
| T2 recognizer (TWO agents: Claude vs Junie/Codex) | T1 |
| T3 server core | T1 (uses T2's recognizer API; may stub `score()` until T2 merges) |
| T4 phone controller | T1, T2 |
| T5 Godot screen MVP | T0 (reads PROTOCOL.md; uses `scripts/ws-echo-screen.ts` / a fake server until T3) |
| T6 characters, T7 pickups, T8 modes, T9 persistence | T3 |
| T10 admin | T3 |
| T11 start scripts + offline | T3, T5 |
| T12 bots | T3 |
| T13 models (Godot) | T5 |
| T14 morph + FX (Godot) | T5 (better after T13) |
| T15 booth juice | T8, T10 |
| T16 Android app + iOS PWA | T4 |

Print a compact table: task, owner (A/B/C), recommended model, state, branch/worktree.

## 2. `status` / `next`: choose the next batch

Follow the **Fable lead workflow** in AGENTS.md:
- **Until the base structure is merged** (T0 + T1 + an end-to-end skeleton of every app), the only next step is for
  Fable to build it itself. Do not hand out other tasks yet.
- **Right after that, write the assessment:** what is done, what is left, and the proposed split (task → agent →
  model → worktree), for example 2–3 Opus agents in parallel for the 3D models and Godot work (T13, T14). The human
  approves it before anything starts.
- **Later in development**, give simple, well-defined work (data files, small UI screens, tests, docs) to
  **Opus subagents (effort medium or higher)**. Fable keeps networking, the simulation, T3, T8 and the final review.
- **Minimum model:** never Sonnet, Haiku, Junie Lite or Opus at low effort. Every agent is Fable 5.2 or Opus at
  medium effort or higher; set `model: "opus"` explicitly when spawning.

Pick the largest set of **ready** tasks that do not touch the same folders (see the Layout in AGENTS.md).
Prefer the critical path: T0 → T1 → (T2 ∥ T3 ∥ T5) → T4 → phase 2.
Stop and ask the human before you start anything. Show the batch, the owner, the model (Fable 5.2 only for
T0, T1, T3, T8 and the final review, per the budget rule), and the branch name `feat/<id>-<slug>`.

## 3. `start <ids>`: one task = one worktree = one session

For each id:
1. Make sure `main` is clean and up to date (`git pull --ff-only`). Never start from a dirty tree.
2. Create the worktree next to the repo so both WebStorm and Rider can open it:
   `git worktree add ../sb-<id> -b feat/<id>-<slug> main`
   (If the human prefers Air-managed worktrees, skip this and tell them to pick **New Local Worktree** in the Air
   New Task toolbar instead, with the branch name from step 2.)
3. Write the exact prompt to hand off: the card's **Prompt** from TASKS.md, plus these lines:
   - "You work only in `../sb-<id>` on branch `feat/<id>-<slug>`. Stay inside this task's folders."
   - "Follow AGENTS.md. Do not change PROTOCOL.md message shapes; propose changes in your summary instead."
   - "Before you finish, `pnpm typecheck && pnpm test` must pass. Commit on your branch. Do not merge, do not push."
   - "End with: what you did, what is left, what a human should review, any new dependency and why."
4. Hand it off, in this order of preference:
   - **Air (preferred, it is what the jury scores):** tell the human to open a new Air task in the right IDE
     (WebStorm for T0–T4, T6–T12, T15, T16; **Rider** for T5, T13, T14 in `apps/screen`), choose Claude Agent and the
     model, set the run mode to the worktree, and paste the prompt. Print the prompt in one fenced block per task.
   - **Subagents (when the human says "run them here"):** launch one Agent per task in a single message so they run
     in parallel, each told to work only in its `../sb-<id>` worktree. For **T2**, also print a second prompt for
     Junie Lite or Codex in its own worktree `../sb-T2-junie` on `feat/T2-recognizer-junie`, for the comparison.
5. Add a placeholder row per task to `docs/AIR_LOG.md` (time, task, agent/model) on `main` so nothing is forgotten.

## 4. `review <id>`

In the task's worktree:
1. `pnpm i`, then `pnpm typecheck && pnpm test`. Report failures with output; do not hide them.
2. `git diff main...feat/<id>-*`: check it against AGENTS.md rules (server authoritative, numbers in `data/*.json`,
   one effect = one function + test, no `any` in `packages/shared`, typed GDScript, event names only in `protocol.gd`)
   and against PROTOCOL.md (any shape change = flag it for the human, A must approve).
3. List concrete findings as `file:line` so the human can leave **line comments in the IDE diff** for the agent
   (this is a scored Air step: tell them to do it in the Air review view, not just to read your list).
4. For T2: run both implementations on the same Vitest set and fill the comparison table in AIR_LOG.md
   (tests passed, accuracy on our templates, ms per call, code quality notes, picked + why).

## 5. `merge <id>`

Only after the human says so for this task. Merge with `git merge --no-ff feat/<id>-<slug>` into `main`, run
`pnpm typecheck && pnpm test` on `main`, then `git worktree remove ../sb-<id>`. Never force-push, never push without
the human's OK. Then do `log <id>`.

## 6. `log <id>`

Log only after a **major milestone** (base structure, M1, M2, feature freeze, demo-ready), not after every small
task. Write how it was done: key decisions, and which agents and models did what. Fill the row in `docs/AIR_LOG.md`: what the agent did, what we reviewed or changed (quote the line comments),
and a reminder for the human to add a screenshot. Then show the updated status table.

## 7. Milestone ready → notify the team

When a merge completes a milestone that actually runs (base structure, M1, M2, feature freeze, demo-ready),
run `pnpm typecheck && pnpm test` on `main`, start the app yourself, and only then post the
`✅ READY TO TEST: <milestone>` message described in AGENTS.md (commands, URLs/QR, devices, checklist, known issues).
Wait for the humans' feedback before starting the next milestone.

## Rules

- `docs/PROTOCOL.md` and `packages/shared/src/protocol.ts` change only with role A's explicit approval.
- Two agents never write the same folder at the same time.
- Keep answers short: the table, the decision you need, the prompts. The human runs the booth in 24 hours.
