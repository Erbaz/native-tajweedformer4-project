# Scoring plan (calibrated word-by-word feedback)

This is the plan for adding judgement of a recitation to the app. All names and numbers here come from TajweedFormer SDK 4.1.2 (`docs/api.md`, `docs/feedback`, `ref/reference.md`, `ref/engine.md`, `ref/evaluate.md`).

## 1. Rule first: what a "score" may be

The SDK is an inference engine: it hears and reports what it heard. It never scores. `model.calibration` ships thresholds as read-only data and the SDK never applies them. `TajweedToken.confidence` is a display value explicitly marked *"not calibrated"*.

Per the `quranlab-sdk` skill, any score, mistake highlight, or verdict must be built on the documented feedback engine (`ref/engine.md`), with its vectors passing in this project's tests. Never:

- diff decoded text/tokens against the ayah, or use edit distance (Levenshtein), fuzzy matching, or DTW to decide a mistake;
- write calibration thresholds in code, reuse them from another model version, or apply them to a value they were not fitted for;
- add an unmeasured head or threshold, or use an LLM/other model to judge audio or text;
- flag from live chunks (the engine reads the whole take after `session.finish()`);
- word anything as a religious ruling on the learner.

There is no general-purpose ASR scoring library that can legitimately replace this: the thresholds were fitted for one exact computation over this model's CTC heads. The useful existing tooling is **Quran Lab's `quran-g2p` + `quran-tajweed-phonetics` dataset** (to build the expected reference table), not a scoring library. For *evaluating the model on our own recordings* (a different goal, off-app), the supported tool is `tajweedformer-eval` or a test harness computing unit/word error rate — declared upfront with a development key (`ref/evaluate.md`).

## 2. Two different goals, kept separate

| Goal | Where | Method | Result |
|---|---|---|---|
| Learner feedback in the app | `src/features/scoring/` | Calibrated engine (`ref/engine.md`) on whole-take heads + `model.calibration` + `model.reference` | Validated flags per site/word, with "heard X where the ayah has Y"; no percentage score |
| Benchmarking the model on our own clips | `tools/` or test folder, never shipped | `model.session()`/`session.push(samples)` or `tajweedformer-eval`, comparing final decoded units with `model.reference` | Unit error rate `(sub+del+ins)/ref` and word error rate, declared upfront with a dev key |

## 3. Data sources and the mapping matrix

### 3.1 Model vocabulary (38 tokens)

