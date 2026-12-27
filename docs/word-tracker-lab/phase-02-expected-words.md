# Phase 02 — The expected side of the world

**Goal:** get the ayah's expected unit arrays into JS, once per take, and hold
them where the tracker will need them.

The tracker compares *heard* units against *expected* units. Phase 1 gave you
the heard side. This phase builds the expected side.

## Concept

`model.reference.units(surah, ayah)` returns the ayah as a flat array of unit
ids, with word bars (`1`) between words:

```
[2,31,24,34,27,33, 1, 24,34, 1, ...]
 └─ word 0 units ─┘bar  └word 1┘bar
```

**Expected word = the units between two word bars.** (Note: expected units
*do* contain bars; heard units *don't* emit them reliably — that asymmetry is
fine. We only split on the expected side.)

## Observe (in Kotlin)

Open `android/.../TajweedRecognitionModule.kt`. Master already has
`prepareReference(...)` which calls `reference.units(surah, ayah)`. Add a log
inside it:

```kotlin
Log.i(TAG, "expected units: ${units?.toList()}")
```

Run the app, select 112:1, press Recite. Read logcat (`adb logcat -s QuranLab`).

- How many ids? How many are `1`?
- Cross-check: 112:1 has 4 words. If you split the array at the `1`s, do you
  get 4 groups?

## Build (two small pieces)

**1. Kotlin — emit the expected words once per take.**
In `startListening`, after `prepareReference`, split `units` at the word bar
and emit a new event, e.g. `TajweedReference`:

```
words = split units at id == wordBar, dropping empty groups
emit("TajweedReference", { words: [{ index, units: [...] }, ...] })
```

Also, per chunk in `emitChunk`, add two fields to the existing payload:
- `units`: the chunk's tokens' ids **with the bars stripped out**, in order
- `settledUnits`: how many of the **settled** tokens are non-bar
  (count non-bar ids among the first `settled` tokens)

Why strip bars from heard units? Because they arrive unreliably (Phase 1);
stripping makes heard and expected comparable — both are pure sound streams.

**2. JS — receive them.**
In `nativeRecognitionService.ts`, add an `onReference` callback to `subscribe`
(there is currently `onTake` and `onError`; add a third listener for
`TajweedReference`). Keep it dumb: just pass the words array through.

## Verify

- In `useRecitation.ts`, store the received words in a `useRef` and log them.
- Select different ayahs; confirm the word count in the log matches the word
  count you see in the ayah text panel for each.

## Checkpoint

- On the expected side, where exactly does word 3 end? (Point at the array.)
- Why do we strip bars from heard units but *split on* bars for expected units?
- Why `useRef` and not `useState` for the expected words? (Hint: does the
  screen need to re-render when they arrive?)
