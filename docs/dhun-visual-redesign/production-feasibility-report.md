# DHUN Stylized Illustrated 3D World — Pre-Production Feasibility & Approval Report

**Date:** 2026-12-26  
**Branch:** `feature/dj-authority-phase3` (local; no merge, push, or deploy)  
**Status:** **Awaiting Visual & Production Approval** (No new `.glb` generated; existing `dj_dhun_stylized.glb` preserved untouched as backup)

---

## 1. Visual Concept Previews for Approval (Deliverables A & B)

### A. Character Concept Preview (4-Angle Turnaround + 6-State Expression Study)
- **Primary Identity Reference:** [media_1798214104226_1c4138c6.jpg](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/.user_uploaded/media_1798214104226_1c4138c6.jpg) (`CHARACTER REFERENCE SHEET: DJ DHUN`)
- **Stylized 3D Character Turnaround (`Front`, `3/4`, `Side Profile`, `Rear`):** [dj_dhun_3d_turnaround_concept_1798226306197.jpg](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/dj_dhun_3d_turnaround_concept_1798226306197.jpg)
- **Stylized 3D Facial Expressions & Blendshape Study (6 states):** [dj_dhun_3d_expressions_concept_1798226341091.jpg](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/dj_dhun_3d_expressions_concept_1798226341091.jpg)
  1. `01 Neutral Groove`
  2. `02 Peak Drop Joy`
  3. `03 Natural Blink`
  4. `04 Cue Focus`
  5. `05 Build-Up Hype`
  6. `06 Crowd Shout / Cheer`

> **Continuity Notes on Generated Turnaround Sheet:** The turnaround preview accurately captures the target AAA stylized illustrated 3D sculpting aesthetic, hair pompadour, tilak, warm skin shading, and garment identity. Three minor generation continuity artifacts are explicitly flagged here so the final 3D model corrects them strictly to `media_1798214104226_1c4138c6.jpg`: (1) remove center-back shirt buttons on the `REAR VIEW` panel, (2) keep the **red-crimson wristband on the right wrist** and **dark fitness tracker on the left wrist** across the side profile view, and (3) include the matte left chest headphone cord consistently across 3/4 views.

### B. Full Stylized 3D Stage Concept Preview
- **Mobile 9:16 Stylized Illustrated 3D Stage Concept:** [dj_dhun_mobile_stage_3d_concept_1798226335641.jpg](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/dj_dhun_mobile_stage_3d_concept_1798226335641.jpg)
  - Demonstrates the complete cohesive stylized illustrated 3D aesthetic across all 7 scene layers: dusk rooftop sky/cityscape backdrop, large cobalt-blue LED tunnel displaying dynamic `{partyName}` (`NAINA KI SUHAGRAAT`) above `DHUN`, rear truss & festoon bulbs with directional warm/blue stage beams, sculpted waist-up DJ DHUN behind the booth, raised dual turntables and central mixer with prominent foreground depth, marigold garlands, draped cables, and glowing brass `DHUN` front plate — with **no standalone side speakers** and **no visible lower legs**.
- **Desktop 16:9 Stylized Stage Composition Target:**
  - Dedicated 16:9 concept image generation hit the image-generator API quota (`HTTP 429 RESOURCE_EXHAUSTED`, reset window ~5h) immediately after completing the turnaround, expression study, and 9:16 mobile stage concept.
  - The 16:9 camera framing, dual-turntable horizontal footprint, and equipment hierarchy remain governed by the user's primary 16:9 reference [media_1798210922370_8df063a8.jpg](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/.user_uploaded/media_1798210922370_8df063a8.jpg) paired with the exact stylized character/material language shown in [dj_dhun_mobile_stage_3d_concept_1798226335641.jpg](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/dj_dhun_mobile_stage_3d_concept_1798226335641.jpg).
