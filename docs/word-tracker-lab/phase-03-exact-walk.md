# Phase 03 — The exact-match walk (and its honest failure)

**Goal:** build the simplest possible tracker, watch it work, then watch it
stall — *on purpose*. The stall you feel in this phase is the entire problem
the rest of the lab solves.

## Concept

One number: the **cursor** — how many expected units we've consumed.
For each newly *settled* heard unit:

```
if heard unit == expected[cursor]:
    cursor = cursor + 1
    activeWord = the word the cursor now sits in
else:
    nothing (wait)
```

That's it. No tolerance, no recovery, no maths. If the decoder mishears or
drops even one unit, the walk stalls forever — you will see exactly that.

Three state fields, and this is the final shape (they never grow):

- `cursor` — next expected position to match (0..expected.length)
- `activeWord` — word index of `cursor - 1` (null before the first match)
- `consumedUnits` — how many settled heard units we've already processed

`consumedUnits` exists because chunks are cumulative: each chunk repeats all
past units, and we must only process each settled unit **once**, in the range
`consumedUnits .. settledUnits - 1`.

## Build

Create `src/features/recitation/wordTracker.ts`. Write two pure functions:

```
initialTrackerState()  ->  { cursor: 0, activeWord: null, consumedUnits: 0 }

feedChunk(state, allUnits, settledUnits, expected)
  settled = min(settledUnits, allUnits.length)
  for at in state.consumedUnits .. settled-1:        # each settled unit once
      u = allUnits[at]
      if u == expectedFlat[state.cursor]:
          state.cursor = state.cursor + 1
          state.activeWord = wordOf(state.cursor - 1)
  state.consumedUnits = settled
  return { state, activeWord: state.activeWord }
```

`expectedFlat` is all expected words' units joined in order; `wordOf(i)` maps a
flat position to its word index (precompute both once per take — a flat array
plus a parallel "which word" array — and cache them).

Rules of the file: pure, no React imports, no SDK imports. Numbers in,
numbers out.

## Wire it (temporarily)

In `useRecitation.ts`: keep the tracker in a `useRef`, the expected words in a
`useRef` (Phase 2). On every `onTake`, call `feedChunk` and log the returned
`activeWord`. No UI yet — the console is your screen for this phase.

## Lab: two runs, two feelings

**Run A — clean.** Recite 112:1 slowly and clearly. Watch `activeWord` climb:
0, 1, 2, 3. Say out loud what the highlight *would* be doing.

**Run B — the stall.** Recite again, but mispronounce **one** word — anything.
Or just let the decoder mishear on its own (it will, sooner or later).

Watch the log: `activeWord` freezes at some word and never moves again, no
matter how correctly you continue. Say out loud **why**: the next heard unit
no longer equals `expected[cursor]`, and the walk has exactly one move.

## Verify with a test (off-device)

The tracker is pure — you can test it without a phone. In a Jest test, feed a
made-up expected array and a matching heard stream; assert `activeWord`
climbs. Then feed one wrong unit and assert the stall. This is your first
acceptance test, and the pattern for every later phase.

## Checkpoint

- In your own words: why does one decoder error freeze the exact walk?
- Why must only *settled* units mutate the state? (What would go wrong if a
  provisional unit advanced the cursor and the decoder then rewrote it?)
- Which single decoder behaviour (Fact 3) does the walk not survive?
