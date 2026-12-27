# Phase 09 — Wire it to the screen

**Goal:** the tracker's `activeWord` becomes the visible highlight — one
contiguous block, from the first word to wherever the reciter is, never a
scatter of marks.

## Concept: three homes for the tracker

In `useRecitation.ts`:

- `trackerRef = useRef(initialTrackerState())` — the machine. A ref, because
  it must persist across chunks *without* re-rendering the screen.
- `expectedRef = useRef(null)` — filled once by the Phase 2 `onReference`
  subscription.
- `activeWord, setActiveWord = useState(null)` — the one number the screen
  needs; only this re-renders.

On every `onTake`:

```
result = feedChunk(trackerRef.current, take.units, take.settledUnits, expectedRef.current)
trackerRef.current = result.state
setActiveWord(result.activeWord)
```

## Concept: five places where a take dies (all five must reset)

A take ends in more ways than one, and a stale tracker from the *previous*
take is the classic ghost-highlight bug. All three homes reset together in
each of these five places in `useRecitation.ts`:

1. `start` — before a new take begins
2. `playSample` — the sample clip is its own mini-take
3. inside `subscribe`'s `onTake` callback, when `take.isFinal` arrives
4. inside `subscribeTake` — the take completed and scoring begins
5. inside `subscribe`'s `onError` callback — the take died badly

Reset = `trackerRef.current = initialTrackerState()`,
`expectedRef.current = null`, `setActiveWord(null)`. Tick all five off in
the file with a comment; count them with your eyes when you review.

## Concept: the contiguous highlight

Two small edits, both one line:

- `RecitationScreen.tsx` currently derives `activeWordIndex` from
  `take.activeWordIndex` (the old count-based guess, clamped with
  `Math.min`). Replace it with the hook's `activeWord` directly; the tracker
  already guarantees it is a valid expected word index or null. The clamp and
  `take.activeWordIndex` go away — the native count-guess
  (`activeWordIndexFor` in Kotlin) becomes dead code; remove it.
- `AyahScriptPanel.tsx`: `const isActive = index === activeWordIndex` becomes
  `const isActive = activeWordIndex !== null && index <= activeWordIndex`.
  Every word up to and including the active one lights up: reading progress,
  not a cursor.

Also: only highlight while `status === 'listening'` — the post-take
`flaggedWords` underline takes over when the take ends, and the two must
never mix.

## Observe

Full clean run of 2:255. Watch the screen, not the log, for once. Then:

- **Repeat test:** repeat a recent word — watch the block shrink and regrow.
- **Skip test:** jump ten words ahead — watch the block hold, not follow.
- **Stop test:** press Stop, take a new take — no ghost highlight from the
  previous one.

## Checkpoint

- Why is the tracker in a ref and `activeWord` in state — what breaks if
  they swap homes?
- Which of the five resets did you forget first? (Everyone forgets one.
  Finding it *live* is the point of the stop test.)

## Checkpoint: run the gates

- `npx tsc --noEmit` — clean.
- `npx jest --watchAll=false` — everything passes, including
  `engineVectors.test.ts` untouched.
