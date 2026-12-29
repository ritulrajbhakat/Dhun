# DHUN — Stage G: Human Listening & Musical Quality Validation Report

**Baseline Branch / HEAD:** `feature/dj-authority-phase3` @ `56f7b4a68a6cae7ff2990fc0c7f58c3735f1186e`  
**Implementation Posture:** Validation-first stage — **zero production code modified**, **no** generative AI/LoRA/GRPO/RL/cloud inference introduced, **no** Git commits/pushes/merges/deployments executed.  
**Human Listening Status:** **`NOT LISTENED`** / **`REQUIRES HUMAN REVIEW`** — Audio rendering, blind pack generation, waveform inspection, and automated DSP telemetry are complete (**`AUTOMATED ONLY`**), while subjective human scoring awaits listener playback of [`stage_g_validation/`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/stage_g_validation/LISTENING_INSTRUCTIONS_NO_SPOILERS.md).

---

## 1. Git Baseline & Protection Verification

Verification checks (`git rev-parse`, `git status --short`, `git diff --stat`) confirm that all Stage F source modifications and unrelated workspace files remain intact and unmodified by Stage G:

- **Stage F Modified Production & Audition Files Preserved (`9` files, `+2159 / -304` lines):**
  - [`src-tauri/src/analysis/bpm_detector.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/analysis/bpm_detector.rs) (`+467` net lines)
  - [`src-tauri/src/analysis/mod.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/analysis/mod.rs) (`+4`)
  - [`src-tauri/src/analysis/phrase_detector.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/analysis/phrase_detector.rs) (`+61`)
  - [`src-tauri/src/dj/decision_engine.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/dj/decision_engine.rs) (`+790` net)
  - [`src-tauri/src/dj/rolling_queue.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/dj/rolling_queue.rs) (`+126` net)
  - [`src-tauri/src/dj/selector.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/dj/selector.rs) (`+304` net)
  - [`src/audio/WebAudioEngine.ts`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src/audio/WebAudioEngine.ts) (`+334` net)
  - [`src/audio/TransitionDecisionEngine.ts`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src/audio/TransitionDecisionEngine.ts) (`+271` net)
  - [`src/audio/TransitionDecisionEngine.emergency.test.ts`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src/audio/TransitionDecisionEngine.emergency.test.ts) (`+106`)
  - Plus existing workspace changes (`db/mod.rs`, `db/models.rs`, `engine_tests.rs`, `package.json`, `package-lock.json`, Three.js stage & MixLab directories, `docs/dhun-visual-redesign/`, `public/assets/`, `scripts/`).
- **Untouched Areas:** Three.js stage/character visuals, branding, Party Setup UI, Mix Lab UI, Resolver infrastructure, and `resolver-service/cache/` audio assets remain untouched (`STAGE_G` wrote strictly to [`stage_g_validation/`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/stage_g_validation/listening_index.json) and this report).

---

## 2. Stage F Score Discrepancy Investigation

Between the intermediate Stage F run log and the final Stage F report, two different post-fix mean DSP scores appeared:
- Intermediate progress log (`task-25701.log`): **`0.9170 -> 0.9334`**
- Final synced report (`DHUN_Real_Audio_DJ_Validation_Report.md`): **`0.9170 -> 0.9232`**

Direct inspection of `task-25701.log`, `task-25740.log`, `stage_f_dsp_audition.py`, [`stage_f_before_summary.json`](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/scratch/stage_f_before_summary.json), and [`stage_f_after_summary.json`](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/scratch/stage_f_after_summary.json) resolves the discrepancy completely:

