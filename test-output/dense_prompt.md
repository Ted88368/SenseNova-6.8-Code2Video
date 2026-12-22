Make a 10-second motion graphic titled "Orbit" — a minimal, elegant animation of three glowing circles orbiting a central point in a dark space, with trails that fade behind them.

## Format
- 1920×1080, 30 fps, H.264 MP4, yuv420p
- Duration: 10 s (target), allowed range 9–11 s
- Frame count: 300
- No loop
- Audio: none (silent)
- Language of text: English

## Exact content
- At t = 0–2 s: the title "Orbit" fades in at center, then fades out
- No other text

## Look
- Background: solid near-black (#0a0a12)
- Three orbiting circles: cyan (#00e5ff), magenta (#ff00e5), golden (#ffd700)
- Each circle is 12px radius, with a soft outer glow (radial gradient, 40px halo)
- Trails: each circle leaves a fading trail of decreasing opacity (use a semi-transparent fill per frame or canvas globalAlpha decay)
- Central point: a small warm white dot (#fff8e0) with gentle pulsing glow
- Style is minimal, clean, with a sense of smooth orbital mechanics

## Layout and composition
- Central point at exact frame center (960, 540)
- Circle 1 (cyan): orbit radius 200px, angular speed 1.2 rev/s, starts at angle 0°
- Circle 2 (magenta): orbit radius 320px, angular speed 0.8 rev/s, starts at angle 120°
- Circle 3 (golden): orbit radius 450px, angular speed 0.5 rev/s, starts at angle 240°
- Title text at center, font size 72px, weight 300, sans-serif, white with slight opacity

## Motion
- Smooth, constant angular velocity (linear rotation, no easing on orbit)
- Title fade-in over 0.5 s, hold 1 s, fade-out over 0.5 s
- Trails persist about 1.5 s of history, fading linearly

## Production
- Canvas 2D in browser (index.html with window.seek(t) and window.READY)
- Pure function of time; same t always gives same image
- Seeded randomness only if needed

## Delivery
- out/final.mp4, 1920×1080, 30 fps, H.264, no audio stream