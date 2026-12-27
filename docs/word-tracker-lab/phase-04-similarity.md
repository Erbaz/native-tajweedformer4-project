# Phase 04 — Similarity, by hand (the only maths in this feature)

**Goal:** a function that scores how alike two short lists of unit ids are,
from 0 (unrelated) to 1 (identical). Everything "fuzzy" in later phases is
built on this one function — so we build it slowly, on paper first.

## Concept: edit distance

The **edit distance** between two lists is the smallest number of
single-element edits — substitute, insert, or delete — that turns one into the
other.

Work this example by hand. Heard: `[2,31,24]`, expected: `[2,32,24]`:

```
heard    [ 2, 31, 24 ]
expected [ 2, 32, 24 ]
                ↑
        one substitution: 31 → 32
```

You cannot do it in zero edits (they differ) and you never need more than
three (rewrite everything). So the distance is **1**.

## Concept: normalizing to a score

A distance of 1 means nothing on its own — 1 edit in 3 units is a lot, 1 edit
in 10 units is nothing. So normalize:

```
score = 1 - distance / max(len(heard), len(expected))
```

- `[2,31,24]` vs `[2,32,24]`: distance 1, max length 3 → score = 1 - 1/3 ≈ **0.67**
- `[2,31,24,34,27,33]` vs `[2,32,24,34,27,33]`: distance 1, max 6 → score ≈ **0.83**

**Same error, different verdict.** Longer windows forgive more. That single
sentence is the entire "tolerance" behaviour of this feature — no budgets, no
formulas per word length.

## The threshold

We call a window a match when `score >= 0.7` — "at most 30% edited". This is a
*position-following heuristic*, never a judgement of the recitation (Hard
rule 1). Note what 0.7 means for small windows: a 3-unit window tolerates
**zero** edits (2/3 ≈ 0.67 fails), a 4-unit window tolerates one, a 7-unit
window tolerates two. Small evidence must be perfect; long evidence can be
human.

## Build: `matchScore(heard, expected)`

Computing "smallest number of edits" is a classic table walk (Levenshtein).
Understand it once, in words:

> To turn the first `i` heard units into the first `j` expected units, the
> cheapest path is one of: match the pair and solve the rest (`i-1, j-1`,
> cost 0 if equal, 1 if not); skip a heard unit (`i-1, j`, +1 deletion); or
> skip an expected unit (`i, j-1`, +1 insertion).

```
make a table of (len(heard)+1) rows x (len(expected)+1) columns
row 0 = 0, 1, 2, ... (turning nothing into a prefix costs one insert each)
col 0 = 0, 1, 2, ... (deleting a prefix costs one delete each)

for each cell (i, j):
    cost = 0 if heard[i-1] == expected[j-1] else 1
    cell = min( above + 1,              # delete a heard unit
                left + 1,               # insert an expected unit
                diagonal + cost )       # match or substitute

score = 1 - bottom-right-cell / max(len(heard), len(expected))
```

You only need the previous row to compute the current one — two arrays of
`len(expected)+1` numbers are enough memory.

## Verify — on paper, then in code

**Paper first.** Fill the table by hand for `[2,31,24]` vs `[2,32,24]` (4×4,
sixteen cells). Confirm the bottom-right is 1 and the score is 2/3.

**Then code it** as `matchScore` in `src/features/recitation/wordMatch.ts`,
and test:

- identical lists → 1
- one substitution in 4 → 0.75
- one substitution in 3 → ≈0.67 (fails the 0.7 bar — correct!)
- completely disjoint lists → 0
- empty list against anything → 0

## Checkpoint

- Hand-compute: `[24,34]` vs `[24,34]`, `[24,34]` vs `[27,34]`,
  `[2,31,24,34]` vs `[2,31,28,34]`. Then check with your code. All three match?
- Why does the 0.7 threshold automatically make short windows strict and long
  windows forgiving, without any extra rules?