1. **Exact Clip Count & Evaluator Formula:** Both runs evaluated the **exact same 13 scenario clips** (`S01`, `S03`, `S04`, `S06`, `S08`, `S09`, `S12`, `S14`, `S16`, `S17`, `S18`, `S19`, `S20`) using the **identical `stage_f_dsp_audition.py` formula** (unweighted arithmetic mean of `6` normalized criteria: `execution_safety`, `loudness_continuity`, `bass_cleanliness`, `vocal_safety`, `energy_flow`, `musical_craft`). Zero clips were excluded, duplicated, or reweighted.
2. **Source of Difference (1 Single Edit Between Runs):**
   - After `task-25701` finished, the full Rust suite failed on `engine_tests.rs:4749` (`test_dj_transition_decision_engine_all_bpm_relationships_vocal_clash_meters_and_indian_moods`) because an opening `<3.0s` intro penalty pushed an active club intro (`energy_level = 0.68`, `sub_bass_energy = 0.0` in synthetic test fixtures) onto its drop (`48.0s`).
   - Adding `&& sec.energy_level < 0.48` to that guard in `decision_engine.rs:1192` fixed `engine_tests.rs:4749` cleanly (`231/231` passed in `task-25740`).
   - In the re-synced real-audio audition (`task-25740`), **12 of 13 clips kept identical scores**, while **one scenario (`S06_predicted_beatgrid_tier`)** changed:
     - **Intermediate (`task-25701`):** `S06` cued `Baazigar` at `13.7s` (`post = -13.6 dBFS`, `overall_score = 0.983`), giving sum `12.134 / 13 = 0.933385` (**`0.9334`**).
     - **Final Synced (`task-25740`):** With `sec.energy_level < 0.48`, `Baazigar` phrase 0 (which averages `0–13.7s` into `>= 0.48` despite soft `0–8s`) kept `S06` on the `0.21s` intro (`post = -27.4 dBFS`, `loudness_continuity = 0.200`, `overall_score = 0.850`), reducing the total sum by `0.983 - 0.850 = 0.133`: **`12.134 - 0.133 = 12.001`**, mean `12.001 / 13 = 0.923154` (**`0.9232`**).

---

## 3. Authoritative Before / After DSP Calculations (**`AUTOMATED ONLY`**)

Recalculated directly from [`stage_f_before_summary.json`](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/scratch/stage_f_before_summary.json) and [`stage_f_after_summary.json`](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/scratch/stage_f_after_summary.json):

- **Authoritative BEFORE Sum / Mean:** `0.890 + 0.930 + 0.905 + 0.959 + 0.970 + 0.930 + 0.843 + 0.983 + 0.935 + 0.916 + 0.953 + 0.870 + 0.837` = **`11.921 / 13 = 0.917000`**
- **Authoritative AFTER Sum / Mean:** `0.948 + 0.930 + 0.837 + 0.850 + 0.930 + 0.930 + 0.886 + 0.871 + 0.970 + 0.983 + 0.953 + 0.983 + 0.930` = **`12.001 / 13 = 0.923154`** (**`0.9232`**, delta **`+0.0062`**)

| Scenario | Before Score | After Score | Delta | After Sub-Scores (`exec, loud, bass, voc, flow, craft`) |
|---|---:|---:|---:|---|
| `S01_close_bpm_compat_key` | `0.890` | `0.948` | `+0.058` | `1.000, 0.870, 1.000, 1.000, 0.920, 0.900` |
| `S03_large_bpm_diff` | `0.930` | `0.930` | `0.000` | `1.000, 1.000, 1.000, 1.000, 1.000, 0.580` |
| `S04_half_double_bpm` | `0.905` | `0.837` | `-0.068` | `1.000, 0.200, 1.000, 1.000, 0.920, 0.900` |
| `S06_predicted_beatgrid_tier` | `0.959` | `0.850` | `-0.109` | `1.000, 0.200, 1.000, 1.000, 1.000, 0.900` |
| `S08_vocal_to_vocal` | `0.970` | `0.930` | `-0.040` | `1.000, 1.000, 1.000, 1.000, 1.000, 0.580` |
| `S09_vocal_to_sparse_intro` | `0.930` | `0.930` | `0.000` | `1.000, 1.000, 1.000, 1.000, 1.000, 0.580` |
| `S12_emergency_short_runway` | `0.843` | `0.886` | `+0.043` | `1.000, 0.911, 1.000, 1.000, 0.686, 0.720` |
| `S14_high_to_low` | `0.983` | `0.871` | `-0.112` | `1.000, 0.645, 1.000, 1.000, 1.000, 0.580` |
| `S16_breakdown_to_drop` | `0.935` | `0.970` | `+0.035` | `1.000, 1.000, 1.000, 1.000, 0.920, 0.900` |
| `S17_bass_swap` | `0.916` | `0.983` | `+0.067` | `1.000, 1.000, 1.000, 1.000, 1.000, 0.900` |
| `S18_quick_cut` | `0.953` | `0.953` | `0.000` | `1.000, 1.000, 1.000, 1.000, 1.000, 0.720` |
| `S19_long_blend` | `0.870` | `0.983` | `+0.113` | `1.000, 1.000, 1.000, 1.000, 1.000, 0.900` |
| `S20_deliberate_vocal_spotlight` | `0.837` | `0.930` | `+0.093` | `1.000, 1.000, 1.000, 1.000, 1.000, 0.580` |