From `model.tokens` and `artifacts/tokenizer_tj3/tokens.txt` (byte-for-byte the model's vocabulary):

| ID | Meaning |
|---|---|
| 0 | blank |
| 1 | word bar (`\|`) |
| 2–29 | the 28 consonants |
| 30 | ikhfa nasal |
| 31, 32, 33 | short vowels `a`, `i`, `u` |
| 34, 35, 36 | long vowels `aa`, `ii`, `uu` |
| 37 | foreign sound |

Never hardcode thresholds or vocabulary strings from memory; read ids from `model.tokens` at runtime and check `calibration.tokens_sha256` matches the loaded model.

### 3.2 What the SDK gives at runtime

- `model.reference.units(surah, ayah)` → expected unit ids (IntArray), word bar `model.tokens.wordBar` between words. Fetch reference once (`reference.fetch()`); on SDK 4.0 it arrives with the model.
- `model.reference.words(surah, ayah)` → `List<TajweedReferenceWord>`, each with `index`, `offset` (its first unit index in `units()`), `units` (canonical, no word bar), `flags: List<TajweedReferenceUnitFlags>`, `madd: List<TajweedReferenceMadd>`, `forms`, `stoppableAfter`.
  - `TajweedReferenceUnitFlags`: `geminate` (shadda), `qalqalahSite`, `qalqalah` (0 none, 1 sughra, 2 kubra), `ghunna` (0–4), `tafkheem` (0 thin, 1 heavy, 2 low heavy).
  - `TajweedReferenceMadd`: `unit` (index in the word's `units`), `maddClass` (`FIXED2`, `MUTTASIL`, `FREE`, `LAZIM`, `CONSONANT_LENGTH`), `kind` (`FIXED`/`FREE`), `allowed`, `accepted`, `canonical`, `maddLetter`.
  - Also `reference.crossAyah(surah, ayah)` and `reference.names()` (khilaf readings).
- `model.calibration` → `json`, `sha256`, `threshold(context, siteClass, preset)`, `status(context, siteClass)`, `fusionWeight(ctx, class)`, `value(vararg path)`.
- `client.diagnose()` → `context` (e.g. `c16_l64`) right before a take; read the list of contexts from the loaded model (`model.contexts`).
- `TajweedSessionOptions(heads = listOf("log_probs", "inter1_log_probs", "timing_log_probs", "gem", "attr_qalqalah", "conf"))` → ask for the five heads the engine reads (`conf` is the SDK default).
- `session.finish()` → `TajweedHeads` over the **whole take**: `head["log_probs"].values` etc., `frames`, `classes`, row-major `[frames, classes]` float32.
  - 40 ms heads: `log_probs`, `inter1_log_probs`, `inter4_log_probs` (38 classes).
  - 20 ms heads: `timing_log_probs` (38), `id_log_probs` (38), `gem`, `attr_qalqalah`, `attr_tafkheem`, `attr_ghunna`, `attr_face`, `boundary` (logits), `conf` (logit).
- `session.reportRecited(surah, ayahFrom, ayahTo, outcome = ...)` → analytics only; never a score.

### 3.3 Dataset join for the phoneme/rule breakdown of each ayah

**Does the SDK provide the phoneme breakdown of an ayah, including tajweed?** Yes — through `model.reference` (SDK 4.0 brings the encrypted reference pack with the model; `reference.isDownloaded` is true):

| What the engine needs | Where `model.reference` gives it |
|---|---|
| Expected unit ids (phoneme pattern) + word bars | `units(surah, ayah)`, `model.tokens.name(id)` |
| Word boundaries, word index per unit | `words(surah, ayah)` → `offset`, `units`, `index` |
| Shadda / geminate sites (step 13) | `words[].flags[].geminate` |
| Madd entries + class + allowed counts (step 11) | `words[].madd[]` → `unit`, `maddClass`, `kind`, `allowed`, `accepted`, `canonical`, `maddLetter` |
| Qalqalah sites (step 12) | `words[].flags[].qalqalahSite`, `qalqalah` (1 sughra, 2 kubra) |
| Ghunna, tafkheem (raw signals only; never flag) | `words[].flags[].ghunna`, `tafkheem` |

So **for the calibrated engine, `model.reference.units()` + `words()` + `model.calibration` + whole-take heads are all that is needed** — no dataset join is required for the checks themselves. (Step 11's `scoring` counts are the `allowed`/`accepted` counts on `TajweedReferenceMadd`; the engine-vectors test will confirm the exact match.)

**When the dataset is still needed:** only for rule names and classical book citations if you show "Where the books state this rule" under a madd/qalqalah/shadda flag (`quran-tajweed-phonetics`: `quran_phonetics.jsonl`, `rulings.jsonl`, `rule_citations.jsonl`, joined via `Quran-Lab/quran-g2p` `tokenlayer_tj3.phones_to_tj3_units` → `(units, first)` where `first[k]` is the unit index of phone `k`; unit rules = phones' `rules` minus `EMIT`). Never ship the ~150 MB dataset or write Quran text/phones/rules from memory.

### 3.4 Mapping matrix: SDK output → engine input

| Engine input | Source | Notes |
|---|---|---|
| `path` P, `path_word` | `model.reference.units`, word bars removed | word index increments at each `\|` |
| `A` | `heads["log_probs"].values` | 40 ms, 38 cols, unmodified |
| `B` | `heads["inter1_log_probs"].values` | 40 ms, word bar folded into blank |
| `timing` | `heads["timing_log_probs"].values` | 20 ms, for Viterbi spans |
| `qalqalah` | `heads["attr_qalqalah"].values` | 20 ms, classes 1+2 |
| `gem` | `heads["gem"].values` | 20 ms, class 1 |
| thresholds, cuts, taus, fusion | `model.calibration` | at `diagnose().context` |
| lengthening entries, geminate units, rule ids | build-time table (§3.3) | joined by unit index |
| set, opt-in checks | app setting | `strict` default; `validated` only by default |

## 4. The maths (whole take, double precision)

1. **Path.** Remove word bars from expected units → `P` with `word[i]` for each unit. A unit is the last of its word when the next unit belongs to another word.
2. **Heads.** `A = log_probs`. `B = inter1_log_probs` prepared per `fusion.inter1_prep`: in every frame, `B[blank] = log(exp(B[blank]) + exp(B[wordBar]))` and `B[wordBar] = -∞`.
3. **CTC log-likelihood.** `LL(H, S)` is the full-sequence CTC forward log-likelihood of unit sequence `S` on head `H` (blanks around/between units, repeated units allowed only with a blank between, summed in log space). Compute `LL(A, P)` and `LL(B, P)` once using forward + backward variables of `P`; each alternative changes only a local window, so its likelihood joins forward-before, a short forward over the window, and backward-after. Never use raw greedy alignment or edit distance here.
4. **Sites.** One site at each unit `i` of `P` with id 2–29 (consonant). Its window is `[i]` plus `i+1` if that is a vowel (31–36), else `[i]`.
5. **Alternatives** per window position, in order: substitution by each other id in the same group (consonant/ikhfa nasal 2–30 ascending; vowel 31–36 ascending), then deletion, then (for a consonant/nasal with no vowel inside the window) insertion of each vowel 31–36 right after it.
6. **Class of each alternative:**
   - `a↔aa`, `i↔ii`, `u↔uu` → `short_to_long` / `long_to_short`; other vowel→vowel → `vowel_sub`; consonant/nasal substitution → `cons_sub`;
   - deleted vowel → `vowel_del`, other deletion → `cons_del`; insertion → `vowel_ins`.
7. **Evidence.** `llr_A = LL(A, S) − LL(A, P)`, `llr_B = LL(B, S) − LL(B, P)`. `fused = a·llr_A + (1−a)·llr_B`, with `a = fusion.a.<class>` (else `fusion.a.default`). Non-finite → −30. Clip to `fusion.clip` (e.g. `[−30, 30]`) **after** fusing.
8. **Best per class.** At each site, keep the alternative with the largest `fused` per class (ties: first in step 5 order).
9. **Flags.** Status must permit the class (`validated` by default; `experimental`/`unverified` only opt-in; `off` never). A class is flagged at a site when `fused > calibration.threshold(context, class, set)` — **strictly greater**. The site's class is the flagged class with the largest `fused` (ties: calibration `classes` order). Show "the model heard [alternative] where the ayah has [window]".
10. **Spans.** Viterbi on `timing_log_probs` (20 ms): states = blank, units of word 1, blank, units of word 2, …, blank (one blank between words and at both ends). Transition stay < move < jump; tie on end favours last blank. Unit `i` spans `[firstFrame, frameAfterLast]`.
11. **Lengthening (`madd`).** For each long vowel with a `length` entry from the dataset join: class `lazim` (R187/R188/R011_MUQATTAAT), `muttasil` (R185_MUTTASIL), `free` (R186_MUNFASIL/R189_AARED/R184_SILAH_KUBRA), else `fixed2`; counts from `length.scoring`. At the last word with its stop, a long vowel followed by exactly one consonant is `free` with counts `{2,4,6}` if it was `fixed2` or had none. `r = span(long vowel) / median(span(short vowels 31,32,33))`; if fewer than `madd.min_short_vowels`, no reading. Cuts from `madd.preset_cuts.<set>.<class>` else `madd.cuts.<class>` (else `free`): `2` if `r < "2|4"`, `4` if `r < "4|6"`, else `6`. Flag when the count is not in the entry's allowed counts.
12. **Qalqalah.** Sites = ids 3, 6, 9, 17, 22 with no vowel after them. With `e` = end frame of span: `P(burst) = mean(attr_qalqalah[e+2..e+13, 1] + attr_qalqalah[e+2..e+13, 2])` over 12 frames (clipped to last frame; no reading if `e+2` missing). Flag "qalqalah missing" when `P(burst) < qalqalah.preset_tau.<set>` (else `qalqalah.tau`).
13. **Gemination (shadda).** Sites = geminate letters from the dataset join. `P(held) = mean(gem[span, 1])` (at least first frame). Flag "shadda missing" when `P(held) < gemination.preset_tau.<set>` (else `gemination.tau`).
14. **Per-word readout.** When the context has a `word` block: for each word, window = all its units, alternatives from step 5 (excluding those that empty the window), value = largest `fused` from step 7 (ties: first). Flag the word when `value >= max(word.presets.<set>.tau, word.floor)`; word sets are `strict`, `general`, `beginner` — `strict` by default.

**Important:** site-class and word flags are *evidence of what was heard against the ayah*, not a religious ruling. Ghunna and tafkheem have no validated readout in this release — never flag them.

## 5. Word-by-word display

- Show nothing while a take runs; compute once on `session.finish()`.
- For each word of the selected ayah (from `model.reference` + our compact table), show:
  - the ayah's word in Arabic (from `src/data/ayahs.json` or the dataset table, joined by word index),
  - any **validated** flag from steps 9/11/12/13/14 — site class, lengthening, qalqalah, shadda, or word readout — with the alternative the model heard when available,
  - for lengthening/qalqalah/shadda flags, optionally "Where the books state this rule" with the rule's `name_ar`/`name_en` and the first `rule_citations.jsonl` row with status `quoted`, `bayt`, `on_cited_page`, or `located` (never `candidate`, `not_found`, `note`; never at the 338 noon-into-ra/lam places; never worded as a ruling on the learner).
- Default `strict` + `validated` only; opt-in UI for other sets/checks, clearly marked "not validated yet".
- Optional one-line notice: *"Automatic tajweed feedback can be wrong. It does not replace a qualified teacher."*
- No percentage score, no pass/fail, no highlighted "wrong" text derived from a diff.

## 6. Proof: vectors gate and live check

1. `GET https://sdk.quranlab.ai/engine-vectors/index.json`. Download the file whose `calibration_sha256` equals `model.calibration.sha256`, verify its `sha256`, and commit it as a test fixture.
2. Unit test offline over **every case with heads** (own or `heads_from`), applying `calibration_changes` and `opt_in`: match `llr` within 0.001 nats, `probability` within 0.0001, `ratio` within 0.001, `spans` exactly, and every flag exactly at every set. A failure is a fault in our engine, never in the vectors; never loosen tolerances.
3. Live check on device: for each `model.sampleClips` and every context of the file, run on the CPU engine with the five heads, take `session.finish()`, and compare with that context's cases. If no vector file exists for the loaded calibration, print `"No engine vectors for calibration <sha256> yet."` and skip the live check.

## 7. Implementation order and module layout

1. **Native bridge extension** (`TajweedRecognitionModule.kt`): return from `session.finish()` the 5 heads (`frames`, `classes`, `values`), `model.calibration.json`/`sha256`, `model.reference.units(surah, ayah)` and `words(surah, ayah)` (flags + madd), `model.tokens.wordBar`, and `diagnose().context`. Keep array transfer compact (base64 float32 or typed arrays) on a background thread.
2. **Reference mapping (no dataset needed for the checks)**: build `ReferenceTableEntry` (`src/features/scoring/types.ts`) from `reference.words()` — `units`, `wordOfUnit`, `lengthening` from `madd`, `geminate` from `flags.geminate`, plus `qalqalahSite` from `flags`. Only add `tools/build_reference_table.py` (quran-g2p + `quran_phonetics.jsonl`) later if you want book citations under flags.
3. **Pure scoring module** (`src/features/scoring/`), no React or SDK imports:
   - `types.ts` — engine input/output contract (already created).
   - `ctc.ts` — forward/backward log-likelihood, window reuse, Viterbi spans.
   - `engine.ts` — steps 1–14, thresholds read only from calibration JSON.
   - `vectors.test.ts` — the vectors gate.
   - `useScoring.ts` + `ScoringPanel.tsx` — call once after the take, only when `model.calibration` is present; otherwise show what was heard and judge nothing.
4. **Declaration** (when feedback ships): `feedback_source: calibration`, `checks_shown` from what the screen actually displays, and `assistant_notes` stating the documented engine and passing vectors.
