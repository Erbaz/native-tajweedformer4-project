# Phase 05 — Surviving one dropped unit

**Goal:** teach the exact walk to step over a *single* missing unit — without
opening the door to skipping whole words.

## Concept

The decoder often drops exactly one unit inside a word (Fact 3). When the
heard unit doesn't match `expected[cursor]`, check one thing before giving up:

```
if heard unit == expected[cursor + 1]
   and expected[cursor] and expected[cursor + 1] are in the SAME word:
       cursor = cursor + 2      # the decoder dropped one; step over it
```

**The same-word check is the whole point.** Without it, "drop a unit" could
skip the *last unit of a word*, and the cursor would enter a new word without
ever confirming the old one — the highlight would slide forward on pure
noise. With it, a drop can never cross a word boundary.

## Observe first

Take the Phase 3 stall log from Run B (or make a fresh one). Look at the first
heard unit that failed to match. Now look at `expected[cursor]` *and*
`expected[cursor + 1]`:

- Does the failed unit equal `expected[cursor + 1]`? If yes, this phase would
  have recovered it.
- Are there stalls where the failed unit matches `expected[cursor + 2]`?
  (Two dropped units — Phase 6's problem, not this one's. Note them down.)

On the 2:255 capture, the decoder dropped **two** units at the start of one
word, which is exactly why a one-drop rule alone still lags. You should
*observe your own* two-drop case here so Phase 6 has a face to attach to.

## Build

Extend Rule 1 in `feedChunk`:

```
u = allUnits[at]; c = state.cursor

if u == expectedFlat[c]:            advance by 1        # Phase 3
else if c+1 is valid
     and wordOf(c) == wordOf(c+1)   # same word only!
     and u == expectedFlat[c+1]:    advance by 2
else:                               (Phase 6 handles this)
```

Note the state doesn't grow. Still three fields.

## Verify

Extend your Jest harness:

1. Expected word `[10,20,30]`, heard `[10,30]` → walk completes, `activeWord`
   reaches that word.
2. Expected words `[10,20]` `[30,40]`, heard `[10,40]` → **must stall**, not
   skip to word 2. (Write this test — it's the same-word rule's bodyguard.)
3. Live: repeat Phase 3's Run B. Did the stall move later into the ayah, or
   disappear?

## Checkpoint

- Why must the drop never be allowed to cross a word boundary?
- Find (or construct) a case that *still* stalls after this phase. What kind
  of decoder error is it — substitute, one drop, or two drops?
