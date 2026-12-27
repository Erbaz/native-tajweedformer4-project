# Ayah Word Tracker — Lab Spec

Build a live word-by-word highlight for the ayah being recited, driven only by
what the decoder hears and what the model's reference expects. You build it
yourself, one phase at a time. Each phase: **observe first, then build, then
verify**. No phase is skipped; nothing is built on faith.

## What we are building

While the reciter speaks, the words of the expected ayah light up, one after
another, following where the reciter is. If the reciter repeats a recent word,
the highlight steps back to it. If they skip far ahead, the highlight waits.
Nothing is ever marked right or wrong while the take runs.

## Hard rules (never break these)

1. **Position-following only.** Never mark anything right or wrong during a
   take. No red, no prompts, no verdicts. The highlight is a position, not a
   judgement.
2. **Documented inputs only.** Read only `chunk.decoded.tokens`, `chunk.decoded.settled`
   and `model.reference.units(...)`. Never Arabic text comparison, never
   calibration thresholds, never another model.
3. **Scoring stays separate.** The post-take engine (`src/features/scoring/`)
   and `__tests__/engineVectors.test.ts` are never touched by this feature.

## Glossary

- **unit** — one integer id the decoder emits (a phonetic sound).
- **word bar** — unit id `1`, the separator the decoder *sometimes* puts
  between words.
- **token** — one decoded emission with timing and confidence. Its `id` is a unit.
- **settled** — how many leading tokens the decoder will no longer rewrite.
- **expected units** — the reference unit ids of the ayah, from
  `model.reference.units(surah, ayah)`, split into words at the word bar.
- **cursor** — how far into the expected units the tracker has consumed.
- **activeWord** — the expected word the cursor currently sits in.

## The 38-token vocabulary

`0` blank · `1` word bar · `2–29` consonants · `30` ikhfa' nasal ·
`31–33` short vowels · `34–36` long vowels · `37` rare foreign sound.
Heard units and expected units share this same vocabulary.

## Measured facts (from real device sessions — the labs re-derive them)

1. **Live CTC often emits zero word bars.** On 2:255, an entire 86-unit take
   contained none. So `decoded.words` collapses into one giant "word" and
   cannot be used for live boundaries.
2. **The settled prefix is safe; the tail is provisional.** Tokens after
   `settled` get rewritten as more audio arrives.
3. **The decoder drops units** — usually one, sometimes two, often at the
   start of a word. It also substitutes occasionally.
4. **Quranic phrases repeat.** In 2:255 the units of word 4 nearly equal the
   units of word 48. Any matcher that searches the *whole* ayah will confuse
   the two. Search locally, never globally.
5. **One heard unit is weak evidence.** Three or more aligned units are
   strong evidence. This single fact determines the whole design.

## The destination (plain words)

State is three numbers:

- `cursor` — next expected unit position to consume (0..expected length)
- `activeWord` — expected word index the cursor sits in (null before first match)
- `consumedUnits` — how many settled heard units we've processed

And three rules, run for each newly settled heard unit:

1. **Advance** — the unit matches the expected next unit (or the one after it,
   same word: a single drop). Move the cursor.
2. **Resync** — on a mismatch, align a *window* of the last 3–6 heard units
   against the expected stream: backward to a complete recent word (repeat =
   checkpoint revert) or forward a short distance (desync = catch up).
3. **Hold** — no evidence. Wait.

One threshold only: a window counts as matching at similarity ≥ **0.7**.
That's the entire maths of this feature, and Phase 4 teaches it by hand.

## Pipeline (where things live)

```
TajweedRecognitionModule.kt   emits per-chunk units (bars stripped) +
  └─ model.listen()           the expected words once per take
nativeRecognitionService.ts   forwards both to JS
useRecitation.ts              feeds the tracker, stores activeWord
wordTracker.ts (yours)        the pure state machine
AyahScriptPanel.tsx           highlights words 0..activeWord
```

The current `take.activeWordIndex` you'll see in `RecitationScreen.tsx` is a
naive *unit-count* guess (Kotlin `activeWordIndexFor`). The labs replace it.

## Phase index

| Phase | Question it answers | You will have built |
|---|---|---|
| [01](phase-01-observe-the-decoder.md) | What does the decoder actually emit? | A logging harness you trust |
| [02](phase-02-expected-words.md) | What does the ayah look like as units? | Expected words in JS |
| [03](phase-03-exact-walk.md) | How far does pure exact matching get? | The simplest tracker (and its stall) |
| [04](phase-04-similarity.md) | How do we score "close enough"? | `matchScore` (the only maths) |
| [05](phase-05-dropped-unit.md) | How do we survive one dropped unit? | Tolerant advance |
| [06](phase-06-resync-forward.md) | How do we recover from any desync? | Forward resync (kills the lag) |
| [07](phase-07-checkpoint-revert.md) | What if the reciter repeats a word? | Backward resync |
| [08](phase-08-unsettled-preview.md) | Can the highlight lead a little? | Preview without committing |
| [09](phase-09-wire-the-ui.md) | How does it reach the screen? | The full live highlight |
| [10](phase-10-prove-it.md) | Does it actually work on my voice? | A capture fixture + acceptance tests |

## Lab rules

- Observe before building. If a phase's experiment hasn't been run *by you*,
  don't write the function.
- Every function you write is pure: numbers in, numbers out, no React, no SDK.
  That makes it testable with plain Jest, off-device.
- Keep a notebook file. Each phase ends with a checkpoint question — answer it
  in writing before moving on.
- When in doubt, log. The truth is always in the raw chunk payloads.
