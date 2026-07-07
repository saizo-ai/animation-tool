<div align="center">

# ▦ Frame Forge

**A frame-by-frame animation assembly tool for game developers.**

Compose sprite animations by placing, transforming, and layering images — no drawing,
no tweening, no dependencies. Runs entirely in your browser.

[**▶ Try it live**](https://saizo-ai.github.io/animation-tool/) · [Report a bug](https://github.com/saizo-ai/animation-tool/issues)

![MIT License](https://img.shields.io/badge/license-MIT-blue)
![Zero Dependencies](https://img.shields.io/badge/dependencies-zero-brightgreen)
![Vanilla JS](https://img.shields.io/badge/vanilla-JS%20%2B%20Canvas-f7df1e)
![PRs Welcome](https://img.shields.io/badge/PRs-welcome-ff69b4)

<img src="docs/screenshot.png" alt="Frame Forge editing a six-frame bouncing-ball animation, with onion skinning, per-frame layers, and an asset library" width="900">

</div>

---

## Why

Most animation tools are built around drawing and tweening. Game sprite work is often
neither — you already have the art, and you want **every frame to be an explicit key
frame** you fully control. Frame Forge is exactly that: import your PNGs, arrange them
per frame on independent layers, preview, and export a clean PNG sequence or sprite
sheet for your engine.

## Features

- 🎞️ **All key frames, no tweens** — every frame is independent and explicit
- 🧅 **Onion skinning** — ghost the previous/next frame while you pose the current one
- 🗂️ **Per-frame layers** — each frame owns its layer stack (add, reorder, hide, lock)
- 🖼️ **Object library** — import PNG / JPG / GIF / WebP / BMP / SVG once, place anywhere
- 📥 **Import as frames** — a numbered file sequence becomes an animation in one click
- 🔧 **Full transforms** — move, rotate, scale, flip, opacity, z-order; numeric fields for exact values
- 📌 **Pixel-perfect** — objects snap to the pixel grid; **Pixel mode** switches everything to nearest-neighbor for pixel art
- ▶️ **Playback preview** — adjustable FPS, looping, scrubbing timeline with thumbnails
- 📦 **Game-ready export** — zipped PNG sequence, or a sprite sheet + JSON frame metadata (ZIP encoder is built in — still zero dependencies)
- 💾 **Autosave** — your project persists in browser storage between sessions
- ↩️ **60-step undo/redo**, copy objects across frames, duplicate frames, keyboard-driven workflow

## Quick start

No build, no install:

```sh
git clone https://github.com/saizo-ai/animation-tool.git
open animation-tool/index.html        # or just double-click it
```

Or serve it if you prefer: `python3 -m http.server` → `http://localhost:8000`.

**Typical flow:** `Import as Frames` with a numbered PNG sequence (or `New` for a blank
project) → drop extra sprites into the **Library** → pose each frame → `Space` to
preview → `Export PNG Sequence`.

## Controls

| Action | How |
| --- | --- |
| Select object | Click it, or click its chip in the Layers panel |
| Cycle overlapping objects | Double-click the stack |
| Move | Drag (`Shift` = axis lock) or arrow keys (`Shift` = ×10) |
| Rotate | Drag the round handle (`Shift` = 15° snaps) |
| Scale | Drag a corner handle (`Shift` = uniform; negative mirrors) |
| Copy object across frames | `→ Next Frame` / `→ All Frames` |
| Duplicate object / frame | `⌘D` / `⌘⇧D` |
| Copy / paste between frames | `⌘C` / `⌘V` |
| Delete object | `Delete` |
| Prev / next frame | `,` / `.` (`Home` / `End` for first/last) |
| Play / pause | `Space` |
| Onion skin | `O` |
| Zoom | Pinch or `Ctrl/⌘`+scroll (zooms at cursor), `+` / `-` / `F` fit |
| Undo / redo | `⌘Z` / `⌘⇧Z` |
| Resize Library panel | Drag its right edge |

*(`⌘` = `Ctrl` on Windows/Linux)*

## Export formats

| Format | Contents |
| --- | --- |
| **PNG sequence** | `name_0000.png` … one transparent PNG per frame, zipped |
| **Sprite sheet** | One packed PNG + JSON with frame rects, size, and FPS |
| **Project file** | Drop a previously exported `.json` onto the stage to load it (autosave normally handles persistence) |

Exports render at exactly the project canvas size — no onion skins, selection outlines,
or checkerboard.

## How it's built

Three files, ~2,000 lines, zero dependencies:

- `index.html` — layout
- `style.css` — dark UI theme
- `app.js` — state, canvas rendering, hit-testing/transform math, timeline,
  autosave, and a minimal ZIP writer (stored entries) for exports

The data model is deliberately simple: a project is `frames → layers → objects`, where
an object is an asset reference plus `{x, y, rotation, scale, opacity}`. Assets are
stored once and shared by reference.

## Contributing

Issues and PRs are welcome. The whole app is readable in one sitting — start with the
data-model comment at the top of [`app.js`](app.js).

## License

[MIT](LICENSE) © 2026 saizo-ai