- **Previous Procedural Baseline for Comparison:**
  - Full Stage: [audit_full_stage_distance.png](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/audit_full_stage_distance.png)
  - Medium Body: [audit_medium_character_distance.png](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/audit_medium_character_distance.png)
  - Close-Up Face: [audit_closeup_face_view.png](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/audit_closeup_face_view.png)

---

## 2. Production Feasibility Report (Deliverable C)

### 2.1 Character Production Method (10-Stage Artist-Authored Pipeline)
Procedural NumPy/Pillow mesh generation (`scripts/build_dj_dhun_glb.py`) is permanently retired for final character quality. Once visual direction is approved, production uses a standard artist-authored stylized character pipeline in **Blender** (or ZBrush + Blender + Substance Painter):

1. **Primary Sculpting:** Block out true stylized male anatomy (`oval skull, zygomatic cheekbones, brow ridge, nose bridge & nostrils, upper/lower eyelids + eyeball spheres, sculpted lips & open mouth interior with curved upper/lower teeth, detailed outer ears, trapezius/clavicle transition, forearms & 5-finger hands`).
2. **Layered Hair & Garment Sculpting:** Sculpt cohesive layered espresso pompadour wave locks tapering cleanly into temple/nape fade volumes; tailor relaxed short-sleeve camp-collar shirt (`separate physical shirt shell over sculpted bare V-neck chest/collarbones — never baked into the shirt texture`), plus matte neck headphones, chest cord, left fitness watch, and right crimson wristband.
3. **Animation-Ready Retopology:** Quad-dominant edge loops (`orbicularis oculi`, `orbicularis oris`, nasolabial fold, mandible loop, clavicle/deltoid shoulder loop, 3-loop elbows & wrists, 3-joint articulated finger loops).
4. **UV Unwrapping (Zero Material Cross-Bleed):** Strict material-zone UV separation (`Face/Neck`, `Eyes/Teeth`, `Hair`, `Camp Shirt`, `Body/Arm Skin`, `Props`) with `2×` texel priority on face and hands and `4–8px` padding.
5. **Hand-Painted Stylized PBR Texturing:** Layered non-destructive painterly base colors + soft stylized subsurface warmth on ears, cheeks, and nose bridge; crisp `Teal / Orange / Crimson / Mustard` camp shirt geometric print with hand-painted fold shadows; anisotropic matte espresso hair sheen (`zero photorealistic pores or noisy scans`).
6. **Humanoid Skeletal Rigging & Weight Painting:** Weight-painted rig (`max 4 influences/vertex`) with **clavicles** and **3-phalanx finger chains** (`zero candy-wrapper shoulder twist or collar seam gaps`).
7. **Facial Shape Keys (Blendshapes):** Sculpt non-clipping shape keys verified at `1.0` weight against eyeball spheres and mouth cavity.
8. **Pose & Envelope Verification:** Stress-test rest, mixer crossfader reach, deck jog-scratch reach, and celebration raised-arm poses directly against DHUN's booth/mixer world envelope (`y = 0.74m..1.74m`, `mixer z = +0.16..+0.35m`).
9. **GLB Optimization & Export:** Triangulate cleanly, apply world scale (`Y-up, meters`), pack textures cleanly into binary `.glb`, and optionally apply Draco/WebP optimization.
10. **Three.js Drop-In & Stage Art Unification:** Drop into [glbDjLoader.ts](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src/components/stage/three/glbDjLoader.ts) (`with bone-length/morph-dictionary adapter`), and apply cohesive stylized shader ramps / hand-painted texture harmonization to [boothBuilder.ts](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src/components/stage/three/boothBuilder.ts) & [stageEnvironmentBuilder.ts](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/src/components/stage/three/stageEnvironmentBuilder.ts) so character, booth, equipment, and lighting share one unified stylized world.

---

