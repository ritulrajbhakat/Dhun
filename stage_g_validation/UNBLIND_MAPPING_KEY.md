# DHUN Stage G — Unblind Mapping Key & Technical Telemetry (OPEN ONLY AFTER LISTENING)

> **Warning:** Contains Before/After assignments and **`AUTOMATED ONLY`** DSP measurements.

## Blind A/B Pair Mapping (`blind_pairs/`)

| Pair | Scenario | A = | B = | Tech (Before -> After) | Cues Out/In After (s) | Conf (B->A) | DSP Score (B->A) | Pre->Post After (`dBFS`) | SHA-256 Prefix (`A` / `B`) |
|---|---|---|---|---|---|---|---|---|---|
| **Pair_01** | `S01_close_bpm_compat_key` | **`AFTER`** | **`BEFORE`** | `filter_sweep_drop` -> `filter_sweep_drop` | `155.05`s -> `21.75`s (2.2s) | `0.84` -> `0.58` | `0.890` -> `0.948` | `-13.9 -> -17.4` | `ae9506929d` / `d9168b8b34` |
| **Pair_02** | `S03_large_bpm_diff` | **`AFTER`** | **`BEFORE`** | `filter_sweep_drop` -> `safe_quick_cut` | `143.52`s -> `11.65`s (0.27s) | `0.85` -> `0.74` | `0.930` -> `0.930` | `-17.4 -> -15.5` | `46e32196ac` / `a8c1bde1a1` |
| **Pair_03** | `S04_half_double_bpm` | **`BEFORE`** | **`AFTER`** | `timed_bass_swap` -> `timed_bass_swap` | `172.9`s -> `0.22`s (2.88s) | `0.79` -> `0.68` | `0.905` -> `0.837` | `-13.4 -> -23.2` | `baf7bea403` / `cff9cb223a` |
| **Pair_04** | `S06_predicted_beatgrid_tier` | **`AFTER`** | **`BEFORE`** | `echo_out_blend` -> `echo_out_blend` | `125.3`s -> `0.21`s (2.2s) | `0.84` -> `0.48` | `0.959` -> `0.850` | `-13.7 -> -27.4` | `5cd27884de` / `54b4a497ce` |
| **Pair_05** | `S08_vocal_to_vocal` | **`AFTER`** | **`BEFORE`** | `filter_sweep_drop` -> `safe_quick_cut` | `173.8`s -> `38.6`s (0.2s) | `0.77` -> `0.66` | `0.970` -> `0.930` | `-13.9 -> -14.6` | `87b789fb22` / `1074441b09` |
| **Pair_06** | `S09_vocal_to_sparse_intro` | **`BEFORE`** | **`AFTER`** | `filter_sweep_drop` -> `safe_quick_cut` | `112.46`s -> `18.03`s (0.24s) | `0.88` -> `0.78` | `0.930` -> `0.930` | `-13.9 -> -14.3` | `1e5c855a01` / `a6f19fb9b5` |
| **Pair_07** | `S12_emergency_short_runway` | **`BEFORE`** | **`AFTER`** | `safe_quick_cut` -> `safe_quick_cut` | `165.75`s -> `21.12`s (0.21s) | `0.74` -> `0.45` | `0.843` -> `0.886` | `-11.4 -> -14.6` | `b3478d859b` / `eb12a133d4` |
| **Pair_08** | `S14_high_to_low` | **`BEFORE`** | **`AFTER`** | `echo_out_blend` -> `safe_quick_cut` | `171.08`s -> `12.87`s (0.2s) | `0.8` -> `0.48` | `0.983` -> `0.871` | `-15.4 -> -20.8` | `db2c73778d` / `d50652dad8` |
| **Pair_09** | `S16_breakdown_to_drop` | **`AFTER`** | **`BEFORE`** | `echo_out_blend` -> `filtered_buildup_drop` | `155.05`s -> `138.69`s (3.52s) | `0.84` -> `0.84` | `0.935` -> `0.970` | `-13.9 -> -13.8` | `908f55b6a6` / `013a211c5c` |
| **Pair_10** | `S17_bass_swap` | **`AFTER`** | **`BEFORE`** | `timed_bass_swap` -> `timed_bass_swap` | `143.52`s -> `51.86`s (4.48s) | `0.9` -> `0.8` | `0.916` -> `0.983` | `-17.4 -> -15.9` | `3954d1bb6a` / `a0ea82931c` |
| **Pair_11** | `S18_quick_cut` | **`BEFORE`** | **`AFTER`** | `safe_quick_cut` -> `safe_quick_cut` | `252.63`s -> `11.65`s (0.27s) | `0.85` -> `0.74` | `0.953` -> `0.953` | `-16.5 -> -15.5` | `342e7f70f2` / `9c1e0d1a7f` |
| **Pair_12** | `S19_long_blend` | **`BEFORE`** | **`AFTER`** | `echo_out_blend` -> `eq3_handover` | `139.54`s -> `51.86`s (2.2s) | `0.87` -> `0.87` | `0.870` -> `0.983` | `-15.0 -> -16.6` | `7a04f1c0f6` / `d5057010c2` |
| **Pair_13** | `S20_deliberate_vocal_spotlight` | **`AFTER`** | **`BEFORE`** | `backspin_cut` -> `safe_quick_cut` | `173.8`s -> `13.67`s (0.2s) | `0.87` -> `0.76` | `0.837` -> `0.930` | `-13.9 -> -15.6` | `8b7c2d8518` / `e28df2df7d` |

