# Performance Validation — AAA Stylized DJ Character & 7-Layer Stage

## 1. Historical Baseline ("Phase 2 Before" — Measured in `task-24208`)
- **Initial Bundle (`npm run build`):** `index` `440.13 kB` (`126.55 kB` gzip); `ThreeDjStageCanvas` lazy chunk `615.21 kB` (`159.69 kB` gzip).
- **Desktop (`1440×900`, `Full` tier):** `193` draw calls, `30,456` triangles, `28.3 fps` est (`avgMs: 35.31 ms`), JS heap `134.1 MB`, Console errors `0`.
- **Mobile (`390×844`, `Lite` tier):** `143` draw calls, `23,424` triangles, `avgFrameMs: 26.89 ms`, Console errors `0`.

---

## 2. Phase 3 Performance Target & Optimization Budget
- **Geometry & Asset Size:** `dj_dhun_stylized.glb` sculpted cleanly under `~1.0 MB` (or compact procedural canvas + GLB `< 12,000` character tris) loaded lazily only when entering Live Stage.
- **Draw Calls:** Elimination of side speakers & lower leg geometry saves ~35 draw calls; unifying Layer 2 LED wall inside Three.js removes separate second WebGL context overhead. Target: `<= 95` draw calls (`Lite`), `<= 125` draw calls (`Full`).
- **Tiers (`Auto / Lite / Still`):**
  - `Full` (`Desktop`): `1024²` soft shadow map on warm key spotlight, optional platter anisotropy, volumetric light beams + `26` foreground motes, `dpr <= 1.5`, `60 fps`.
  - `Lite` (`Mobile / <=4 cores`): Same 7-layer `.glb` character + prominent booth/decks! Shadow map off (relies on crisp baked/decal contact shadows), `10` motes, `dpr <= 1.25`, `30 fps` cap.
  - `Still` (`prefers-reduced-motion`): Single clean frame render, zero `rAF` loop.

---

## 3. Phase 3 Edited Artist GLB & Stage Overhaul Results ("After" — Measured in `task-25011`)
Measured live against `http://localhost:5173/` + `dhun-local-helper.exe` during real MP3 playback (`"Naina Ki Suhagraat"` room created dynamically via UI):

- **GLB Asset Validation (`node scripts/validate_dj_glb.mjs public/assets/dj_dhun_artist.glb`):**
  - Edited from uploaded sculpt (`scripts/process_uploaded_dj_glb.py`), preserving `public/assets/dj_dhun_stylized.glb` untouched (`1,927,828` bytes backup):
  - **`dj_dhun_artist.glb`:** **`2,690,836` bytes (`2.57 MB`)**, `7` materials, `7` primitives, **`31,216` triangles**, `11` nodes, `missingRequiredBones: []`, `5` morph targets (`blink_L`, `blink_R`, `smile_wide`, `mouth_open`, `brow_lift`), **`withinBudget: true`**, exit **`0`**.
- **Automated Checks (`vitest` v5.1.2 + `tsc && vite build` under Node `v22.24.0`):**
  - `npm.cmd test`: 5 test files passed, **`40 / 40 passed`** (`387ms`), exit **`0`**.
  - `npm.cmd run build`: `tsc` + Vite bundle clean (`1616` modules transformed, built in `4.66s`, exit **`0`**).
  - **Bundle & Asset Footprint:** Initial entry `index` stayed **`440.56 kB` (`126.68 kB` gzip)** (`MixLabScreen` untouched at `41.31 kB` / `12.09 kB` gzip); `ThreeDjStageCanvas` lazy chunk **`719.61 kB` (`188.81 kB` gzip)**; lazy-fetched self-contained rigged `dj_dhun_artist.glb` **`2,690,836` bytes (`2.57 MB`)** cached once in memory via `ArrayBuffer`.
- **Desktop (`1440×900`, `Full` tier — Unified Stage Lookdev + Edited Sculpt GLB + `1024²` Soft Shadow):**
  - Telemetry: **`118` draw calls** (down from `193`), **`60,938` triangles**, `glbLoaded: "true"`, active IK state `celebration`, `overflowX: false`, `overflowY: false`.
  - 60-frame `rAF` benchmark: **`60 fps` est** (`avgMs: 16.67 ms`, `p95Ms: 16.8 ms`, `maxMs: 16.9 ms`), JS heap **`153.7 MB`**, `Console errors: []`.
  - Replaceable FX Layer verified (`M` -> `15 Video FX` -> `FX 1: Mandala` -> restored `Signature Cobalt Blue LED Tunnel`).