---

## 4. Audition Catalogue & Clip Inventory

The Stage G validation pack ([`stage_g_validation/`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/stage_g_validation/listening_index.json)) contains **`43` un-normalized stereo `44.1 kHz` PCM `.wav` files** plus full SHA-256 provenance:

| Folder | Clip Count | Purpose | Alteration Policy |
|---|---:|---|---|
| `stage_g_validation/blind_pairs/` | `26` (`13` A/B pairs) | Blind Before-vs-After comparison of all 13 comparable Stage F scenarios (`Pair_01_A/B` .. `Pair_13_A/B`). | Exact byte-for-byte copies (`shutil.copy2`, verified SHA-256); zero loudness normalization. |
| `stage_g_validation/extended_context/` | `14` | Longer `~24–30s` deterministic renders (`12s` pre + transition + `12s` post) covering S04/S06/S01/S12 edge cases + Level 4 `backspin_cut` + missing mood/level pairings. | Exact `render_transition_wav()` deterministic pipeline; zero loudness normalization. |
| `stage_g_validation/human_ref_clips/` | `3` | Calibration excerpts extracted directly from Human DJ Mashup [`Q8Kaq22QjGY.mp3`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/resolver-service/cache/Q8Kaq22QjGY.mp3) (`t=44.0s`, `t=298.5s`, `t=318.5s`). | Direct level-preserved FFmpeg PCM decode (`44.1 kHz` stereo). |

---

## 5. Listening Pack Structure & Instructions

1. Open [`LISTENING_INSTRUCTIONS_NO_SPOILERS.md`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/stage_g_validation/LISTENING_INSTRUCTIONS_NO_SPOILERS.md) first (keeps A vs B hidden).
2. Calibrate your ears using the 3 Human DJ clips in `stage_g_validation/human_ref_clips/`.
3. Listen sequentially to `Pair_01_A.wav` vs `Pair_01_B.wav` through `Pair_13_A.wav` vs `Pair_13_B.wav`, scoring each on the 10-criterion `1–5` rubric + recording comments.
4. Listen to `stage_g_validation/extended_context/Ctx_01` through `Ctx_14` for intro-runway, `Mercy`, `Kohinoor`, Level 4 `backspin_cut`, and mood behavior.
5. Only after recording all subjective judgments, open [`UNBLIND_MAPPING_KEY.md`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/stage_g_validation/UNBLIND_MAPPING_KEY.md) or [`listening_index.json`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/stage_g_validation/listening_index.json) to compare your ear notes against DHUN's parameters and automated DSP scores.

---

## 6. Listening Rubric

