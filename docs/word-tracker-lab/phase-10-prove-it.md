# Phase 10 — Prove it: your voice, replayed forever

**Goal:** freeze one real recitation into a fixture, then make every future
tracker change prove itself against it. This turns "it feels laggy" into a
red or green test.

## Concept: capture once, replay forever

Add a temporary log in `useRecitation` that dumps, at `isFinal`, the whole
heard unit stream and the expected words as JSON. Recite 2:255 at your normal
pace (or as much of it as you like), stop, copy the JSON from the console
into `__tests__/fixtures/my-2-255.json`:

```json
{
  "expected": [[2,31,24,34,27,33], [24,34], ...],
  "heard":   [2,31,24,34,27,33,24,34, ...]
}
```

Now the entire take is a pure-function input. No microphone, no flakiness,
no "try again and maybe it passes" — every run of the test replays your voice
identically. This is the single highest-leverage artefact of the whole lab.

## Build: the acceptance test

`__tests__/wordTracker.test.ts`, replaying the fixture through `feedChunk` in
small settled batches (e.g. 3 units per call), recording `activeWord` only
when it changes:

1. **Starts at 0** — first confirmed word is the first expected word.
2. **Strictly monotonic** — never steps back, never repeats, never jumps
   sideways. (Each new `activeWord` > the previous. This single assertion is
   what failed in the original lag and teleport bugs.)
3. **Reaches deep** — if you recited N words, the last `activeWord` is at
   least N minus a couple (some leading words can preview imperfectly; know
   your own capture).
4. **Bounded hesitation** — count the longest run of consecutive heard units
   with no `activeWord` change; assert it stays under ~8 (about one long
   word). The original bug held for 19+.

## Build: the scenario tests

Then the hand-authored cases — small expected arrays, letters as ids, each
encoding one behaviour you observed and fixed:

| Scenario | Must do |
|---|---|
| Clean recite A→F | 0,1,2,3,4,5 exactly |
| A B then D (skipped C), then C, D | hold at 1; then 2, 3 |
| A B C D E then repeat C, then D E F | revert to 2; climb to 5 |
| Two units dropped at a word start | hold ≤ 2 units, then catch up |
| Noise matching nothing | hold, never move |
| Unsettled tail ahead | preview only; state unchanged |
| Deliberate far skip mid-take | hold — never revert to the start |

Every one of these maps to a session you personally ran in Phases 3–8. If a
test exists that you never observed failing or succeeding live, delete it or
go observe it.

## The gates

- `npx tsc --noEmit`
- `npx jest --watchAll=false` — including `engineVectors.test.ts`, untouched
  and green (Hard rule 3 holds).

## Definition of done

- The highlight follows a clean recitation of 2:255 from word one to the
  last word you speak, with no visible multi-word lag.
- Repeats step back; far skips hold; no ghost highlights between takes.
- No red, no prompts, no live verdicts anywhere in the UI (Hard rule 1).
- Every tracker function is pure and covered by tests that replay real
  captures or hand-written scenarios you observed yourself.
- You can explain, without looking at the code, what every one of the three
  rules does and what measured fact each guard protects.

## Checkpoint (final)

Write the one-page summary in your own notebook: the three rules, the three
state fields, the one threshold — and the five measured facts that forced
each design choice. If you can teach it, you own it.
