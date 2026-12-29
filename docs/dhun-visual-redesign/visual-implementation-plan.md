# Visual Implementation Plan — AAA Stylized DJ Character & 7-Layer Stage Reconstruction

## 1. Option A Asset Pipeline: Reproducible Rigged `.glb` (`build_dj_dhun_glb.py`)
A deterministic Python (`numpy`) glTF 2.0 binary compiler (`dhun/scripts/build_dj_dhun_glb.py`) generates a compressed self-contained asset at `dhun/public/assets/dj_dhun_stylized.glb` directly matching [CHARACTER REFERENCE SHEET: DJ DHUN](file:///C:/Users/ritul/.gemini/antigravity/brain/54150f37-588d-4187-8e67-1cb7efa91897/.user_uploaded/media_1798214104226_1c4138c6.jpg):
- **Sculpted Continuous Humanoid Topology:** Smooth subdivided quad loops for oval head/jaw, ear contours, nose bridge, neck, clavicles/chest, seamless shoulders -> biceps -> elbows -> forearms -> wrists -> palms -> **5 articulated fingers per hand** (`no floating sphere joints or boxy steps`).
- **Weighted Skeletal Rig:** 22-bone upper-body hierarchy (`Pelvis -> SpineLower -> Chest -> Neck -> Head`, `Clavicle_L/R -> UpperArm -> Forearm -> Hand -> Thumb/Index/Middle/Ring/Pinky`, plus headphone/shirt spring anchors) with continuous smooth `JOINTS_0` / `WEIGHTS_0` skinning so arms and shoulders deform naturally during DJ reaches.
- **Facial Blendshapes (`morphTargets`):** `blink_L`, `blink_R`, `smile_wide`, `mouth_open`, `brow_lift` baked into the sculpted head mesh—enabling natural blinking, confident Reference-Sheet smiles, and micro-expressions cleanly driven by real DJ performance states (`never random phoneme fake lip-sync`).
- **Stylized Painted PBR Texture Atlases (`1024×1024` & `512×512` embedded PNGs):**
  - Head/Skin atlas matching warm medium-brown skin, soft cheek warmth, fine pores, crisp dark arched eyebrows, centered red *tilak*, trimmed jawline beard + subtle mustache, brown eyes with dark limbal rings & catchlights, matte roughness map (`0.52–0.74`), plus lightweight `onBeforeCompile` half-Lambert skin wrap lighting.
  - Camp-collar shirt atlas matching exact Reference Sheet **Teal / Orange / Crimson / Yellow** geometric diamonds/triangles, center vertical yellow-coral button placket, collar lapels, and folded sleeves (`cotton weave normal + roughness 0.90`).
  - Thick voluminous wavy dark hair volume with soft side/back fade + separate multi-material DJ headphones around neck, fitness tracker (`left wrist`), and bracelets (`right wrist`).

---

## 2. True 7-Layer Spatial Scene Graph (`ThreeDjStageCanvas.tsx`)
Replacing the previous HTML-stack composition cleanly inside ONE unified perspective WebGL scene:
- **Layer 1 — Environment (`z = -3.2m`):** Curved dusk twilight backdrop (`#122733 -> #2b1d19`), distant rooftop parapet silhouettes, ambient hemisphere fill.
- **Layer 2 — Main Visual Screen (`z = -1.35m`):** Framed 3D LED wall (`ShaderMaterial` Cobalt LED Tunnel matching Reference Image 2 + composited crisp dynamic `partyName` & translucent `DHUN` banner, OR seamless `THREE.CanvasTexture` binding to the 15 replaceable `StageVisualFxCanvas` presets). Never leaks beneath booth; sits in true perspective behind truss & DJ.
- **Layer 3 — Rear Stage Elements (`z = -1.10m..-0.65m`):** Overhead/side dark truss rigging, curved warm festoon string bulb lights with glow halos, subtle atmospheric rear mist band, and swaying Fresnel-faded volumetric spotlight cones.
- **Layer 4 — DJ Character (`z = -0.34m`):** Lazy-loaded `.glb` `SkinnedMesh` DJ positioned naturally behind the booth (`pelvis occluded behind raised deck/booth — lower legs & speaker towers omitted per Section 9`). Analytic 2-bone IK coordinates clavicles + elbows + wrists so hands genuinely reach **in front of / above** the turntables & mixer in true 3D depth!
- **Layer 5 — Raised Prominent Equipment (`z = +0.02m..+0.38m`):** Larger, closer Left/Right Turntables on rubber feet + taller Central 4-Channel Mixer (`brushed metal plates`, `anisotropic aluminum platters in Full mode`, `chrome S-tonearms`, `acrylic OLED`, `instanced rotary EQ pots & cue pads`, `sliding crossfader`, `draped black/red patch cables`).
- **Layer 6 — Foreground Booth (`z = +0.16m..+0.48m`):** Continuous solid patterned architectural booth fascia concealing the DJ's lower body cleanly, illuminated brushed-brass `DHUN` front nameplate, and corner/rim marigold swags positioned clear of controls & badge.
- **Layer 7 — Foreground Effects (`z = +0.42m..+0.88m`):** Capped `InstancedMesh` glowing ember/cobalt dust motes (`26` Full / `10` Lite / `0` Still) and subtle front rim light sweeps passing cleanly in front of the equipment.

---

## 3. Prominence-First Camera Framing
- **Desktop (`1440×900`):** Camera positioned closer at `(0, 1.46, 2.38)` looking toward `(0, 0.98, 0.02)` (`FOV 38°`), giving the Dual Turntables, Central Mixer, Front `DHUN` Booth, and DJ hands dominant hero screen area while keeping the DJ's expressive face, hair, and LED Screen (`partyName` + `DHUN`) cleanly framed above.
- **Mobile (`390×844`):** Adapts cleanly (`FOV 47°`, `z = 2.95m`) so both decks, central mixer, DJ upper body & face, and dynamic LED banner stay crystal clear without clipping hands.
