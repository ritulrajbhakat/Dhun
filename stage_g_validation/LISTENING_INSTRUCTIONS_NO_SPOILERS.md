# DHUN Stage G — Blind Human Listening Pack & Scorecard (No Spoilers)

**Status:** `NOT LISTENED` (Awaiting human listener evaluation)
**Normalization Policy:** Zero extra loudness normalization was applied to these clips so real gain staging, drops, or jumps are completely audible as executed.

## Step 1 — Calibrate With Human DJ Reference Excerpts (`human_ref_clips/`)
Listen first to these unmodified excerpts from a real Human DJ Bollywood/Punjabi performance mashup (`Q8Kaq22QjGY` — *Party Mashup - DJ Praveen - Nonie*):
- `human_ref_clips/HumanRef_01_t44s_phrase_lock.wav` — 44.0s transition (111.1->111.1 BPM): phrase-locked continuity, <=0.5 dB loudness shift
- `human_ref_clips/HumanRef_02_t298s_vocal_spotlight.wav` — 298.5s transition (111.1->130.4 BPM): intentional sub-bass cut -> solo vocal spotlight
- `human_ref_clips/HumanRef_03_t318s_breakdown_to_drop.wav` — 318.5s transition (111.1->111.1 BPM): breakdown-to-drop smash

## Step 2 — Listening Rubric (Score `1` = Poor/Unusable .. `5` = Pro Club DJ Standard)

| Criterion | Question to Ask |
|---|---|
| **1. Beat alignment** | Are kicks and rhythmic elements perceptually aligned? |
| **2. Phrase alignment** | Does the transition respect musical phrases and section boundaries? |
| **3. Bass handover** | Is the low-frequency handover clean and controlled? |
| **4. Vocal compatibility** | Are vocals intelligible, complementary, and free from awkward clashes? |
| **5. Loudness continuity** | Does perceived loudness remain consistent without sudden drops or jumps? |
| **6. Transition naturalness** | Does the mix sound intentional rather than mechanically assembled? |
| **7. Energy progression** | Does the transition support the intended party energy? |
| **8. Mood suitability** | Does the transition fit the selected mood and party context? |
| **9. Technique suitability** | Is the chosen transition technique musically appropriate? |
| **10. Overall DJ quality** | Would an experienced DJ consider the transition acceptable? |

## Step 3 — Blind A/B Pairs (`blind_pairs/` — `Pair_01` to `Pair_13`)
Listen to **A** and **B** for each pair without opening `UNBLIND_MAPPING_KEY.md`. Record your 1–5 scores and short comments for each.

| Pair | Clips | Outgoing -> Incoming | Level / Mood | Focus Prompt | Your Winner (`A` / `B` / `Tie` / `Both Fail`) & 1–5 Scores / Comments |
|---|---|---|---|---|---|
| **Pair_01** (`S01_close_bpm_compat_key`) | `blind_pairs/Pair_01_A.wav` vs `blind_pairs/Pair_01_B.wav` | **Desi Girl** (Shankar Mahadevan, Sunidhi Chauhan, Vishal Dadlani) -> **Mercy** (Badshah) | L2 / `desi_club` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_02** (`S03_large_bpm_diff`) | `blind_pairs/Pair_02_A.wav` vs `blind_pairs/Pair_02_B.wav` | **Kala Chashma** (Amar Arshi, Badshah, Neha Kakkar) -> **3 Peg** (Sharry Mann, Mista Baaz) | L2 / `shaadi` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_03** (`S04_half_double_bpm`) | `blind_pairs/Pair_03_A.wav` vs `blind_pairs/Pair_03_B.wav` | **3 Peg** (Sharry Mann, Mista Baaz) -> **G.O.A.T.** (Diljit Dosanjh) | L2 / `punjabi_tashan` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_04** (`S06_predicted_beatgrid_tier`) | `blind_pairs/Pair_04_A.wav` vs `blind_pairs/Pair_04_B.wav` | **Kohinoor** (DIVINE) -> **Baazigar** (DIVINE, Armani White) | L3 / `desi_club` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_05** (`S08_vocal_to_vocal`) | `blind_pairs/Pair_05_A.wav` vs `blind_pairs/Pair_05_B.wav` | **Channa Mereya** (Arijit Singh, Pritam) -> **Soulmate** (Badshah, Arijit Singh) | L2 / `cocktail_night` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_06** (`S09_vocal_to_sparse_intro`) | `blind_pairs/Pair_06_A.wav` vs `blind_pairs/Pair_06_B.wav` | **Gallan Goodiyaan** (Yashita Sharma, Manish Kumar Tipu, Farhan Akhtar, Shankar Mahadevan, Sukhwinder Singh) -> **Kala Chashma** (Amar Arshi, Badshah, Neha Kakkar) | L2 / `shaadi` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_07** (`S12_emergency_short_runway`) | `blind_pairs/Pair_07_A.wav` vs `blind_pairs/Pair_07_B.wav` | **Mercy** (Badshah) -> **Kohinoor** (DIVINE) | L1 / `house_party` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_08** (`S14_high_to_low`) | `blind_pairs/Pair_08_A.wav` vs `blind_pairs/Pair_08_B.wav` | **Sauda Khara Khara** (Diljit Dosanjh, Sukhbir, Dhvani Bhanushali) -> **Khuda Jaane** (KK, Shilpa Rao) | L3 / `cocktail_night` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_09** (`S16_breakdown_to_drop`) | `blind_pairs/Pair_09_A.wav` vs `blind_pairs/Pair_09_B.wav` | **Desi Girl** (Shankar Mahadevan, Sunidhi Chauhan, Vishal Dadlani) -> **Blue Eyes** (Yo Yo Honey Singh) | L3 / `festival_mainstage` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_10** (`S17_bass_swap`) | `blind_pairs/Pair_10_A.wav` vs `blind_pairs/Pair_10_B.wav` | **Kala Chashma** (Amar Arshi, Badshah, Neha Kakkar) -> **Badtameez Dil** (Benny Dayal, Shefali Alvares, Pritam) | L2 / `desi_club` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_11** (`S18_quick_cut`) | `blind_pairs/Pair_11_A.wav` vs `blind_pairs/Pair_11_B.wav` | **Kala Chashma** (Amar Arshi, Badshah, Neha Kakkar) -> **3 Peg** (Sharry Mann, Mista Baaz) | L1 / `baraat` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_12** (`S19_long_blend`) | `blind_pairs/Pair_12_A.wav` vs `blind_pairs/Pair_12_B.wav` | **Blue Eyes** (Yo Yo Honey Singh) -> **Badtameez Dil** (Benny Dayal, Shefali Alvares, Pritam) | L1 / `cocktail_night` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |
| **Pair_13** (`S20_deliberate_vocal_spotlight`) | `blind_pairs/Pair_13_A.wav` vs `blind_pairs/Pair_13_B.wav` | **Channa Mereya** (Arijit Singh, Pritam) -> **Baazigar** (DIVINE, Armani White) | L4 / `punjabi_tashan` | Focus on timing, bass/vocal clash, and level drop/jump. | `[PENDING HUMAN LISTENING]` |

