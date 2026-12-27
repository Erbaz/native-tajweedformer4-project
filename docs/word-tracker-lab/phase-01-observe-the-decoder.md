# Phase 01 — Watch the decoder work

**Goal:** see exactly what `chunk.decoded` contains, with your own eyes, before
writing a single line of tracking logic.

**Time:** one short recitation session + 30 minutes of reading logs.

## Setup

Open `src/services/recognition/nativeRecognitionService.ts`. Find the
`TajweedChunk` listener (inside `subscribe`). Add one line at the top of the
callback, before `onTake(...)` is called:

```ts
console.log('[chunk]', JSON.stringify(payload));
```

Run the app (`npm run android`), select a **short** ayah — 112:1
(_qul huwa llāhu aḥad_) — press Recite, recite it, press Stop.

## What to read in the log

Each chunk prints one JSON object. Read them **in order** and answer:

1. **Tokens.** Each chunk carries `tokens`: a list of `{id, name, firstMs,
lastMs, confidence}`. The list grows chunk by chunk — it is _cumulative_,
   the whole take so far, not just the new sound.
2. **Ids.** Collect the distinct `id` values you see. Compare with the
   vocabulary in the SPEC. Do you see `0` (blank)? `1` (word bar)?
3. **Word bars — count them.** 112:1 has 4 words, so a perfect decoder would
   emit 3 word bars between them. **How many do you actually see?**
   (Measured on device: usually **zero**. This is Fact 1 — the reason this
   whole lab exists: live decoding does not give you word boundaries.)
4. **`settled`.** Each chunk also carries `settled`: an integer. Watch it grow
   as you speak. Is it ever equal to `tokens.length`, or always behind?
   The gap is the _provisional tail_ — tokens the decoder may still rewrite
   (Fact 2). Watch the **last few tokens' `id`s change between chunks**; try
   speaking slowly and trailing off at the end of a word.
5. **`isFinal`.** Which chunk has `isFinal: true`? What happens to `settled`
   at that point?

## Second run: the same, on a long ayah

Repeat with 2:255 (or its first few lines). Confirm the same facts hold at
scale: still no word bars, `settled` still trails, one long unit stream.

## What you should have written in your notebook

- A trace of ~5 consecutive chunks from your run (paste them in).
- Your word-bar count for 112:1.
- One sentence: _"Because the decoder emits *** live, word boundaries must
  come from *** instead."_

## Cleanup

Leave the `console.log` in for now — the next phases keep using it.

## Checkpoint (do not proceed until you can answer)

- Why can't we use `decoded.words` (or any token-count heuristic) for live
  word boundaries?
- What is the difference between the settled prefix and the provisional tail,
  and which one is it safe to make decisions on?

## My Answers

1. We can't use decoded.words because there is nothing that suggests where a word starts or ends. But we can use it if we can extract words by reference no?
2. No idea
