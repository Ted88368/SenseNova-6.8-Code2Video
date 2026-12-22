# SPEC — "Orbit"

## Format
- 1920×1080, 30 fps, H.264 MP4, yuv420p, `-crf 18 -preset medium -movflags +faststart`
- Duration: 10.000 s (target; allowed 9–11 s)
- Frame count: 300
- No loop
- Audio: **none** (no audio stream, `-an`)
- Text language: English

## Exact copy
- "Orbit" — the only on-screen text. Nothing else claims facts.

## Look (from brief)
- Background: solid `#0a0a12` (no gradients, no vignette, no stars — brief says solid)
- Orbiting circles, radius 12 px, soft outer glow via radial gradient with 40 px halo:
  | circle | colour | orbit radius | angular speed | start angle |
  |---|---|---|---|---|
  | 1 | cyan `#00e5ff` | 200 px | 1.2 rev/s | 0° |
  | 2 | magenta `#ff00e5` | 320 px | 0.8 rev/s | 120° |
  | 3 | golden `#ffd700` | 450 px | 0.5 rev/s | 240° |
- Central point at exact frame centre (960, 540): warm white `#fff8e0` core (~5 px) with gentle pulsing glow
- Style: minimal, clean, smooth orbital mechanics

## Motion
- Orbits: constant angular velocity, linear in t, `θ(t) = θ0 + 2π·ω·t`. No easing. No randomness.
- Title: fade-in 0.5 s (t 0–0.5), hold 1 s (t 0.5–1.5), fade-out 0.5 s (t 1.5–2.0); 72 px, weight 300, sans-serif (Helvetica Neue Light), white at reduced opacity (peak 0.82)
- Trails: 1.5 s of history per circle, 90 samples, linearly decreasing opacity

## Implementation choices (mine)
- Canvas 2D in `index.html`; every frame drawn from scratch as a pure function of `t` (no carried-over state, no per-frame dimming).
- Glow + trails composited with `globalCompositeOperation = 'lighter'` on the solid background so halos read as light.
- Trail sample k of 90 sits at `t − k·(1.5/90)`, alpha `0.85·(1 − k/90)`; radius 12 → 3 px; samples with `t − k·dt < 0` are skipped (orbit fades in cleanly at start).
- Central pulse: halo scale `1 + 0.22·sin(2π t / 2.5 s)`, alpha likewise modulated — periodic, still deterministic.
- Angle convention: canvas y grows downward, so increasing θ moves circles clockwise on screen.

## Must-haves (checks for VERIFY.md)
1. Title "Orbit" visible and fading in during t = 0–0.5, fully faded by t = 2.0
2. Central point at (960, 540), warm white, pulsing
3. Three circles of correct colours, 12 px radius, with 40 px halo glow
4. Orbit radii 200 / 320 / 450 px from centre
5. Angular speeds 1.2 / 0.8 / 0.5 rev/s with starts 0° / 120° / 240°
6. Trails ~1.5 s long, fading linearly behind each circle
7. Background solid `#0a0a12`
8. 1920×1080, 30 fps, 300 frames, h264, yuv420p, no audio stream
9. Same t → same image (deterministic; no Date/random)