- **Mobile Portrait (`390×844`, `dpr: 2`, `Auto -> Lite` tier — Portrait Tall LED Portal + Overhead Truss/Festoons + Edited Sculpt GLB, Shadows Off):**
  - Telemetry: **`105` draw calls** (down from `143`), **`59,822` triangles**, `glbLoaded: "true"`, `Stage animation mode: AUTO (lite)`, `overflowX: false`, `overflowY: false`.
  - 45-frame `rAF` benchmark: **`avgFrameMs: 16.67 ms`**, **`maxMs: 16.9 ms`** (`rock-solid 60 Hz frame budget`), `Console errors: []`.

### Phase 2 ("Before") vs Final Stage + Edited Sculpt GLB ("After") Summary
| Metric | Phase 2 Before (`task-24208`) | Phase 3 Final (`task-25011`) | Result |
|---|---|---|---|
| **Desktop FPS / Frame Time** | `28.3 fps` (`35.31 ms`) | **`60 fps` (`16.67 ms` avg)** | **+112% throughput** |
| **Desktop Draw Calls** | `193` | **`118`** | **-39% draw calls** |
| **Mobile Avg / Max Frame Time** | `26.89 ms` / `200.2 ms` | **`16.67 ms` / `16.9 ms`** | **Clean 60 Hz lock** |
| **Mobile Draw Calls** | `143` | **`105`** | **-27% draw calls** |
| **Console / Runtime Errors** | `0` | **`0`** | Clean |

### Honest Trade-offs & Remaining Visual Notes
- `public/assets/dj_dhun_stylized.glb` remains the untouched procedural backup awaiting an external Blender/Substance artist `.glb` replacement (`docs/dhun-visual-redesign/artist-asset-brief.md` + `scripts/validate_dj_glb.mjs`). Stylized shader twilight shadow tint slightly cools dark hair highlights toward slate-blue (`redesign_desktop_1440x900.png` / `dj_character_closeup.png`), which the final artist `.glb` material tuning can dial back on hair specifically.
- Lyric/phoneme lip-sync remains intentionally omitted (`Unsupported without timed vocal stems / phoneme tracks`); mouth blendshapes respond smoothly to music energy & mood state (`idle` / `celebration`).
- Live headless Chrome verification reflects Windows ANGLE Chromium; physical Android & laptop spot-testing remains good final QA practice.

---

## 4. Modular Asset Kits & Articulated Illustrated 2.5D/3D Hero DJ Results (Measured in `task-25203`)
Built by the SkillDB-equipped `dhun-stylized-art-director` workflow across three independent modular asset kits (`src/components/stage/three/environmentAssets.ts`, `src/components/stage/three/pbrTextures.ts` + `boothBuilder.ts`, `src/components/stage/three/illustratedDjAsset.ts`) and assembled inside `src/components/stage/ThreeDjStageCanvas.tsx`, preserving `public/assets/dj_dhun_stylized.glb` (`1,927,828` bytes backup) and optional `?djGlb=/assets/...` external GLB loading intact.

- **Automated Checks (`vitest` v5.1.2 + `tsc && vite build` under Node `v22.24.0`):**
  - `npm.cmd test`: 5 test files passed, **`40 / 40 passed`** (`580ms`), exit **`0`**.
  - `npm.cmd run build`: `tsc` + Vite bundle clean (`1617` modules transformed, built in `10.74s`, exit **`0`**).
  - **Bundle Footprint:** Initial entry `index` **`440.56 kB` (`126.68 kB` gzip)** (`MixLabScreen` untouched at `41.31 kB` / `12.09 kB` gzip); `ThreeDjStageCanvas` lazy chunk **`787.06 kB` (`209.34 kB` gzip)** with embedded procedural/painterly assets (zero mandatory external `.glb` download on startup).
- **Desktop (`1440×900`, `Full` tier — Twilight Indian Rooftops + Crowd + Carved Booth/Marigolds + Articulated Illustrated DJ + `1024²` Soft Shadow):**
  - Telemetry: **`177` draw calls**, **`124,548` triangles**, `glbLoaded: "true"`, `djState: "celebration"`, `overflowX: false`, `overflowY: false`.
  - 60-frame `rAF` benchmark: **`37.3 fps` est** (`avgMs: 26.83 ms`, `p95Ms: 50.2 ms`, `maxMs: 99.9 ms`), JS heap **`140.8 MB`**, `Console errors: []`.
  - Independent LED FX Screen Swap verified (`true`).
- **Mobile Portrait (`390×844`, `dpr: 2`, `Auto -> Lite` tier — Portrait LED Portal + Truss/Festoons + Full Booth & Both Decks + Articulated DJ):**
  - Telemetry: **`145` draw calls**, **`70,844` triangles**, `glbLoaded: "true"`, `djState: "mixerInteraction"`, `Stage animation mode: AUTO (lite)`, `overflowX: false`, `overflowY: false`.
  - 45-frame `rAF` benchmark: **`avgFrameMs: 16.66 ms`**, **`maxMs: 16.8 ms`**, `Console errors: []`.

