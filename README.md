# Frame Forge

A frame-by-frame animation **assembly** tool for games, built as a zero-dependency web app.
MIT licensed — see [LICENSE](LICENSE).
No drawing — you compose animations by placing, moving, rotating, scaling, and layering
imported images. Every frame is a key frame; there is no tweening.

## Run it

Open `index.html` directly in any modern browser, or serve the folder:

```sh
cd animation-tool
python3 -m http.server 8000
# → http://localhost:8000
```

Nothing to install; there are no dependencies and no network access.

## Workflow

1. **Start** — `New` for a blank project (choose canvas size, frame count, FPS), or
   `Import as Frames` to turn a batch of PNGs (or JPG/GIF/WebP/BMP/SVG) into one frame
   each. Importing into a fresh project adopts the first image's dimensions as the canvas
   size. Files are sorted natural-numerically (`run_2.png` before `run_10.png`).
2. **Build the library** — `Import to Library` (or drag & drop images onto the stage) to
   add sprites/parts you'll place by hand. Drag & drop places them where you drop.
3. **Compose each frame** — every frame has its own independent layer stack.
   Place library assets, then move / rotate / scale / flip / reorder / delete them.
4. **Preview** — Space to play, adjustable FPS, loop toggle, onion skin (`O`) shows
   ghosts of the previous and next frames.
5. **Export** — `Export PNG Sequence` downloads a `.zip` of numbered, transparent PNGs
   (`name_0000.png`, …). `Export Sprite Sheet` downloads a packed sheet PNG plus a JSON
   file with frame rectangles and FPS.

Your project **auto-saves to browser storage** every few seconds and is restored when
you come back — there is no Open/Save. (Dropping a previously exported project `.json`
onto the stage still loads it.) Note: autosave lives in the browser profile for this
folder, so very large projects can exceed the storage quota; a console warning appears
if that happens.

## Editing reference

| Action | How |
| --- | --- |
| Select object | Click it on the stage, or click its chip in the Layers panel |
| Cycle overlapping objects | Double-click the stack |
| Move | Drag (Shift = axis lock), or arrow keys (Shift = ×10), or X/Y fields |
| Rotate | Drag the round handle above the selection (Shift = 15° snaps) |
| Scale | Drag a corner handle (Shift = uniform); negative scale mirrors |
| Flip / reorder / opacity | Buttons and slider in the Object panel |
| Copy object across frames | `→ Next Frame` / `→ All Frames` buttons |
| Duplicate object / frame | `Cmd/Ctrl+D` / `Cmd/Ctrl+Shift+D` |
| Copy & paste object (any frame) | `Cmd/Ctrl+C` / `Cmd/Ctrl+V` |
| Delete object | `Delete` or `Backspace` |
| Previous / next frame | `,` / `.` (also `Home` / `End`) |
| Play / pause | `Space` |
| Onion skin | `O` |
| Zoom | Pinch or `Ctrl/Cmd`+scroll on the stage (zooms at cursor), `+` / `-` / `F` (fit), toolbar buttons |
| Undo / redo | `Cmd/Ctrl+Z` / `Cmd/Ctrl+Shift+Z` |
| Resize library panel | Drag the divider on its right edge |

Layers are per frame: use ＋/🗑/▲/▼ under the Layers panel, the 👁 eye to hide, 🔒 to
lock (locked layers ignore stage clicks), and double-click a name to rename. `Place in
All` puts the selected library asset on every frame at once (handy for backgrounds).

## Files

- `index.html` — layout
- `style.css` — styling
- `app.js` — all logic, including a minimal built-in ZIP writer (stored entries) so
  exports need no external libraries

## Crispness

- Unrotated objects snap to the pixel grid when placed and after every drag, so art
  never sits on half-pixel coordinates (which would blur it in previews **and** exports).
- The **Pixel** toolbar toggle switches all rendering — stage, thumbnails, and exports —
  to nearest-neighbor and displays the canvas unsmoothed when zoomed. Turn it on for
  pixel art; leave it off for high-res art where smooth rotation/scaling looks better.
  The setting is remembered.

## Notes

- Project `.json` files embed every image as a data URL — they are self-contained and
  portable, but large if your source art is large.
- Export renders exactly the project canvas at 1×, with transparency preserved and
  without onion skins, selection outlines, or the checkerboard.
