# Artist Asset Brief — DJ DHUN Stylized 3D GLB Handoff

## 1. Visual Targets (All Views Must Match)
- **Original Identity Sheet:** `media_1798214104226_1c4138c6.jpg` (`CHARACTER REFERENCE SHEET: DJ DHUN`)
- **Approved 3D Stylized Lookdev Turnaround:** `dj_dhun_3d_turnaround_concept_1798226306197.jpg`
  - **Required Corrections on Turnaround:** No center-back shirt buttons on `REAR VIEW`; keep the **crimson wristband strictly on the right wrist** and **dark fitness tracker on the left wrist**; include the matte left chest headphone cord consistently across all front/3-4 angles.
- **Approved 6-State Expression & Blendshape Sheet:** `dj_dhun_3d_expressions_concept_1798226341091.jpg`
- **Unified Stage Context:** `dj_dhun_mobile_stage_3d_concept_1798226335641.jpg` & `media_1798210922370_8df063a8.jpg`

---

## 2. Scale, Hierarchy & Naming Contract
- **Format:** Binary glTF 2.0 (`.glb`), `Y-up`, meters (`1 unit = 1m`).
- **World Placement:** Character stands centered at **`Spine (0, 0.88, -0.34)`**, waist-up only (`cut off cleanly below y ≈ 0.74m` behind booth; do not model lower legs/shoes).
- **Required Bone Names (`glbDjLoader.ts`):**
  - Core: `Spine` → `Chest` → `Neck` → `Head` (optional `Eye_L`, `Eye_R` aim bones)
  - Optional Shoulders (recommended): `Clavicle_R`, `Clavicle_L`
  - Right Arm: `Shoulder_R` → `Forearm_R` → `Hand_R`
  - Left Arm: `Shoulder_L` → `Forearm_L` → `Hand_L`
  - 5-Finger Chains (`1` or `3` phalanges):
    - `Thumb_R_01..03`, `Index_R_01..03`, `Middle_R_01..03`, `Ring_R_01..03`, `Pinky_R_01..03`
    - `Thumb_L_01..03`, `Index_L_01..03`, `Middle_L_01..03`, `Ring_L_01..03`, `Pinky_L_01..03`
    - *(Single-bone names `Thumb_R..Pinky_L` are also supported as fallback.)*
- **Required Blendshape Names (`morphTargetDictionary` on Head Mesh):**
  - `blink_L`, `blink_R`, `smile_wide`, `mouth_open`, `brow_lift` (optional `brow_focus`)

---

## 3. Budget & Local Validation
- **Total File Size:** `<= 4.5 MB` (target `1.8 – 3.5 MB`)
- **Total Triangles:** `<= 28,000` tris (`32,000` ceiling)
- **Material Slots:** `<= 7` (`Face_Skin`, `Eyes_Teeth`, `Hair`, `Shirt`, `Body_Arms_Skin`, `Accessories`)
  - Include `Skin` in skin material names (`e.g. DJ_Skin_Head`, `DJ_Skin_Arms`) so DHUN's runtime stylized shader automatically enables warm dermal edge wrap.
  - Keep **bare V-neck chest skin** in a Skin UV/material slot, strictly separated from the Camp Shirt fabric normal map.
- **Validation Command:**
  ```bash
  node scripts/validate_dj_glb.mjs public/assets/dj_dhun_artist.glb
  ```
- **Live Browser Preview Override:** Drop file into `public/assets/dj_dhun_artist.glb` and preview non-destructively at `http://localhost:5173/?djGlb=/assets/dj_dhun_artist.glb` while keeping `public/assets/dj_dhun_stylized.glb` preserved.