Every reviewed transition is scored `1` (poor / unnatural) to `5` (experienced club DJ standard) across the 10 required dimensions: **Beat alignment**, **Phrase alignment**, **Bass handover**, **Vocal compatibility**, **Loudness continuity**, **Transition naturalness**, **Energy progression**, **Mood suitability**, **Technique suitability**, and **Overall DJ quality**, plus freeform listener notes. The fill-in scorecard is embedded in [`LISTENING_INSTRUCTIONS_NO_SPOILERS.md`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/stage_g_validation/LISTENING_INSTRUCTIONS_NO_SPOILERS.md).

---

## 7. Human Feedback Status

**Status:** **`NOT LISTENED`** / **`REQUIRES HUMAN REVIEW`**  
No human listening scores or subjective listener comments have been collected yet because this environment has no audio output device or human listener feedback stream. **Zero human ratings are fabricated or substituted from automated DSP scores.**

---

## 8. Automated-vs-Human Disagreement Watchpoints (**`REQUIRES HUMAN REVIEW`**)

Because subjective scores are **`NOT LISTENED`**, actual human disagreements cannot yet be computed. However, automated waveform and DSP inspection flags **five prime hypotheses** where listeners may disagree with automated DSP scores:

1. **False High Score on Conservative `safe_quick_cut` (`S03`, `S08`, `S09`, `S14`, `S20` score `0.871–0.953` `AUTOMATED ONLY`):** Even with the `0.58` anti-reward-hacking `musical_craft` weight, crisp `0.2s–0.27s` cuts earn `1.00` on execution, bass, vocal, and energy flow — raising `safe_quick_cut` clips to `0.930–0.953`. An experienced Bollywood DJ may rate repeated `<0.3s` hard cuts much lower on *Transition naturalness* / *Technique suitability*, especially on `S09` (sparse intro) or `S08` (`cocktail_night`).
2. **`S04` (`3 Peg -> G.O.A.T.`, auto `0.837`) & `S06` (`Kohinoor -> Baazigar`, auto `0.850`):** `timed_bass_swap` and `echo_out_blend` score `0.900` on `musical_craft` despite `-9.8 dB` / `-13.8 dB` post-transition volume drops and `200 ms` kick lag (`S04`); a human listener will likely score these `<= 2/5` on *Loudness continuity* and *Beat alignment*.
3. **`S10` / `Ctx_07_S10_mehendi_calm_to_vocal` (`0.850`):** `echo_out_blend` into `Channa Mereya` at `0.7s` drops `-8.3 dB` (`-13.9 -> -22.2 dBFS`); listeners must decide whether a soft acoustic opening feels tasteful for `mehendi` or too weak.
4. **`S14` (`Sauda Khara Khara -> Khuda Jaane`, `0.871`):** High-energy to romantic drop at Level 3 fell back to `safe_quick_cut` (with `-5.3 dB` drop) due to `NoBeatmatch` disparate tempo + `12.87s` drop cue; check whether an `echo_out_blend` wash into `Khuda Jaane`'s intro feels more musical.
5. **14 Mood Uniformity on Vocal Clash (`Ctx_09..Ctx_14`):** All 6 extra mood WAVs (`haldi`, `garba`, `dandiya`, `retro_bollywood`, `festival_mode`, `international_party`) on `Kala Chashma -> Badtameez Dil` render **byte-identical** (`SHA-256: 52c211c266`, `echo_out_blend`, `2.50s`).

---

## 9. DJ-Level & Mood Coverage Audit