## Step 4 — Extended 24–30s Context & Full Level/Mood Clips (`extended_context/`)
These clips include **`12s` before and `12s` after** the transition so you can judge full intro/drop context, all 4 DJ Levels, and all 14 moods.

| Clip ID | Outgoing -> Incoming | Level / Mood | Context & Edge-Case Note | Your 1–5 Scores & Comments |
|---|---|---|---|---|
| `extended_context/Ctx_01_S04_half_double_intro_focus.wav` | **3 Peg** -> **G.O.A.T.** | L2 / `punjabi_tashan` | Priority edge case: 3 Peg -> G.O.A.T. 0.22s quiet ambient intro entry vs full beat drop at ~22s | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_02_S06_predicted_tier_soft_intro.wav` | **Kohinoor** -> **Baazigar** | L3 / `desi_club` | Priority edge case: Kohinoor (predicted 184.3 BPM) -> Baazigar 0.21s soft intro before 8.5s drop | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_03_S01_desigirl_to_mercy_meter.wav` | **Desi Girl** -> **Mercy** | L2 / `desi_club` | Priority edge case: Desi Girl (4/4 136.4) -> Mercy (detected 3/4 at 135.1 / true ~90.1 BPM bounce) | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_04_S12_emergency_tail_avoided.wav` | **Mercy** -> **Kohinoor** | L1 / `house_party` | Priority edge case: Mercy -> Kohinoor avoiding 9.1s dead trailing silence tail | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_05_LVL4_backspin_cut.wav` | **Desi Girl** -> **Mercy** | L4 / `desi_club` | Coverage gap fill: Level 4 Creative Tools vinyl backspin_cut (Desi Girl -> Mercy, desi_club) | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_06_S07_sangeet_weak_db.wav` | **Badtameez Dil** -> **Gallan Goodiyaan** | L2 / `sangeet` | Coverage gap fill: Sangeet mood Level 2 timed_bass_swap under weak downbeat | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_07_S10_mehendi_calm_to_vocal.wav` | **Desi Girl** -> **Channa Mereya** | L3 / `mehendi` | Coverage gap fill: Mehendi mood Level 3 echo_out_blend (calm sparse groove -> vocal) | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_08_S15_sangeet_low_to_high.wav` | **Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)** -> **Mauja Hi Mauja** | L3 / `sangeet` | Coverage gap fill: Calm/medium-to-high climb (Rick -> Mauja Hi Mauja) | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_09_MOOD_haldi.wav` | **Kala Chashma** -> **Badtameez Dil** | L3 / `haldi` | Mood coverage (Kala Chashma -> Badtameez Dil, L3, haldi) | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_10_MOOD_garba.wav` | **Kala Chashma** -> **Badtameez Dil** | L3 / `garba` | Mood coverage (Kala Chashma -> Badtameez Dil, L3, garba) | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_11_MOOD_dandiya.wav` | **Kala Chashma** -> **Badtameez Dil** | L3 / `dandiya` | Mood coverage (Kala Chashma -> Badtameez Dil, L3, dandiya) | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_12_MOOD_retro_bollywood.wav` | **Kala Chashma** -> **Badtameez Dil** | L3 / `retro_bollywood` | Mood coverage (Kala Chashma -> Badtameez Dil, L3, retro_bollywood) | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_13_MOOD_festival_mode.wav` | **Kala Chashma** -> **Badtameez Dil** | L3 / `festival_mode` | Mood coverage (Kala Chashma -> Badtameez Dil, L3, festival_mode) | `[PENDING HUMAN LISTENING]` |
| `extended_context/Ctx_14_MOOD_international_party.wav` | **Kala Chashma** -> **Badtameez Dil** | L3 / `international_party` | Mood coverage (Kala Chashma -> Badtameez Dil, L3, international_party) | `[PENDING HUMAN LISTENING]` |