### 2.2 Rigging & Animation Requirements
- **Core Hierarchy:** `Spine` → `Chest` → `Neck` → `Head` (+ optional `Jaw`, `Eye_L`, `Eye_R` aim bones).
- **Shoulder & Arm Hierarchy:** `Clavicle_R` / `Clavicle_L` → `Shoulder_R/L` → `Forearm_R/L` → `Hand_R/L` → **3-phalanx finger chains** (`Thumb_01..03`, `Index_01..03`, `Middle_01..03`, `Ring_01..03`, `Pinky_01..03`). Adding `Clavicle` elevation and multi-joint fingers eliminates rigid tube wrists and shoulder seam pinching during raised-arm celebration moves.
- **Named Morph Targets (`morphTargetDictionary`):**
  - `blink_L`, `blink_R` (clean upper eyelid closure over sculpted eyeballs)
  - `smile_wide` (charismatic drop/groove grin + subtle cheek lift)
  - `mouth_open` (subtle cheer/jaw openness synced strictly to DJ state/drop energy — **no fake random phoneme lip-sync**)
  - `brow_lift` (build-up / celebration brow energy)
  - `brow_focus` (deck cueing concentration, matching Study `04 Cue Focus`)
- **Runtime Animation Upgrade Plan (Inside `glbDjLoader.ts`):**
  - Keep animation completely decoupled from audio mixing (`Visuals read snapshots only`).
  - Measure real rest bone lengths dynamically at load time (`no hardcoded 0.30 / 0.27`).
  - Add subtle `Chest` breathing cycle, spring-damped `Headphones` / shoulder follow-through, eased anticipation/settle on hand reach transitions, and micro eye-focus shifts during `deckInteraction` vs `celebration`.

---

### 2.3 GLB Asset Budget, Texture Budget & Unified Stage Considerations

| Category | Target Budget | Technical Justification |
|---|---|---|
| **Character `.glb` File Size** | **`1.8 MB – 3.8 MB`** (`<= 4.5 MB` max) | Single lazy-fetched binary cached in `glbBinaryCache` (`ArrayBuffer`); fast download over party LAN / mobile 4G. |
| **Character Geometry (`LOD0`)** | **`18,000 – 28,000` tris** (waist-up only; no lower legs/feet) | Provides smooth facial loops, sculpted hair locks, lapels, and 3-phalanx hands while keeping total scene around `55k–68k` tris (`desktop`) / `< 50k` (`mobile`). |
| **Material Slots / Primitives** | **`5 – 7` materials max** (`Head_Skin`, `Eyes_Teeth`, `Hair`, `Shirt`, `Arms_Skin`, `Props_Audio`) | Keeps character draw cost under `8` draw calls (`GPU state switches minimal`). |
| **Face / Head Texture Set** | **`1024×1024` or `2048×2048`** (`WebP/JPEG BaseColor` + `PNG Normal` + `Roughness`) | High texel density for close-up facial appeal, brow/stubble craft, and painterly cheek SSS. |
| **Shirt & Textile Set** | **`1024×1024`** (`BaseColor` + subtle fabric weave `Normal` + `Roughness`) | Crisp teal/orange/crimson/yellow diamond-triangle artwork completely isolated from chest skin UVs. |
| **Hair & Accessories Set** | **`512×512 – 1024×1024`** packed atlas | Espresso hair streak maps + matte/brushed headphone & watch surfaces. |
| **Texture Memory Ceiling** | **`<= 24 MB` VRAM decoded** | Avoids `4096²` sheets; mipmapped linear sampling prevents mobile shimmer/oom. |

---

### 2.4 Performance Considerations (Lightweight Cross-Device Guarantee)
- **Existing 3-Tier Runtime (`Full / Lite / Still`):** Preserved in `StageDisplayScreen.tsx` & `ThreeDjStageCanvas.tsx`:
  - `Full` (Desktop): `dpr <= 1.5`, single `1024²` soft shadow spotlight, subtle stylized rim & ramp shading, capped foreground dust motes (`26`).
  - `Lite` (Mobile / weak GPU): `dpr <= 1.25`, real-time shadow map off (uses clean contact shadows & painted AO), reduced booth detail/motes (`<= 10`), `30 fps` cap.
  - `Still` (`prefers-reduced-motion`): Single clean static frame render, zero `rAF` tick.
