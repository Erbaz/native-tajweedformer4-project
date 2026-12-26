# TajweedFormer4 Test

A minimal React Native test harness for seeing how well TajweedFormer V4 hears a Quran recitation on a phone.

The screen shows:

1. **Ayah** — picker for the 10 sample ayahs, plus the selected reference.
2. **Raw transcription** — `chunk.decoded.text`, what the model heard so far (a space-separated phonetic token stream).
3. **Ayah text (expected)** — full-diacritic Uthmani Arabic of the selected ayah, loaded from `src/data/ayahs.json`, split into word chips. During a take, a multi-track highlighter (`src/features/recitation/wordTracker.ts`) aligns the settled decoded unit stream against `model.reference`'s expected unit ids: `saved` holds confirmed prior word sequences across skips, while `active` tracks follow live audio (continuing contiguously across minor CTC glitches, expiring unconfirmed false starts, and previewing the unsettled tail) — following position only, never marking right or wrong. After the take, words with validated flags are underlined.
4. **Phonetic breakdown** — collapsed by default; expands to `chunk.decoded.tokens` with timing and uncalibrated display confidence.
5. **Scoring report** — a non-blocking per-word table filled after the take by the documented calibrated engine (`src/features/scoring/`), showing validated checks only (`strict` preset). The engine drains in slices that yield to the event loop, so the UI stays usable while a long take is scored.

While a take runs, the app only shows what was heard. All judgements are computed after `session.finish()`, never from live chunks.

## Sample ayahs

`src/data/ayahs.json` holds 10 ayahs, fetched from AlQuran Cloud's `quran-uthmani` edition (Hafs Uthmani script with full tashkeel): `1:1`, `1:2`, `1:3`, `2:255` (Ayat al-Kursi, selected by default), `112:1`, `112:4`, `113:1`, `114:1`, `108:1`, `55:1`. Each record has `surah`, `ayah`, `surahName` and `text`. Swap the file or add records from any Quran text data source you trust; no Quran text is written into code.

## Does the SDK score an ayah?

No. TajweedFormer is an inference engine: `chunk.decoded` returns phonetic units (`decoded.text`, `tokens`, `words`, `frames`, `settled`, `isFinal`) and the raw network heads; `TajweedToken.confidence` is explicitly *"not calibrated"*. `model.reference` gives expected unit ids, and `model.calibration` ships thresholds as read-only data that the SDK never applies. `session.reportRecited` reports the recited range to analytics; it does not score.

The app's own judgement is implemented in `src/features/scoring/` following the documented feedback engine (`ref/engine.md`): whole-take heads (`session.finish()`), `model.calibration` thresholds (never hardcoded), and `model.reference.units()`/`words()` (expected units, word boundaries, shadda, madd and qalqalah flags). It is proven by `__tests__/engineVectors.test.ts` against Quran Lab's published v4.0 engine vectors (all 29 cases with heads pass within tolerance). Diffing decoded tokens against the ayah, or treating `confidence` as a score, produces bad feedback and is not used. Detailed maths: `docs/SCORING_PLAN.md`.

## Audio is the SDK's job

We do not capture audio, manage sample buffers, resample, or write our own VAD. The TajweedFormer SDK owns that path:

- `model.listen()` requests `RECORD_AUDIO` itself and captures at the device's own rate; no sample rate appears in app code.
- `TajweedSessionOptions(endOnSilenceMs = null)` leaves the take running through pauses: only pressing **Stop** calls `session.finish()`, and the last chunk then carries `decoded.isFinal`.
- **Stop is a ladder, never a trap.** Pressing Stop asks `session.finish()`; if that does not return within 5 s (a stalled take), the session is cancelled as a safety ejection and the app says so — an ejected take has no scoring report. The collector coroutine is never cancelled on the normal path, so a stopped take still emits `TajweedTake` and gets its report.
- If the app ever owns its audio, the documented alternative is `model.session()` with `session.push(samples)`.
- `model.sampleClips` with `model.listen(clip)` plays a built-in clip through the same path, so inference can be checked without a microphone.

