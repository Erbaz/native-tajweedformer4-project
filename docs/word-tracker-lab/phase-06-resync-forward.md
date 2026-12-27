# Phase 06 — Resync forward (killing the lag)

**Goal:** recover from *any* forward desync — two dropped units, a burst of
substitutions, a skipped word — by realigning a window of recent speech
against the expected stream. This phase is the fix for the highlight lag.

## The key idea (read twice)

A single heard unit is weak evidence (Fact 5) — it cannot tell "the decoder
misheard" from "the reciter stopped following the ayah". But **three or more
consecutive heard units lining up with expected units ahead of the cursor**
can only mean one thing: the reciter *is* there, and the cursor is behind.

So on every mismatch we stop asking "does this one unit fit?" and ask
instead: **"does my recent window fit somewhere just ahead?"**

## Observe first

Replay your Phase 5 two-drop stall in the log. Look at the heard units that
kept failing, one by one, as the reciter continued speaking normally. On
paper, line them up under the expected units two positions ahead of the
cursor. Three or more match, don't they? That alignment is what we automate.

## Build: `jumpForward`

On a Rule-1 mismatch, in `feedChunk`:

```
longest window:  try len = 6, 5, 4, 3   (never shorter than 3)
window = the last `len` heard units, ending at the current unit

for each len (longest first):
    for each start position p from cursor to cursor + 12:
        score = matchScore(window, expectedFlat[p .. p+len))
        if score >= 0.7: remember the best
    if any position matched at this len: stop — the longest match wins

if a match was found:
    cursor = p + len
    activeWord = wordOf(cursor - 1)
else: fall through (Phase 7 / hold)
```

Two deliberate choices, both from measurement:

- **Minimum 3 units.** One or two units can coincide with anything; three in
  a row at ≥0.7 similarity cannot. A single noisy unit can never move the
  cursor.
- **The band is 12 units ahead — never the whole ayah.** Quranic phrases
  repeat (Fact 4): in 2:255 the units of word 4 nearly equal word 48's. An
  unbounded search will eventually find that twin and teleport the highlight
  200 units ahead. (This was measured, not theorized.) Decoder desyncs put
  the reciter 1–3 units past the cursor, and one deliberately skipped word
  fits inside 12 — so the band covers every *accident* while a deliberate
  far skip lands outside it and the highlight correctly **holds**.

Tie-breaks: longest window wins; on equal scores, the **nearest** position
wins (the smallest jump).

## Verify

1. Jest: expected word `[1,2,3,4,5,6]` followed by another word; feed the
   heard stream `[3,4,5,6]` (first two units dropped).
   - After `3`, then `4`: still holding (window shorter than 3).
   - After `5`: cursor jumps to sit inside word 0, `activeWord = 0`.
   - The next word is then matched normally.
2. Jest (the band): expected word 4 ≈ expected word 48 (copy real repeated
   units from your own Phase 2 log). Prove the tracker at word 4 does **not**
   jump to word 48.
3. Live: repeat the recitation that used to lag halfway through 2:255. Watch
   the log: brief holds of a few units at the worst words, then recovery.

## Checkpoint

- Why is the forward search band local, in one sentence?
- Why does a 3-unit window tolerate zero substitutions at 0.7 while a 6-unit
  window tolerates two? (Hint: Phase 4, second table.)
- What happens now when the reciter deliberately jumps ten words ahead — and
  why is *that* the correct behaviour for a position follower?