| Dimension | Stage F 13-Clip Blind Pack Coverage | Added Extended Stage G Clips | Current Listening Status | Catalogue Gaps / Notes |
|---|---|---|---|---|
| **DJ Levels 1–4** | L1 (`S12, S18, S19`), L2 (`S01, S03, S04, S08, S09, S17`), L3 (`S06, S14, S16`), L4 (`S20` only `safe_quick_cut`) | `Ctx_05_LVL4_backspin_cut` (fills missing L4 `backspin_cut`) | `NOT LISTENED` (pack ready) | `phrase_long_blend` & `four_deck_layer` never fire across these 18 vocal-heavy tracks. |
| **14 Moods** | `7/14` rendered (`baraat`, `cocktail_night`, `desi_club`, `festival_mainstage` [alias], `house_party`, `punjabi_tashan`, `shaadi`) | `Ctx_06..Ctx_14` add `sangeet`, `mehendi`, `haldi`, `garba`, `dandiya`, `retro_bollywood`, `festival_mode`, `international_party` | `NOT LISTENED` (pack ready) | `Ctx_09..Ctx_14` share one `Kala Chashma -> Badtameez Dil` L3 pair -> identical `echo_out_blend (2.50s)` WAV (`52c211c266`); mood-specific track pairs needed next. |
| **Energy Arcs** | High->High (`S17`), Breakdown->Drop (`S16`), High->Low (`S14`), Vocal Spotlight (`S20`) | `Ctx_08_S15_sangeet_low_to_high` (calm->high `Rick -> Mauja`), `Ctx_07` (`mehendi` calm->vocal) | `NOT LISTENED` | Low->High recovery covered via pop/Bollywood pair; pure instrumental builds **`NOT TESTABLE WITH AVAILABLE CATALOGUE`**. |

---

## 10. Priority Edge-Case Technical Findings (`S04`, `S06`, `Mercy`, `Kohinoor`)

### A. `S04_half_double_bpm` (`3 Peg` -> `G.O.A.T.`, L2 `timed_bass_swap`)
- **Direct Measurement (`G.O.A.T.` `cl0a3i2wFcc`):** `0–4s = -29 dBFS` (`sub_share 0.88–0.96` low rumble, `voc_share 0.01–0.04`), `4–14s = -20 to -16.7 dBFS` vocal intro, `14–22s = -11.8 dBFS` pre-drop build, `24–28s = -10.1 dBFS` beat drop (`main_drop_ms = 21,986 ms`). `3 Peg -> G.O.A.T.` planned `timed_bass_swap` at `in_mix_in_sec = 0.22s`, yielding `post = -23.2 dBFS` (`-9.8 dB` drop) and `kick_phase_ms = 200 ms`.
- **Why safeguards failed:** `decision_engine.rs` penalized `G.O.A.T.`'s drop/chorus by `-7.0` (`out_vocal_act >= 0.45 && sec.vocal_activity >= 0.55`) while `0.22s` was part of phrase 0 spanning `[0.2s..22s]` whose *mean* energy was `>= 0.48`, dodging the quiet-intro penalty.
- **Classification:** **Genuine audible defect (`Transition Decision — Incoming Cue Selection`)**, rendered prominently in `Ctx_01_S04_half_double_intro_focus.wav`.

### B. `S06_predicted_beatgrid_tier` (`Kohinoor` -> `Baazigar`, L3 `echo_out_blend`)
- **Direct Measurement (`Baazigar` `sek3FhByr6w`):** `0–8s = -29.8 -> -21.9 dBFS` (`voc_share 0.56–0.90`, near zero sub-bass `0.03–0.10`), `8–14s = -11.7 -> -8.1 dBFS` (`sub_share 0.58–0.66`, beat drop around `8.5–13.7s`, `main_drop_ms = 13,666 ms`). Planning entered `Baazigar` at `0.21s` (`post = -27.4 dBFS`, `-13.8 dB` loudness cliff).
- **Root Cause:** Same whole-phrase averaging issue on phrase 0 `[0.21s..13.7s]`, PLUS `echo_out_blend` (`decision_engine.rs:1525`) bypasses `main_drop_ms` snapping (used by cuts/sweeps) and prefers `"intro"` when an incoming drop starts after `8s`. Meanwhile `predicted` tier confidence capping (`plan_conf = 0.48`, `NoBeatmatch`) worked properly.
- **Classification:** **Genuine cue/loudness execution defect (`Transition Decision`)** alongside **working confidence safety gate** (`Ctx_02_S06_predicted_tier_soft_intro.wav`).

