# DHUN — Stage F Real-Audio DJ Audition, Human Reference Benchmark & Transition Quality Validation Report

**Branch:** `feature/dj-authority-phase3` (`HEAD`: `56f7b4a`)  
**Engine Posture:** Local-first, deterministic Rust decision/analysis engine + TypeScript/Web Audio execution engine (strictly **no** generative AI, LoRA, GRPO, RL, or cloud inference).  
**Human Ear Listening Status:** **`NOT LISTENED`** — All audio metrics in Sections 6–7 come from automated offline DSP rendering and spectral/temporal signal measurement (`stage_f_dsp_audition.py`), marked **`AUTOMATED ONLY`**. Final subjective listening of the rendered `.wav` audition clips remains with the user.

---

## 1. Executive Summary & Mission Outcome

Stage F audited DHUN end-to-end as a deterministic autonomous Bollywood & Punjabi party DJ across **154 local MP3s** (`91` catalogue-linked, `63` unlinked), **24 `dhun_temp_cache` MP3s**, **2 bundled MixLab demo stems**, and a real **26.5-minute Human DJ Bollywood/Punjabi mashup benchmark (`Q8Kaq22QjGY`)**. Separating **Musical Decisions (Rust)** from **Audio Execution (Web Audio / offline DSP renderer)** exposed five concrete, measurable defects across tempo/downbeat/vocal analysis, predicted-tier overconfidence, Level 1–3 boundary leakage, mood track selection, and RMS loudness scaling distortion.

Narrow, targeted fixes were implemented and paired with automated regression tests across Rust and TypeScript. Across all checks executed after the final edit:

- **Rust Test Suite (`cargo test --release --lib --tests`):** **`231 passed, 0 failed, 10 ignored`** (up from `221 passed` pre-Stage F and `218` baseline; `0` failures).
- **Frontend Unit Tests (`vitest run` under Node `v22.24.0`):** **`5/5` files, `45/45` tests passed** (exit `0`).
- **Frontend TypeScript Check (`npx tsc --noEmit`):** Exit **`0`**.
- **Real-Audio Offline Audition (`stage_f_full_20_matrix_and_sequences` + `stage_f_dsp_audition.py`):** Exit **`0`** — **18** real MP3s re-analyzed, **20** scenario matrix + **4** DJ level sweeps + **14** moods + **6** multi-track party sequences evaluated, and **13** transition `.wav` clips rendered Before & After fixes (**Mean automated DSP score improved from `0.9170` to `0.9232`**, **`0` clipped samples**, **`0 ms` dead silence** across all 13 After clips).

---

## 2. Protected Baseline & Modified Scope

All existing uncommitted user modifications on `feature/dj-authority-phase3` (`56f7b4a`) were preserved verbatim. No files were committed, pushed, merged, or deployed, and Three.js stage/character visuals, branding, Party Setup UI, Mix Lab UI, and Resolver infrastructure remain untouched.

**Stage F Modified / Added Files:**
- Rust Analysis & DJ Intelligence:
  - [`src-tauri/src/analysis/bpm_detector.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/analysis/bpm_detector.rs)
  - [`src-tauri/src/analysis/phrase_detector.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/analysis/phrase_detector.rs)
  - [`src-tauri/src/dj/decision_engine.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/dj/decision_engine.rs)
  - [`src-tauri/src/dj/selector.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/dj/selector.rs)
- TypeScript Execution & Planner Parity:
  - [`src/audio/WebAudioEngine.ts`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src/audio/WebAudioEngine.ts)
  - [`src/audio/TransitionDecisionEngine.ts`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src/audio/TransitionDecisionEngine.ts)
  - [`src/audio/TransitionDecisionEngine.emergency.test.ts`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src/audio/TransitionDecisionEngine.emergency.test.ts)