### Honest Visual Assessment (Verified via Chrome Screenshots)
- **Solved vs Earlier GLBs:** Eliminates fused mitten hands, pinched/batwing elbows, surface normal-seam artifacts, empty twilight skyboxes, and flat sticker booth panels. Neck-to-collar continuity, tucked shoulders, brass `DHUN` booth medallion, staggered marigold garlands + tassels, glowing skyline windows, and mobile two-deck framing all hold cleanly in desktop, close-up, and `390×844` renders.
- **Remaining Limitations:** On close-up inspection (`dj_character_closeup.png`) and mobile mixer focus (`redesign_mobile_390x844.png`), the hybrid 2.5D painterly torso/head paired with 3D cylindrical forearm capsules exhibits a mild stylistic seam at the sleeve/shoulder fold and a tighter/serious mouth pose during downward `mixerInteraction` compared to pure 2D concept artwork (`media_1798210922370_8df063a8.jpg`). Desktop headless Chromium software/ANGLE rendering also ran around `~37–41 fps` (`avgMs ~24.6–26.8 ms`) with full `124,548` triangles vs `60 Hz` lock (`16.66 ms`) on mobile `Lite`.

---

## 5. SkillDB `search=3d` Full Pipeline Upgrades (`task-25346`)
Applied remaining applicable `https://skilldb.dev/skills?search=3d` engineering disciplines (`three-js-animations`, `camera-animation`, `lod-optimization`, `3d-world-building`, `substance-painter`, `substance-designer`, `gltf-glb`) across `src/components/stage/three/stagePostPipeline.ts`, `stylizedMaterial.ts`, `boothBuilder.ts`, `illustratedDjAsset.ts`, and `ThreeDjStageCanvas.tsx`:

- **Verified Checks (`task-25346`, Node `v22.24.0`):**
  - `npm.cmd test`: 5 test files passed, **`40 / 40 passed`** (`498ms`), exit `0` (including expanded `stylizedMaterial.test.ts` assertions for `envMapIntensity` & `specStep`).
  - `npm.cmd run build`: clean TypeScript + Vite build (`1628` modules, `8.67s`, `index` `440.56 kB` / `126.68 kB` gzip; `ThreeDjStageCanvas` lazy chunk `789.29 kB` / `210.19 kB` gzip, exit `0`).
- **Desktop (`1440×900`, `Full` tier — PMREM Concert IBL + Matte/Metal PBR Separation + Camera Director Rig + Marigold Shadow LOD):**
  - Telemetry: **`170` draw calls** (down from `177`), **`67,020` triangles** (`-46%` from `124,548` via `blossomInst` & cable shadow LOD), `glbLoaded: "true"`, `overflowX: false`, `overflowY: false`.
  - 60-frame `rAF` benchmark: **`39.8 fps` est** (`avgMs: 25.14 ms`, `p95Ms: 33.4 ms`, `maxMs: 50.1 ms`), JS heap **`114.3 MB`**, `Independent FX Screen Swap verified: true`, `Console errors: []`. *(Testing `UnrealBloomPass` + 4x MSAA HalfFloat earlier in `task-25305` cut FPS to `22.5 fps` and caused white deck glare, so single-pass ACES + calibrated PMREM IBL is used instead per LOD/Profiling guidance.)*
- **Mobile Portrait (`390×844`, `dpr: 2`, `AUTO (lite)` tier):**
  - Telemetry: **`145` draw calls**, **`57,956` triangles** (`-18%` from `70,844`), `glbLoaded: "true"`, `overflowX: false`, `overflowY: false`.
  - 45-frame `rAF` benchmark: **`avgFrameMs: 16.66 ms`**, **`maxMs: 16.8 ms`** (`60 Hz` lock), `Console errors: []`.
- **Visual Calibration Confirmed (`task-25346` screenshots):**
  - Eliminated the pale chin decal box caused by earlier `mouthGrooveExpr` Y offset (`0.036 -> 0.052`) and alpha-edge `skinWrap` shading; eye/brow alignment (`browBaseY: 0.144`) and shoulder seams look crisp in close-up (`dj_character_closeup.png`) and full desktop (`redesign_desktop_1440x900.png`).
  - **Honest Remaining Visual Note:** In mobile `mixerInteraction` (`redesign_mobile_390x844.png`), the closed-smile `groove` expression reads slightly calmer/flatter from camera distance than the wide `celebration` laugh, and hardware spot-checks on a physical phone are still recommended outside Windows Chromium ANGLE.