### C. `Mercy` (`Jyst8oIHOAY`) — `3/4` vs `4/4` Rhythmic Anomaly
- **Direct Measurement:** At DHUN's detected `135.1 BPM` (`bpm_conf = 0.67`), broadband `detect_meter` yields `{lag3: +0.4673, lag4: -0.2696, lag6: +0.4283, lag8: -0.1461}` and sub-bass (`<140 Hz`) autocorrelation yields **`{lag3: +0.8235, lag4: -0.1972, lag6: +0.6824, lag8: -0.2343}`**. Independent sub-bass onset autocorrelation (`25..55s`) reveals *Mercy*'s strongest fundamental kick periodicity at **`90.2 BPM` (`comb = 0.514`, `4-bar lag = 0.355`)**!
- **Mathematical Proof:** `90.07 * 1.5 = 135.1 BPM`. Three beats at `135.1 BPM` (`3 * 0.444s = 1.332s`) equals two real quarter-note beats at `~90.1 BPM`, and six grid beats (`2.664s`) equal one full real 4/4 bar. Locking onto the **`3/2` dotted harmonic** caused `detect_meter` to infer **`3/4`**, forcing `S01` (`Desi Girl 136.4 -> Mercy 135.1`) into `NoBeatmatch`.
- **Classification:** **Root `3/2` BPM harmonic lock (`Musical Analysis`) triggering a safe conservative fallback** (`NoBeatmatch` prevented a broken beatmix on a `~90 BPM` track disguised as `135.1 BPM`, though `S01` lost beatmix readiness). Verify subjective feel in `Pair_01` and `Ctx_03_S01_desigirl_to_mercy_meter.wav`.

### D. `Kohinoor` (`7dt9LvdSdIA`) — `184.3 BPM` Triplet Lock
- **Direct Measurement:** DB reference `138.0 BPM`; raw audio `BpmDetector` reads `184.3 BPM` (`bpm_conf = 0.47`, `matched_beat_ratio = 0.781`). Sub-bass `<140 Hz` onset autocorrelation shows fundamental kick energy at **`137.9 BPM` (`lag1 = 0.384`) / `~80–106 BPM`**, while rapid hi-hat triplet subdivisions create `4/3 * 138.2 = 184.3 BPM` resonance.
- **Why safeguards worked:** Low `bpm_conf = 0.47` (`< 0.50`) held `Kohinoor` inside `predicted` tier (`plan_conf <= 0.48`), preventing forced beatmatching in `S06` and `S12`.
- **Classification:** **Contained analysis harmonic lock (`predicted` tier gate held safely)**; affects tempo compatibility scoring more than transition safety (`Ctx_04_S12_emergency_tail_avoided.wav`).

---

## 11. Unresolved Issues & Catalogue Limitations

1. **`NOT LISTENED` Gate:** Zero subjective ratings exist until the user reviews `stage_g_validation/`.
2. **Whole-Phrase Energy Averaging Masks Soft Openers (`S04`, `S06`):** Phrases spanning `[0.2s..13–22s]` average quiet `0–8s` acoustic/spoken openings together with full-volume drops, defeating entry-energy guards.
3. **BPM `3/2` & `4/3` Fractional Harmonics (`Mercy` `135.1` vs `90.2`; `Kohinoor` `184.3` vs `138.0`):** `BpmDetector` evaluates `0.5x/2x` octaves well and guards `4/3` only `>168 BPM`, but does not yet weight sub-bass (`<140 Hz`) 4/4 kick periodicity against `3/2` dotted harmonics (`135 BPM` vs `90 BPM`).
4. **Catalogue Limitations:** Zero full pure-instrumental tracks (`NOT TESTABLE WITH AVAILABLE CATALOGUE`), zero acapellas, and `56/91` stored catalogue tracks still carrying legacy saturated `overall_energy = 0.98`.

---

## 12. Proposed Fixes (**`PROPOSED ONLY — NOT IMPLEMENTED / AWAITING HUMAN APPROVAL`**)

*(Per Stage G Section 9 rules, zero production edits were made.)*

