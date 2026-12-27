# Phase 08 — Letting the highlight lead a little (without lying)

**Goal:** use the provisional tail to *preview* the next word a fraction of a
second early — while never, ever letting it touch the real state.

## Concept

The decoder settles units with a delay: by the time you finish saying
"bisal-lāhi", the first units of "r-rahmāni" are already sitting in the chunk
as **provisional** tokens. The highlight visibly lags behind the voice, which
feels wrong to a reciter — even though the settled state is perfectly
correct.

The fix reads the provisional tail but treats it as a rumour, not a fact:

```
after consuming all settled units:

preview = the next few provisional units (up to 6)
if preview matches expectedFlat[cursor .. cursor+len) at >= 0.7:
    report activeWord = wordOf(cursor + len - 1)     # for the screen ONLY
else:
    report activeWord = state.activeWord

state itself is returned UNTOUCHED
```

The returned object carries two different things, and this is the one place
the distinction matters:

- `result.state` — the truth. Only settled units ever touch it.
- `result.activeWord` — what the screen shows this instant. May include the
  preview.

Because state was never touched, the preview needs no "undo": if the decoder
rewrites the provisional tail on the next chunk (Fact 2 — you watched it
happen in Phase 1), the next preview simply doesn't match, and the highlight
snaps back by itself. **There is no un-preview code.** That's the entire
trick.

## Observe first

With Phases 3–7 wired in the log, recite normally and watch two things:

1. The gap between `settledUnits` and `allUnits.length` grows while you speak
   — that's the provisional tail living its life.
2. Find a chunk where a provisional unit's `id` differs from what that same
   position shows two chunks later. That rewrite is what the preview must
   survive.

## Build

Add the preview block at the *end* of `feedChunk`, after the settled loop.
Six lines, no new state, no new constants beyond the window size you already
have. If you feel this needs a tolerance or a counter, re-read the concept —
it doesn't.

## Verify

Jest (pure, no phone needed — this is why the tracker stays pure):

1. State at word 0 done; feed `allUnits = [A, B, C]` with `settledUnits = 1`
   where B matches expected word 1 → returned `activeWord` = 1 (preview),
   but `result.state.activeWord` = 0 and `cursor` unchanged.
2. Feed the same state `allUnits = [A, X, C]` (decoder rewrote B to X) →
   no preview: `activeWord` = 0. State untouched throughout.
3. Live: the highlight should now visibly keep pace with your voice, and
   occasionally flutter one word forward-and-back at messy word endings.
   The flutter is the preview snapping back — that is correct, not a bug.

## Checkpoint

- Why is there no "undo preview" code anywhere? Explain the mechanism in one
  sentence.
- Which of the two returned values would the UI be wrong to trust for
  post-take purposes, and why?