## Extended Context Clips (`extended_context/`)

| File | Scenario / Mood | Level / Mood | Technique & Cues | Beatgrid / Plan Conf | Auto DSP Score (`AUTOMATED ONLY`) | Pre -> Post (`dBFS`) | SHA-256 Prefix |
|---|---|---|---|---|---|---|---:|
| `extended_context/Ctx_01_S04_half_double_intro_focus.wav` | `S04_half_double_bpm` | L2 / `punjabi_tashan` | `timed_bass_swap` (`172.9`s -> `0.22`s, 2.88s) | `0.72` / `0.68` | `0.837` | `-13.4 -> -23.2` | `253337e052` |
| `extended_context/Ctx_02_S06_predicted_tier_soft_intro.wav` | `S06_predicted_beatgrid_tier` | L3 / `desi_club` | `echo_out_blend` (`125.3`s -> `0.21`s, 2.2s) | `0.44` / `0.48` | `0.850` | `-13.7 -> -27.4` | `6880f47c25` |
| `extended_context/Ctx_03_S01_desigirl_to_mercy_meter.wav` | `S01_close_bpm_compat_key` | L2 / `desi_club` | `filter_sweep_drop` (`155.05`s -> `21.75`s, 2.2s) | `0.74` / `0.58` | `0.948` | `-13.9 -> -17.4` | `a9bcc5096e` |
| `extended_context/Ctx_04_S12_emergency_tail_avoided.wav` | `S12_emergency_short_runway` | L1 / `house_party` | `safe_quick_cut` (`165.75`s -> `21.12`s, 0.21s) | `0.44` / `0.45` | `0.886` | `-11.4 -> -14.6` | `cb885795e6` |
| `extended_context/Ctx_05_LVL4_backspin_cut.wav` | `LVL_4_desigirl_to_mercy` | L4 / `desi_club` | `backspin_cut` (`155.05`s -> `21.75`s, 0.88s) | `0.74` / `0.49` | `0.951` | `-13.9 -> -17.3` | `d55b37749b` |
| `extended_context/Ctx_06_S07_sangeet_weak_db.wav` | `S07_weak_downbeat` | L2 / `sangeet` | `timed_bass_swap` (`120.92`s -> `16.03`s, 4.32s) | `0.74` / `0.69` | `0.983` | `-13.8 -> -14.5` | `5cf2c70a84` |
| `extended_context/Ctx_07_S10_mehendi_calm_to_vocal.wav` | `S10_sparse_to_vocal` | L3 / `mehendi` | `echo_out_blend` (`155.05`s -> `0.7`s, 2.5s) | `0.69` / `0.66` | `0.850` | `-13.9 -> -22.2` | `4be13567c5` |
| `extended_context/Ctx_08_S15_sangeet_low_to_high.wav` | `S15_low_to_high` | L3 / `sangeet` | `safe_quick_cut` (`108.93`s -> `27.88`s, 0.26s) | `0.67` / `0.65` | `0.924` | `-12.9 -> -15.7` | `a4fab307bb` |
| `extended_context/Ctx_09_MOOD_haldi.wav` | `MOOD_haldi` | L3 / `haldi` | `echo_out_blend` (`143.52`s -> `51.86`s, 2.5s) | `0.77` / `0.7` | `0.930` | `-17.4 -> -16.6` | `52c211c266` |
| `extended_context/Ctx_10_MOOD_garba.wav` | `MOOD_garba` | L3 / `garba` | `echo_out_blend` (`143.52`s -> `51.86`s, 2.5s) | `0.77` / `0.7` | `0.930` | `-17.4 -> -16.6` | `52c211c266` |
| `extended_context/Ctx_11_MOOD_dandiya.wav` | `MOOD_dandiya` | L3 / `dandiya` | `echo_out_blend` (`143.52`s -> `51.86`s, 2.5s) | `0.77` / `0.7` | `0.930` | `-17.4 -> -16.6` | `52c211c266` |
| `extended_context/Ctx_12_MOOD_retro_bollywood.wav` | `MOOD_retro_bollywood` | L3 / `retro_bollywood` | `echo_out_blend` (`143.52`s -> `51.86`s, 2.5s) | `0.77` / `0.7` | `0.930` | `-17.4 -> -16.6` | `52c211c266` |
| `extended_context/Ctx_13_MOOD_festival_mode.wav` | `MOOD_festival_mode` | L3 / `festival_mode` | `echo_out_blend` (`143.52`s -> `51.86`s, 2.5s) | `0.77` / `0.7` | `0.930` | `-17.4 -> -16.6` | `52c211c266` |
| `extended_context/Ctx_14_MOOD_international_party.wav` | `MOOD_international_party` | L3 / `international_party` | `echo_out_blend` (`143.52`s -> `51.86`s, 2.5s) | `0.77` / `0.7` | `0.930` | `-17.4 -> -16.6` | `52c211c266` |
