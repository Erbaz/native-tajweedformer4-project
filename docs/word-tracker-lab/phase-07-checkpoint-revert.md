# Phase 07 — Repeats: the checkpoint revert

**Goal:** when the reciter repeats a recent word — the natural human habit of
restarting from a comfortable point — the highlight steps *back* to it. And
only to it: never to the beginning of the ayah, never sideways.

## Concept

On a mismatch, before falling through to hold, ask one more question with the
same window machinery from Phase 6, pointed backward:

```
does the recent window cover a COMPLETE expected word
whose start is at most 3 words behind activeWord
and whose end lands strictly behind the cursor?
→ then the reciter repeated that word: move the cursor back to its end
```

Three guards, each earned by a real failure:

1. **Complete word only.** A fragment of an earlier word can coincide with
   anything — noise, similar syllables. A repeat *means* something only when
   the whole word is there. (This is also why the window runs longest-first,
   as in Phase 6.)
2. **At most 3 words back.** "Repeat" means *recent*. Without the cap, a
   wrong word that happens to sound like ayah word 0 yanks the highlight to
   the beginning — the exact false-restart bug observed on device.
3. **Strictly backward.** A match landing at or ahead of the cursor isn't a
   repeat; forward is Phase 6's business. The two rules must never overlap.

Order in `feedChunk` on a mismatch: try revert first, then `jumpForward`,
then hold. (A full repeated word behind you is stronger evidence than a
partial match ahead.)

## Observe first

Recite a few words, then deliberately repeat one of the last three words and
continue from there. In the Phase 1 log, line up the repeated heard units
under the expected word they belong to — count how many match. Then do the
same for a word from the *beginning* of the ayah and note that it, too, can
look like a match. That second observation is Guard 2's whole reason to exist.

## Build: `revertToCheckpoint`

```
maxLen = min(6, units heard so far)
for word w from activeWord down to max(0, activeWord - 3):
    p = flat position where word w starts
    wordLen = length of word w
    if wordLen > maxLen: skip            # window can't cover this word
    for len = maxLen down to wordLen:    # must cover the whole word
        end = p + len
        if end >= cursor: skip           # strictly backward only
        if matchScore(last len heard, expectedFlat[p..end)) >= 0.7:
            remember best (highest score; on ties the *nearest* word)
if found: cursor = end, activeWord = w
```

Note what reverts do **not** add to the state: still three fields. The word
`wordMistakes` does not appear anywhere — there is no budget to spend.

## Verify

Jest, with one-unit-per-word expecteds (letters as ids: A B C D E F):

1. Hear A B C D E, then C again → `activeWord` back to C's index; continue
   D E F → climbs to F. (Checkpoint revert + clean re-advance.)
2. Hear A B C D E, then a stray unit that matches *nothing* → hold, no
   revert. (Noise can't move you.)
3. Far-skip guard: expected words 0..15 confirmed, then hear a word that
   sounds like word 0 → **hold at 15**, no teleport to 0.
4. Live: repeat the observe experiment; watch `activeWord` step back and
   re-climb in the log.

## Checkpoint

- Each of the three guards was motivated by a specific observed failure —
  name all three in your own words.
- Why is revert tried *before* forward jump, and what would go wrong if the
  order were swapped on a repeated word?