1. **Entry-Window RMS Check for `in_mix_in_sec` (`decision_engine.rs` + `phrase_detector.rs`):**
   - Instead of checking only whole-phrase `sec.energy_level < 0.48`, record or check first-`4s` entry RMS / sub-bass ratio when a track has `main_drop_ms` later (`8–24s`), so `timed_bass_swap` (`S04`) and high-energy blends never enter a `-29 dBFS` ambient opener, and add a focused regression test matching `S04` & `S06`.
2. **Sub-Bass 4/4 Kick Preference in `BpmDetector` (`bpm_detector.rs`):**
   - Compare broadband BPM peaks against `<140 Hz` kick-onset autocorrelation across `bpm * 2/3` (`3/2` dotted check when `meter` looks `3/4` at `120–160 BPM`) and `bpm * 3/4` (`Kohinoor` `138` vs `184`), keeping `predicted` fallback whenever ambiguity persists.
3. **Mood-Representative Test Matrix in `stage_f_real_audio_audition.rs`:**
   - Replace the single shared `Kala Chashma -> Badtameez Dil` pair across `moods_14` with mood-matched real track pairs so all 14 moods exercise distinct energy/vocal/technique profiles.

---

## 13. Verification Baseline Status (`TESTED AND PASSED` Pre-Stage G; No Code Altered in Stage G)

Because Stage G made **zero** production code changes:
- **Baseline Stage F Verification (Verified in Stage F before Stage G read-only audit):**
  - `cargo test --release --lib --tests`: **`TESTED AND PASSED`** (`231 passed, 0 failed, 10 ignored`)
  - `npm.cmd test` (`vitest run`, Node `v22.24.0`): **`TESTED AND PASSED`** (`5/5` files, `45/45` passed)
  - `npx.cmd tsc --noEmit`: **`TESTED AND PASSED`** (exit `0`)
  - `stage_f_full_20_matrix_and_sequences` + `stage_f_dsp_audition.py`: **`TESTED AND PASSED`** (`1` ignored test run passed, `13/13` WAVs scored)
- **Stage G Audition Pack Verification (Executed during Stage G):**
  - Stage G Blind + Extended + HumanRef Pack Build (`task-25799`): **`TESTED AND PASSED`** (`13` blind pairs SHA-256 verified against Stage F source WAVs + `14` extended renders + `3` Human DJ reference clips = `43` WAVs).
  - Subjective Musical Listening: **`NOT LISTENED` / `REQUIRES HUMAN REVIEW`**.

---

## 14. Completed Work vs Work Awaiting User Listening Feedback

- **Completed in Stage G:**
  - Verified clean Stage F git baseline (`56f7b4a`) with zero unapproved code edits.
  - Resolved `0.9334` vs `0.9232` DSP score discrepancy to exact per-clip arithmetic (`12.134/13` intermediate vs `12.001/13` final after `sec.energy_level < 0.48` on `S06`).
  - Diagnosed physical audio root causes for `S04` (`-29 dBFS` opener), `S06` (`-29.8 dBFS` opener), `Mercy` (`90.2` vs `135.1` `3/2` harmonic causing `3/4`), and `Kohinoor` (`184.3` vs `138` triplet safely gated).
  - Built complete reproducible blind + extended listening pack in `stage_g_validation/`.
- **Awaiting User Action (`REQUIRES HUMAN REVIEW`):**
  1. Listen to `stage_g_validation/` following [`LISTENING_INSTRUCTIONS_NO_SPOILERS.md`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/stage_g_validation/LISTENING_INSTRUCTIONS_NO_SPOILERS.md).
  2. Supply your 1–5 rubric scores and qualitative comments, then unblind via [`UNBLIND_MAPPING_KEY.md`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/stage_g_validation/UNBLIND_MAPPING_KEY.md).
  3. Approve which proposed fixes (Entry-window RMS guard, `3/2` & `4/3` sub-bass BPM disambiguation, conservative cut vs musical craft tuning) should proceed to Stage H.