Inference runs on the device, offline after the first model download. Nothing is sent to a server of ours.

## Setup

The SDK is installed and wired (`ai.quranlab:tajweedformer:4.1.2`, Android minSdk 26). One thing is still needed to run recognition: **an app key** for `com.example.tajweedtest` (or your final `applicationId`).

1. Get a setup token and app key from [sdk.quranlab.ai](https://sdk.quranlab.ai). Use the Home page's **Copy prompt** with the `quranlab-sdk` skill (`.opencode/skills/quranlab-sdk/SKILL.md`) to register the app and its key properly, including signing certificate digests and the app declaration.
2. Put the key in `android/local.properties` (git-ignored):
   ```properties
   QURANLAB_KEY=qlk_v1_...
   ```
   Gradle reads it into `BuildConfig.QURANLAB_KEY`; it is never hardcoded in source.
3. Rebuild and run: `npm run android`. On first launch `client.prefetch()` downloads the verified model (55.5 MB); after that inference works offline.

The SDK asks each learner whether to share recordings with Quran Lab; the choice is theirs and the app has no switch for it. The SDK also sends anonymous daily usage counts (never audio, text, or names).

`com.example.tajweedtest` is a placeholder `applicationId`. A key is bound to the first app identifier that launches with it, so change `namespace` and `applicationId` in `android/app/build.gradle` before registering a real key.

## Structure

```
App.tsx                                      thin entry; providers + screen
android/app/src/main/java/com/com.example.tajweedtest/
  TajweedRecognitionModule.kt                RN bridge over TajweedClient/model/listen/chunks
  TajweedRecognitionPackage.kt               registers the native module
src/
  components/                                generic UI: ScreenShell, Section, ActionButton
  theme/                                     colors and spacing
  data/
    ayahs.json                               10 sample ayahs { surah, ayah, surahName, text }
    ayahRepository.ts                        list and lookup by surah/ayah
    targetAyah.ts                            default surah/ayah numbers (2:255)
  services/recognition/
    types.ts                                 boundary between UI and the SDK
    nativeRecognitionService.ts              JS side of the native module + event subscription
  features/scoring/
    ctc.ts                                   CTC forward log-likelihood + Viterbi spans
    engine.ts                                documented calibrated engine (steps 1–14)
    scoreFromTake.ts                         decodes native take payload into a word report
    types.ts                                 engine and report contracts
  features/recitation/
    types.ts                                 view-model types
    ayahWords.ts                             Uthmani word splitter (drops pause marks)
    mapDecodedToView.ts                      pure mapper from documented `chunk.decoded` fields
    useRecitation.ts                         state, actions, asynchronous scoring
    RecitationScreen.tsx                     composes the panels and controls
    AyahPanel.tsx                            shows the selected reference
    AyahSelector.tsx                         picker for the sample ayahs
    TranscriptionPanel.tsx                   shows raw phonetic transcription
    wordMatch.ts                             unit-id similarity heuristic
    wordTracker.ts                           multi-track live word position tracker
    AyahScriptPanel.tsx                      word chips in full-diacritic Arabic + multi-track live highlight
    PhoneticBreakdownPanel.tsx               collapsed expandable decoded tokens
    ScoringReport.tsx                        non-blocking per-word calibrated report
    RecitationControls.tsx                   Recite / Stop / Play sample
```

Ayah text is never written from memory: `src/data/ayahs.json` is data fetched from AlQuran Cloud. At the end of each take the native module calls `session.reportRecited` with the selected surah and ayah numbers.

## Commands

```sh
npm install
npm start
npm run android        # Android emulator or connected device
npm test               # Jest
npm run lint           # ESLint
```

Android builds require JDK 17+ and an Android SDK with `ANDROID_HOME` set. On Windows, an x86-64 emulator or a physical device needs a development key.

## Licence and limits

TajweedFormer V4 runs only through the Quran Lab SDK under NPL-1.3: no extracting, decrypting, converting, or re-hosting model files, no paywall on model-powered features, and nothing presented as a religious ruling.