- **No Heavy Runtime Simulations:** Zero real-time cloth physics, zero dynamic hair simulation, zero heavy screen-space raytracing/SSR/DoF passes.
- **Unified Stylized Lighting (Booth + Character Together):** Replace plastic PBR specular peaks with subtle Three.js stylized gradient/ramp response (`onBeforeCompile` or shared custom toon/painterly wrap helper) across **both** the character and booth/decks (`boothBuilder.ts` + `pbrTextures.ts`) so the DJ and equipment inhabit the exact same illustrated 3D aesthetic at near-zero extra GPU cost.

---

### 2.5 Required External Tools & Artist Workflow
As verified directly on this Windows workspace:
- **Local Host Reality:** `blender` / `bpy`, `gltfpack`, `gltf-transform`, `trimesh`, and `pygltflib` are **not installed** here (`only Python numpy/PIL, Node v22.24.0, and Three.js 0.188.0`).
- **Required External Asset Production:**
  - **Recommended Path:** Hand off the approved Concept Package (`media_1798214104226_1c4138c6.jpg`, `dj_dhun_3d_turnaround_concept_1798226306197.jpg`, `dj_dhun_3d_expressions_concept_1798226341091.jpg`, `dj_dhun_mobile_stage_3d_concept_1798226335641.jpg`, `media_1798210922370_8df063a8.jpg`, and Section 2.2/2.3 technical spec) to a stylized 3D character artist working in **Blender / ZBrush + Substance Painter**.
  - **Optional Local Companion Step (for validation & compression only):** Once the artist `.glb` is supplied, `npx @gltf-transform/cli` or Blender CLI can validate bone names, blendshape keys, triangle budget, and WebP/Draco compression locally before wiring into `glbDjLoader.ts`.

---

### 2.6 SkillDB Skills Loaded & Applied
All 12 relevant SkillDB practitioner skills were fetched from `skilldb.dev` (`HTTP 200`), read in full (`scratch/skilldb_loaded.txt`), and cataloged in [skill-inventory.md](file:///c:/Users/ritul/.gemini/antigravity-ide/scratch/dhun/docs/dhun-visual-redesign/skill-inventory.md):
- **Character & Sculpting:** `Game Character Art Pipeline`, `Concept Art Character Design`, `Sculpting Digital`, `Retopology`, `Character Rigging`, `Facial Animation`
- **Materials & UVs:** `UV Mapping`, `Texture Painting`, `Material Creation`
- **Stage & Rendering:** `Stylized and Non-Photorealistic Rendering`, `Lighting Rendering`, `Scene Composition`
- *(Explicitly rejected for final implementation: continuous cloth/hair physics simulation and procedural character modeling.)*

---

## 3. Next Gate — Approval Required

No 3D model, stage shader edit, or code change has been executed during this milestone. Please review:
1. **Character Turnaround & Expressions:** [dj_dhun_3d_turnaround_concept_1798226306197.jpg](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/dj_dhun_3d_turnaround_concept_1798226306197.jpg) and [dj_dhun_3d_expressions_concept_1798226341091.jpg](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/dj_dhun_3d_expressions_concept_1798226341091.jpg)
2. **Unified Stylized 3D Stage Aesthetic:** [dj_dhun_mobile_stage_3d_concept_1798226335641.jpg](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/dj_dhun_mobile_stage_3d_concept_1798226335641.jpg) (alongside 16:9 composition reference [media_1798210922370_8df063a8.jpg](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/.user_uploaded/media_1798210922370_8df063a8.jpg))
3. **Production Budgets & Rig Spec** in Sections 2.1–2.5 above.

Once approved, we can proceed to (a) preparing the stage/booth stylized shading harmonization in Three.js while keeping the modular character slot ready, and (b) Milestone 1/2 artist `.glb` lookdev & rig integration.