- Deterministic Real-Audio Audition Suite & Report:
  - [`src-tauri/tests/stage_f_real_audio_audition.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/tests/stage_f_real_audio_audition.rs)
  - [`DHUN_Real_Audio_DJ_Validation_Report.md`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/DHUN_Real_Audio_DJ_Validation_Report.md)
  - **Offline scratch DSP evaluator & WAV artifacts** under `C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/scratch/` and `C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/stage_f_audition_clips/{before,after}/` (kept outside Git).

---

## 3. Real-Audio Catalogue Coverage & Honest Gaps

Inspection of [`dhun_local_helper.db`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/dhun_local_helper.db), `resolver-service/cache/`, `dhun_temp_cache/`, and `src/mixlab/assets/` established:

| Inventory Source | Count | Coverage & Findings |
|---|---:|---|
| `resolver-service/cache/*.mp3` | `154` | `91` uniquely linked to `global_song_catalogue` + `global_song_source_urls`; `63` unlinked cached MP3s (incl. Human DJ Mashup `Q8Kaq22QjGY`). |
| `dhun_temp_cache/*.mp3` | `24` | Local temporary audio assets preserved untouched. |
| `src/mixlab/assets/*.mp3` | `2` | `humma-demo.mp3` (`62.00s`), `lets-nacho-demo.mp3` (`68.00s`). |
| Deep-audited representative tracks | `18` | Spanning Bollywood party/classic, Punjabi commercial/hip-hop, wedding/baraat, romantic ballads, devotional acoustic, modern pop, duplicate YouTube uploads (`3 Peg` alt ID `hzTg4zPBtDU`), and trailing-silence tails (`0–9.2s`). |

**Stale Stored Catalogue Issues Discovered (`dhun_local_helper.db`):**
- Across the `91` linked cached tracks, **`56/91`** were saturated at `overall_energy >= 0.979` (`0.98`), masking energy contrast between ballads and club bangers during mood selection.
- Leading/trailing silences up to **`9.2s`–`14.0s`** existed in several Bollywood/hip-hop masters (`Mercy` `9.2s`, `Kohinoor` `9.1s`, `Desi Girl` `5.6s`, `3:59 AM` `14.0s`, `Bapu Zimidar` `10.0s`).

**Explicit Untestable Categories (`NOT TESTABLE WITH AVAILABLE CATALOGUE`):**
- **Dedicated Pure Instrumental Track (full song, zero vocals throughout):** **`NOT TESTABLE WITH AVAILABLE CATALOGUE`** — zero zero-vocal full tracks exist in the linked cache; **sparse-vocal / low-vocal intro and breakdown phrases** (`vocal_activity <= 0.25`) were used to validate vocal-clear handover and instrumental layering instead.
- **Dedicated Acapella Stem:** **`NOT TESTABLE WITH AVAILABLE CATALOGUE`**.

---

## 4. Human DJ Transition Reference Benchmark (`Q8Kaq22QjGY`)

A real Human DJ Bollywood/Punjabi performance mashup (`resolver-service/cache/Q8Kaq22QjGY.mp3` — *Party Mashup - DJ Praveen - Nonie*, `1592.38s` / `26m32s`, `48 kHz`, `192 kbps` stereo) was spectrally analyzed across 1-second/500ms windows in its first `600s`, yielding **29 real transition boundaries** (averaging every `20–24s`).

| Timestamp | Measured Tempo Shift | Pre -> Overlap -> Post `dBFS` | Sub-Bass (`20-90 Hz`) Profile | Vocal (`300-3400 Hz`) Profile | Observed Human DJ Technique |
|---:|---|---|---|---|---|
| **`44.0s`** | `111.1 -> 111.1 BPM` | `-6.7 -> -7.2 -> -7.2` | `0.564 -> 0.577 -> 0.557` | Continuous groove | Phrase-locked continuity; zero total loudness sag (`<= 0.5 dB`). |
| **`111.5s`** | `111.1 -> 111.1 BPM` | `-9.0 -> -9.9 -> -8.4` | Tight low-end transfer | `0.653 -> 0.760 -> 0.689` | Vocal-to-vocal continuity at tight `-0.9 dB` overlap balance. |
| **`298.5s`** | `111.1 -> 130.4 BPM` | `-5.1 -> -7.8 -> -10.5` | **`0.686 -> 0.198 -> 0.000`** | **`0.199 -> 0.630 -> 0.849`** | **Intentional vocal spotlight breakdown:** cuts sub-bass completely so solo vocal leads cleanly. |
| **`318.5s`** | `111.1 -> 111.1 BPM` | `-8.6 -> -7.4 -> -4.1` | **`0.016 -> 0.459 -> 0.705`** | **`0.870 -> 0.504 -> 0.198`** | **Breakdown-to-drop smash:** tight bass handover immediately re-anchors energy. |
| **`378.5s`** | `150.0 -> 88.2 BPM` | `-10.9 -> -9.9 -> -8.7` | `0.268 -> 0.582 -> 0.605` | Clean phrase drop | Large tempo shift executed via immediate energy-anchored drop instead of muddy stretch. |

**Architectural Reference Lessons Applied to DHUN:**
1. **Vocal-aware evaluation cannot penalize intentional breakdowns (`298.5s`):** Lower total RMS alongside `sub < 0.05` and `voc >= 0.65` with crisp `> 1s` vocal solo is musically deliberate, not an energy collapse.
2. **Loudness consistency across normal drops (`44.0s`, `378.5s`):** Total RMS shift must stay tight (`~ +/- 1–2 dB`) and avoid `-6 to -12 dB` level drops caused by normalizing off quiet intros.
3. **Never force rubber-band stretching across `150 -> 88 BPM` (`378.5s`):** Switch cleanly at phrase boundaries via cut, backspin, or filtered drop.

---

## 5. Full-Track Musical Analysis: Before vs After (18 Real MP3s)

Full raw audio decoding + analysis (`analyze_track_file`) across all 18 representative tracks (`AUTOMATED ONLY`):

| Video ID | Title | DB BPM | Analyzed BPM (B->A) | DB Conf (B->A) | Meter (After) | Vocal Phrases (B->A) | Chorus Ph (B->A) | Stage 2 Validation Tier | Lead / Tail Silence |
|---|---|---:|---|---:|---|---:|---:|---|---:|
| `Jyst8oIHOAY` | Mercy | `134.8` | `135.1 -> 135.1` | `0.92 -> 0.39` | `3/4 (0.62)` | `3 -> 16` | `0 -> 3` | `audio_validated` | `200 / 9200 ms` |
| `7dt9LvdSdIA` | Kohinoor | `138.0` | `184.0 -> 184.3` | `0.92 -> 0.39` | `4/4 (0.54)` | `1 -> 18` | `0 -> 0` | `predicted` | `0 / 9100 ms` |
| `LYnHyygU7xE` | 3 Peg | `166.7` | `166.7 -> 166.7` | `0.92 -> 0.34` | `4/4 (0.66)` | `11 -> 20` | `0 -> 1` | `audio_validated` | `200 / 0 ms` |
| `cl0a3i2wFcc` | G.O.A.T. | `175.4` | `88.2 -> 88.2` | `0.92 -> 0.50` | `4/4 (0.68)` | `1 -> 11` | `0 -> 0` | `verified_bar_structure` | `100 / 1400 ms` |
| `f7O1i113leU` | Desi Girl | `68.2` | `136.4 -> 136.4` | `0.92 -> 0.61` | `4/4 (0.64)` | `2 -> 22` | `0 -> 3` | `verified_bar_structure` | `1200 / 5600 ms` |
| `aPHsp9X2mBE` | Mauja Hi Mauja | `71.1` | `69.9 -> 69.9` | `0.92 -> 0.53` | `4/4 (0.87)` | `0 -> 10` | `0 -> 1` | `audio_validated` | `800 / 0 ms` |
| `iPBiVJJCwIQ` | Kala Chashma | `107.1` | `107.1 -> 107.1` | `0.92 -> 0.50` | `4/4 (0.69)` | `0 -> 14` | `0 -> 0` | `audio_validated` | `3550 / 150 ms` |
| `II2EO3Nw4m0` | Badtameez Dil | `109.8` | `111.2 -> 111.2` | `0.92 -> 0.92` | `4/4 (0.55)` | `4 -> 16` | `0 -> 0` | `verified_bar_structure` | `50 / 650 ms` |
| `bzSTpdcs-EI` | Channa Mereya | `175.6` | `177.0 -> 176.9` | `0.92 -> 0.31` | `4/4 (0.51)` | `2 -> 32` | `0 -> 10` | `audio_validated` | `700 / 0 ms` |
| `5e25BAAjoY4` | Khuda Jaane | `135.3` | `150.1 -> 150.1` | `0.92 -> 0.52` | `4/4 (0.74)` | `0 -> 26` | `0 -> 7` | `predicted` | `250 / 3000 ms` |
| `sek3FhByr6w` | Baazigar | `131.8` | `142.7 -> 142.7` | `0.92 -> 0.43` | `4/4 (0.96)` | `0 -> 13` | `0 -> 1` | `audio_validated` | `50 / 1650 ms` |
| `dx4Teh-nv3A` | Namo Namo | `116.9` | `120.1 -> 120.1` | `0.92 -> 0.92` | `4/4 (0.85)` | `1 -> 21` | `0 -> 5` | `predicted` | `200 / 0 ms` |
| `dQw4w9WgXcQ` | Never Gonna Give You Up | `113.4` | `115.3 -> 115.3` | `0.92 -> 0.39` | `4/4 (0.72)` | `11 -> 13` | `1 -> 2` | `audio_validated` | `0 / 5100 ms` |
| `hzTg4zPBtDU` | 3 Peg (Alt) | `165.1` | `166.7 -> 166.7` | `0.92 -> 0.48` | `4/4 (0.57)` | `15 -> 24` | `0 -> 2` | `audio_validated` | `250 / 0 ms` |
| `T577v-kISIU` | Gallan Goodiyaan | `120.0` | `120.0 -> 120.0` | `0.92 -> 0.57` | `4/4 (0.62)` | `1 -> 19` | `0 -> 0` | `audio_validated` | `500 / 3150 ms` |
| `651huO7TOWI` | Sauda Khara Khara | `87.0` | `142.9 -> 142.9` | `0.92 -> 0.47` | `4/4 (0.70)` | `0 -> 17` | `0 -> 1` | `predicted` | `50 / 50 ms` |
| `WuiGp0y_pSo` | Soulmate | `99.7` | `99.8 -> 99.8` | `0.92 -> 0.61` | `4/4 (0.59)` | `3 -> 11` | `0 -> 1` | `verified_bar_structure` | `1950 / 4200 ms` |
| `NbyHNASFi6U` | Blue Eyes | `123.2` | `124.9 -> 124.9` | `0.92 -> 0.92` | `4/4 (0.66)` | `3 -> 15` | `0 -> 1` | `verified_bar_structure` | `50 / 1700 ms` |

**Key Analysis Improvements Verified:**
- **Downbeat Saturation Eliminated:** Previously `18/18` tracks returned `downbeat_confidence = 0.92`. After multi-bar beat-phase histogram folding, confidence spans `0.31–0.92` honestly (`15/18` no longer falsely report `0.92`).
- **Sub-Bass Vocal Masking Fixed:** Previously `5/18` tracks (`Mauja Hi Mauja`, `Kala Chashma`, `Khuda Jaane`, `Baazigar`, `Sauda Khara Khara`) reported **`0`** vocal phrases and `17/18` reported **`0`** chorus phrases. After normalizing `vocal_band_ratio` against non-sub-bass spectrum, **18/18** report `10–32` vocal phrases and **12/18** identify `1–10` chorus phrases.
- **Baazigar Intro Transient Drop Fixed:** `main_drop_ms` moved from opening `211 ms` transient to its real `13,666 ms` beat entry.
- **Meter Protection:** `Baazigar` (`0.96`), `Channa Mereya` (`0.51`), `G.O.A.T.` (`0.68`), and `Kala Chashma` (`0.69`) stabilized on `4/4`. *(Remaining edge case: `Mercy` still scores `3/4` at `0.62` due to dotted hip-hop vocal/clap syncopation; `Kohinoor` retains `184.3 BPM` `4/3` harmonic over `138.2` while remaining honestly gated in `predicted` tier).*

---

## 6. 20-Scenario Transition Matrix, Level Sweep, 14 Moods & 6 Sequences

### A. 20-Scenario Matrix + Level 1–4 Sweep (Before vs After Fixes)

| Scenario | Tech (Before) | Tech (After) | BPM Rel (B->A) | Rate (B->A) | Cue Out (B->A) | Cue In (B->A) | Conf (B->A) | Vocal Handover |
|---|---|---|---|---|---|---|---|---|
| `S01_close_bpm_compat_key` | `filter_sweep_drop` | `filter_sweep_drop` | `no_bm -> no_bm` | `1.000 -> 1.000` | `126.8 -> 155.1` | `14.4 -> 21.8` | `0.84 -> 0.58` | `rap_to_melodic` |
| `S02_close_bpm_clash_key` | `safe_quick_cut` | `safe_quick_cut` | `direct -> direct` | `1.056 -> 1.056` | `124.2 -> 139.5` | `16.0 -> 16.0` | `0.78 -> 0.78` | `competing_lead_vocals` |
| `S03_large_bpm_diff` | `filter_sweep_drop` | **`safe_quick_cut`** | `no_bm -> no_bm` | `1.000 -> 1.000` | `107.8 -> 143.5` | `11.8 -> 11.7` | `0.85 -> 0.74` | `rap_to_melodic` |
| `S04_half_double_bpm` | `timed_bass_swap` | `timed_bass_swap` | `half_time -> half_time` | `0.945 -> 0.945` | `115.4 -> 172.9` | `22.2 -> 0.2` | `0.79 -> 0.68` | `competing_lead_vocals` |
| `S05_missing_bpm` | `safe_quick_cut` | `safe_quick_cut` | `no_bm -> no_bm` | `1.000 -> 1.000` | `123.4 -> 138.7` | `3.5 -> 18.0` | `0.48 -> 0.48` | `rap_to_melodic` |
| `S06_predicted_beatgrid_tier` | `echo_out_blend` | `echo_out_blend` | `3/4 -> no_bm` | `1.000 -> 1.000` | `115.0 -> 125.3` | `0.3 -> 0.2` | **`0.84 -> 0.48`** | `competing_lead_vocals` |
| `S07_weak_downbeat` | `filter_sweep_drop` | `timed_bass_swap` | `direct -> direct` | `0.950 -> 0.938` | `172.8 -> 120.9` | `16.0 -> 16.0` | `0.79 -> 0.69` | `call_and_response` |
| `S08_vocal_to_vocal` | `filter_sweep_drop` | **`safe_quick_cut`** | `no_bm -> no_bm` | `1.000 -> 1.000` | `119.9 -> 173.8` | `38.6 -> 38.6` | `0.77 -> 0.66` | `rap_to_melodic` |
| `S09_vocal_to_sparse_intro` | `filter_sweep_drop` | `safe_quick_cut` | `no_bm -> no_bm` | `1.000 -> 1.000` | `112.5 -> 112.5` | `3.5 -> 18.0` | `0.88 -> 0.78` | `rap_to_melodic` |
| `S10_sparse_to_vocal` | `echo_out_blend` | `echo_out_blend` | `3/4 -> 3/4` | `1.000 -> 1.000` | `126.8 -> 155.1` | `0.7 -> 0.7` | `0.77 -> 0.66` | `competing_lead_vocals` |
| `S11_phrase_aligned_L1` | `eq3_handover` | `eq3_handover` | `no_bm -> no_bm` | `1.000 -> 1.000` | `125.7 -> 143.5` | `0.0 -> 0.0` | `0.80 -> 0.70` | `rap_to_melodic` |
| `S12_emergency_short_runway` | `safe_quick_cut` | `safe_quick_cut` | `no_bm -> no_bm` | `1.000 -> 1.000` | `165.8 -> 165.8` | **`156.6 -> 21.1`** | `0.74 -> 0.45` | `competing_lead_vocals` |
| `S13_high_to_high` | `echo_out_blend` | **`filtered_buildup_drop`** | `half_time -> half_time` | `0.945 -> 0.945` | `103.9 -> 172.9` | `0.1 -> 0.2` | `0.79 -> 0.68` | `competing_lead_vocals` |
| `S14_high_to_low` | `echo_out_blend` | `safe_quick_cut` | `3/4 -> no_bm` | `1.001 -> 1.000` | `121.3 -> 171.1` | `13.2 -> 12.9` | `0.80 -> 0.48` | `competing_lead_vocals` |
| `S15_low_to_high` | `safe_quick_cut` | `safe_quick_cut` | `no_bm -> no_bm` | `1.000 -> 1.000` | `117.3 -> 108.9` | `28.3 -> 27.9` | `0.75 -> 0.65` | `chorus_to_chorus` |
| `S16_breakdown_to_drop` | `echo_out_blend` | **`filtered_buildup_drop`** | `direct -> direct` | `1.091 -> 1.091` | `126.8 -> 155.1` | `46.5 -> 138.7` | `0.84 -> 0.84` | `competing_lead_vocals` |
| `S17_bass_swap` | `timed_bass_swap` | `timed_bass_swap` | `direct -> direct` | `0.964 -> 0.964` | `107.8 -> 143.5` | `51.9 -> 51.9` | `0.90 -> 0.80` | `rap_to_melodic` |
| `S18_quick_cut` | `safe_quick_cut` | `safe_quick_cut` | `no_bm -> no_bm` | `1.000 -> 1.000` | `252.6 -> 252.6` | `11.8 -> 11.7` | `0.85 -> 0.74` | `rap_to_melodic` |
| `S19_long_blend` | `echo_out_blend` | **`eq3_handover`** | `no_bm -> no_bm` | `1.000 -> 1.000` | `124.2 -> 139.5` | `51.9 -> 51.9` | `0.87 -> 0.87` | `competing_lead_vocals` |
| `S20_deliberate_vocal_spotlight` | `backspin_cut` | `safe_quick_cut` | `no_bm -> no_bm` | `1.000 -> 1.000` | `107.8 -> 173.8` | **`0.3 -> 13.7`** | `0.87 -> 0.76` | `rap_to_melodic` |
| `LVL_1_desigirl_to_mercy` | `eq3_handover` | `eq3_handover` | `no_bm -> no_bm` | `1.000 -> 1.000` | `126.8 -> 155.1` | `14.4 -> 0.2` | `0.74 -> 0.49` | `rap_to_melodic` |
| `LVL_2_desigirl_to_mercy` | `filter_sweep_drop` | `filter_sweep_drop` | `no_bm -> no_bm` | `1.000 -> 1.000` | `126.8 -> 155.1` | `14.4 -> 21.8` | `0.74 -> 0.49` | `rap_to_melodic` |
| `LVL_3_desigirl_to_mercy` | `echo_out_blend` | `echo_out_blend` | `no_bm -> no_bm` | `1.000 -> 1.000` | `126.8 -> 155.1` | `14.4 -> 0.2` | `0.74 -> 0.49` | `rap_to_melodic` |
| `LVL_4_desigirl_to_mercy` | `tempo_ramp_bridge` | `backspin_cut` | `ramp -> no_bm` | `1.137 -> 1.000` | `126.8 -> 155.1` | `14.4 -> 21.8` | `0.74 -> 0.49` | `rap_to_melodic` |

### B. 14 Moods & 6 Multi-Track Party Sequences
- **14 Moods (L3 on `Kala Chashma -> Badtameez Dil`):** Before fixes, `14/14` collapsed onto `echo_out_blend (4.48s)`. After fixes, vocal clash caps duration cleanly to **`2.50s` (`8 beats`)** across moods and differentiates `baraat` to **`filtered_buildup_drop (4.48s)`** with percussion clarity & high-pass vocal carve.
- **6 Party Sequences After Fixes:**
  - **`punjabi_tashan_l3_8step` (Fixed):** Before fixes, `Namo Namo`, `Soulmate`, and `Channa Mereya` leaked ahead of Punjabi hits; After fixes: `G.O.A.T. -> Kohinoor -> 3 Peg -> Sauda Khara Khara -> Baazigar -> Blue Eyes -> Gallan Goodiyaan -> Desi Girl` (**0 devotional/ballad leaks**).
  - **`desi_club_l2_8step` (Fixed):** Eliminated `Namo Namo` from club rotation.
  - **`baraat_l3_10step` / `cocktail_l4_6step` / `shaadi_l2_10step` / `limited_4track_recovery_6step`:** Executed cleanly without repeats, empty slots, or dead-air panics (note: on small fixed 10-track test pools where tracks run out near steps 7–10, lower-fit tracks such as `Namo Namo` appear only after primary party tracks are exhausted).

---

## 7. Automated Audio DSP & Vocal-Aware Evaluation (**`AUTOMATED ONLY` / `NOT LISTENED`**)

Rendered via `stage_f_dsp_audition.py` using `WebAudioEngine.ts` gain normalization (`computeBufferRmsGain`), 3-band EQ crossover, resonant sweep filter with bleed suppression, and crossfade laws across 13 real MP3 pairs:

**Mean Automated DSP Score:** **`0.9170` (Before) -> `0.9232` (After)** | **Clipped Samples:** `0` across all 13 | **Dead Silence Gaps:** `0 ms` across all 13.

| Scenario Clip | Tech (Before -> After) | DSP Score (B -> A) | Pre -> Post `dBFS` (Shift) Before | Pre -> Post `dBFS` (Shift) After | Overlap Sub Stack | Competing Vocals |
|---|---|---:|---|---|---:|---:|
| `S01_close_bpm_compat_key` | `filter_sweep_drop -> filter_sweep_drop` | `0.890 ->` **`0.948`** | `-11.3 -> -17.6` (**`-6.3 dB`**) | `-13.9 -> -17.4` (**`-3.5 dB`**) | `-31.1 dB` | `-25.8 dBFS` |
| `S03_large_bpm_diff` | `filter_sweep_drop -> safe_quick_cut` | `0.930 -> 0.930` | `-11.5 -> -15.9` (`-4.4 dB`) | `-17.4 -> -15.5` (`+1.9 dB`) | `-3.6 dB` | `-29.6 dBFS` |
| `S04_half_double_bpm` | `timed_bass_swap -> timed_bass_swap` | `0.905 -> 0.837` | `-9.9 -> -15.5` (`-5.6 dB`) | `-13.4 -> -23.2` (`-9.8 dB`) | `-7.1 dB` | `-55.3 dBFS` |
| `S06_predicted_beatgrid_tier` | `echo_out_blend -> echo_out_blend` | `0.959 -> 0.850` | `-10.9 -> -14.6` (`-3.7 dB`) | `-13.7 -> -27.4` (`-13.8 dB`) | `-3.7 dB` | `-36.1 dBFS` |
| `S08_vocal_to_vocal` | `filter_sweep_drop -> safe_quick_cut` | `0.970 -> 0.930` | `-14.9 -> -15.7` (`-0.7 dB`) | `-13.9 -> -14.6` (`-0.7 dB`) | `-2.6 dB` | `-19.7 dBFS` |
| `S09_vocal_to_sparse_intro` | `filter_sweep_drop -> safe_quick_cut` | `0.930 -> 0.930` | `-11.4 -> -15.8` (`-4.4 dB`) | `-13.9 -> -14.3` (`-0.4 dB`) | `-6.3 dB` | `-40.5 dBFS` |
| `S12_emergency_short_runway` | `safe_quick_cut -> safe_quick_cut` | `0.843 ->` **`0.886`** | `-9.8 -> -17.0` (**`-7.2 dB`**) | `-11.4 -> -14.6` (**`-3.2 dB`**) | `-12.2 dB` | `-29.9 dBFS` |
| `S14_high_to_low` | `echo_out_blend -> safe_quick_cut` | `0.983 -> 0.871` | `-17.7 -> -20.0` (`-2.3 dB`) | `-15.4 -> -20.8` (`-5.3 dB`) | `-4.7 dB` | `-27.8 dBFS` |
| `S16_breakdown_to_drop` | `echo_out_blend -> filtered_buildup_drop` | `0.935 ->` **`0.970`** | `-11.3 -> -15.4` (`-4.2 dB`) | `-13.9 -> -13.8` (**`+0.1 dB`**) | `-31.4 dB` | `-25.5 dBFS` |
| `S17_bass_swap` | `timed_bass_swap -> timed_bass_swap` | `0.916 ->` **`0.983`** | `-11.5 -> -16.6` (`-5.1 dB`) | `-17.4 -> -15.9` (**`+1.5 dB`**) | `+1.8 dB` | `-28.9 dBFS` |
| `S18_quick_cut` | `safe_quick_cut -> safe_quick_cut` | `0.953 -> 0.953` | `-14.8 -> -16.4` (`-1.6 dB`) | `-16.5 -> -15.5` (`+1.0 dB`) | `-5.7 dB` | `-37.6 dBFS` |
| `S19_long_blend` | `echo_out_blend -> eq3_handover` | `0.870 ->` **`0.983`** | `-8.6 -> -16.6` (**`-8.0 dB`**) | `-15.0 -> -16.6` (**`-1.6 dB`**) | `-3.0 dB` | `-32.5 dBFS` |
| `S20_deliberate_vocal_spotlight` | `backspin_cut -> safe_quick_cut` | `0.837 ->` **`0.930`** | `-13.1 -> -25.3` (**`-12.1 dB`**) | `-13.9 -> -15.6` (**`-1.7 dB`**) | `-2.5 dB` | `-24.1 dBFS` |

---

## 8. Mandatory Decision-vs-Execution Defect Classification

| Defect Observed | Primary Root Category | Concrete Evidence & Root Cause | Fix Applied |
|---|---|---|---|
| Downbeat confidence saturated at `0.92` on `18/18` MP3s | **1. Musical Analysis** | `bpm_detector::detect_downbeat` checked only opening 2s spike without multi-bar phase folding. | Replaced with 16-bar beat-phase histogram folding (`env`, `phase_means`, `bar_means`). |
| `vocPh = 0` on heavy-bass tracks; `chrPh = 0` on `17/18` tracks; `Baazigar` `main_drop_ms = 211ms` | **1. Musical Analysis** | `phrase_detector` divided vocal RMS by total energy dominated by sub-bass; `main_drop_ms` locked onto `0.2s` opening transient. | Normalized vocal band ratio against non-sub-bass spectrum; guarded `main_drop_ms >= 2500ms`. |
| `Namo Namo` / `Khuda Jaane` leaked into `baraat` / `punjabi_tashan` / `desi_club` | **2. Track Selection** | `selector.rs` weighted Camelot key (`25pt`) > genre (`8pt`) with saturated DB energies. | Raised genre fit (`8 -> 13pt`, `norm 120`) + added devotional/romantic guards for energetic moods. |
| `S06` predicted tier reported `plan_conf = 0.84`; `S12` cued into `156.6s` silence tail; `S19` L1 leaked `echo_out_blend`; `S03` L2 ran disparate `filter_sweep_drop` | **3. Transition Decision** | Predicted tier confidence uncapped; incoming `trailing_silence_ms` ignored; ballad upgrade bypassed DJ level limits; L2 sweep lacked tempo-delta check. | Capped `predicted` confidence `<= 0.44`; subtracted `in_trailing_silence_sec` in tail guard; enforced L1/L2/L3 caps (`L1 -> eq3`, `L2 -> filter`, `L3+ -> echo`); synced TS planner parity. |
| `-6.3` to `-12.2 dB` post-transition volume drops & `filter_sweep_drop` bleed | **4. Transition Execution** | `WebAudioEngine::computeBufferRmsGain` normalized off `[cueIn..cueIn+8s]` quiet intros (`g=1.4x` vs loud drop `0.54x`); `filter_sweep_drop` bled mids at `0.35`. | Anchored `computeBufferRmsGain` to body RMS (`0.75 * body + 0.25 * entry`, floor `0.75`); suppressed `filter_sweep_drop` bleed across disparate/vocal transitions. |
| Broadband RMS flagged human DJ vocal breakdowns (`Q8Kaq22QjGY` @ `298.5s`) as loudness failures | **5. Audio-Quality Measurement** | Total dBFS drop happens naturally when sub-bass cuts for a solo vocal spotlight. | Added `is_vocal_spotlight` sub-cut exception (`sub <= -26 dB`, vocal active) in `stage_f_dsp_audition.py`. |

---

## 9. Surgical Fixes & Targeted Regression Tests Verified

- [`bpm_detector.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/analysis/bpm_detector.rs): Fixed 4/3 triplet rejection (`>168 BPM`), non-variable outlier clamping, 16-bar downbeat folding, 2-bar `autocorr(8)` 4/4 meter protection. Tests: `downbeat_confidence_does_not_saturate_on_flat_bars`, `detect_meter_protects_syncopated_4_4_using_two_bar_periodicity`.
- [`phrase_detector.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/analysis/phrase_detector.rs): Non-sub-bass vocal normalization & `main_drop_ms >= 2.5s` transient skip. Test: `vocal_band_ratio_preserves_mid_vocals_under_heavy_sub_bass_and_ignores_opening_tick_drop`.
- [`decision_engine.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/dj/decision_engine.rs) & [`TransitionDecisionEngine.ts`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src/audio/TransitionDecisionEngine.ts): `predicted` confidence cap `<= 0.44`, incoming trailing-silence tail guard, L2 disparate-tempo sweep guard, L1/L2/L3 ballad-drop capability bounds, high-energy quiet-intro (`< 0.48`) cue guard, L3 `baraat` mood differentiation. Tests: `stage_f_predicted_tier_cap_l1_boundary_disparate_filter_and_tail_guard`, updated L2/L3 assertions in `stage_f_silence_trimming_nobeatmatch_cap_energy_drop_and_bass_swap`, TS parity test in `TransitionDecisionEngine.emergency.test.ts`.
- [`selector.rs`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src-tauri/src/dj/selector.rs): Genre weight increase + `baraat`/`punjabi_tashan`/`desi_club` devotional/slow guards. Test: `baraat_and_punjabi_tashan_penalize_devotional_and_ballad_tracks`.
- [`WebAudioEngine.ts`](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src/audio/WebAudioEngine.ts): Body-anchored `computeBufferRmsGain` + `filter_sweep_drop` bleed suppression.

---

## 10. Final Automated Verification Counts

| Verification Command | Result | Scope & Notes |
|---|---:|---|
| `cargo test --release --lib --tests` | **`231 passed, 0 failed, 10 ignored`** | `lib.rs` (38), `main.rs` (38), `decision_intelligence_tests` (40), `engine_tests` (61), `firestore_catalogue_tests` (8), `heatmap_hook_fusion_tests` (28), `mood_recommendation_stress_tests` (11), `production_mood_recommendation_verification` (7); `10` ignored live-Firebase / real-audio `#[ignore]` integration tests. Exit `0`. |
| `cargo test --release --test stage_f_real_audio_audition stage_f_full_20_matrix_and_sequences -- --ignored --nocapture` | **`1 passed, 0 failed`** | Re-analyzed 18 cached MP3s from raw audio, planned 20 scenarios + L1–L4 + 14 moods + 6 sequences. Exit `0`. |
| `python stage_f_dsp_audition.py stage_f_after_raw.txt after stage_f_after_summary.json` | **`13/13` rendered & scored** | Rendered 13 WAV audition clips, verified `0` clipping, `0 ms` silence, mean score `0.9232`. Exit `0`. |
| `npm.cmd test` (`vitest run`, Node `v22.24.0`) | **`5/5` files, `45/45` passed** | `safeSvg` (8), `djPerformanceSignals` (4), `stylizedMaterial` (2), `MixLab` (18), `TransitionDecisionEngine.emergency` (13). Exit `0`. |
| `npx.cmd tsc --noEmit` (Node `v22.24.0`) | **Exit `0`** | Zero TypeScript errors. |

---

## 11. Audition Artifact Package (Excluded from Git)

- **Raw Logs & Summaries:** `C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/scratch/stage_f_{before,after}_{raw.txt,summary.json}`
- **Before WAV Clips (`13`):** `C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/stage_f_audition_clips/before/`
- **After WAV Clips (`13`):** `C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/stage_f_audition_clips/after/`

---

## 12. Remaining Known Limitations & Next Priorities

1. **Physical Ear Audition (`NOT LISTENED`):** Listen to paired Before/After WAVs (`S01`, `S12`, `S16`, `S17`, `S19`, `S20`) plus `S04` (`3 Peg -> G.O.A.T.`) and `S06` (`Kohinoor -> Baazigar`) to judge real musical feel in stereo speakers.
2. **Remaining Edge Cases Identified by Automated Audit:**
   - `S04` (`3 Peg -> G.O.A.T.`) and `S06` (`Kohinoor -> Baazigar` on `echo_out_blend`) still enter sparse/soft `[0.2s..4s]` openings when vocal-overlap penalties outweigh drop bonuses, causing `-9.8 dB` / `-13.8 dB` post-transition level shifts.
   - `Mercy` measures `3/4` (`0.62`), which triggers `NoBeatmatch` conservatively in `S01`; `Kohinoor` measures `184.3 BPM` (`4/3` harmonic) while honestly gated in `predicted` tier.
3. **Pure Instrumental & Acapella Coverage:** Add legally owned pure instrumental / acapella audio stems to the test fixtures (`NOT TESTABLE WITH AVAILABLE CATALOGUE` today).
4. **Stored Catalogue Hygiene:** Run a batch catalogue re-analysis (`overall_energy`, `beatgrid_validation_tier`, `phrase_markers`) on existing SQLite/Firestore entries so production rooms no longer inherit legacy `0.98` saturated energy scores.
