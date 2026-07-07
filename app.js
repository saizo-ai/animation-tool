'use strict';

/* =========================================================================
 * Frame Forge — frame-by-frame animation assembly tool.
 *
 * Data model:
 *   project        { name, width, height, fps }
 *   assets         Map<id, {id, name, dataURL, img, w, h}>   (shared library)
 *   frames         [ { layers: [ { name, visible, locked, objects: [obj] } ] } ]
 *   obj            { asset, x, y, rot, sx, sy, opacity }     (x/y = center, rot in radians)
 *
 * Every frame is independent (all key frames, no tweening).
 * Layers belong to a single frame; layer index 0 renders at the bottom.
 * ========================================================================= */

const $ = (id) => document.getElementById(id);

const stage = $('stage');
const sctx = stage.getContext('2d');

const state = {
  project: { name: 'animation', width: 512, height: 512, fps: 12 },
  assets: new Map(),
  frames: [newFrame()],
  current: 0,
  activeLayer: 0,
  selection: null,          // {layer, index} into current frame
  selectedAsset: null,      // asset id selected in the library
  clipboard: null,          // serialized object for copy/paste
  zoom: 1,
  onion: false,
  playing: false,
  undoStack: [],
  redoStack: [],
};

let assetSeq = 1;
let pixelMode = localStorage.getItem('frameforge-pixelmode') === '1';

/* ------------------------------------------------------------------ *
 * Model helpers
 * ------------------------------------------------------------------ */

function newLayer(name) {
  return { name: name || 'Layer 1', visible: true, locked: false, objects: [] };
}

function newFrame(layerNames) {
  const names = layerNames && layerNames.length ? layerNames : ['Layer 1'];
  return { layers: names.map((n) => ({ name: n, visible: true, locked: false, objects: [] })) };
}

function curFrame() { return state.frames[state.current]; }

function curLayer() {
  const f = curFrame();
  state.activeLayer = Math.min(state.activeLayer, f.layers.length - 1);
  return f.layers[state.activeLayer];
}

function selObj() {
  if (!state.selection) return null;
  const { layer, index } = state.selection;
  const f = curFrame();
  return (f.layers[layer] && f.layers[layer].objects[index]) || null;
}

function makeObj(assetId, x, y) {
  const o = { asset: assetId, x, y, rot: 0, sx: 1, sy: 1, opacity: 1 };
  snapObj(o);
  return o;
}

function snapObj(obj) {
  // Unrotated art blurs badly when drawn at fractional coordinates, so
  // align the rendered top-left corner to the pixel grid. (Center-based
  // x/y means odd-sized images need the half-pixel compensation.)
  if (obj.rot !== 0) return;
  const a = assetOf(obj);
  if (!a) return;
  const w = a.w * Math.abs(obj.sx), h = a.h * Math.abs(obj.sy);
  obj.x = Math.round(obj.x - w / 2) + w / 2;
  obj.y = Math.round(obj.y - h / 2) + h / 2;
}

function assetOf(obj) { return state.assets.get(obj.asset); }

function projectIsPristine() {
  return state.frames.length === 1 &&
    state.frames[0].layers.length === 1 &&
    state.frames[0].layers[0].objects.length === 0 &&
    state.assets.size === 0;
}

/* ------------------------------------------------------------------ *
 * Undo / redo — snapshots of the frame tree (assets are append-mostly
 * and referenced by id, so they are not part of the snapshot).
 * ------------------------------------------------------------------ */

const MAX_UNDO = 60;

function snapshot() {
  return JSON.stringify({ frames: state.frames, current: state.current, activeLayer: state.activeLayer });
}

function pushUndo() {
  state.undoStack.push(snapshot());
  if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
  state.redoStack.length = 0;
}

function restore(snap) {
  const d = JSON.parse(snap);
  state.frames = d.frames;
  state.current = Math.min(d.current, state.frames.length - 1);
  state.activeLayer = d.activeLayer;
  state.selection = null;
  refreshAll();
}

function undo() {
  if (!state.undoStack.length) return;
  state.redoStack.push(snapshot());
  restore(state.undoStack.pop());
}

function redo() {
  if (!state.redoStack.length) return;
  state.undoStack.push(snapshot());
  restore(state.redoStack.pop());
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

let checkerPattern = null;

function buildChecker() {
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d');
  g.fillStyle = '#3a3b42';
  g.fillRect(0, 0, 16, 16);
  g.fillStyle = '#2f3037';
  g.fillRect(0, 0, 8, 8);
  g.fillRect(8, 8, 8, 8);
  checkerPattern = sctx.createPattern(c, 'repeat');
}

function drawObject(ctx, obj, alphaMul) {
  const a = assetOf(obj);
  if (!a || !a.img) return;
  ctx.save();
  ctx.globalAlpha = (obj.opacity == null ? 1 : obj.opacity) * (alphaMul == null ? 1 : alphaMul);
  ctx.translate(obj.x, obj.y);
  ctx.rotate(obj.rot);
  ctx.scale(obj.sx, obj.sy);
  ctx.drawImage(a.img, -a.w / 2, -a.h / 2);
  ctx.restore();
}

function drawFrame(ctx, frameIndex, alphaMul) {
  const f = state.frames[frameIndex];
  if (!f) return;
  for (const layer of f.layers) {
    if (!layer.visible) continue;
    for (const obj of layer.objects) drawObject(ctx, obj, alphaMul);
  }
}

function renderStage() {
  const W = state.project.width, H = state.project.height;
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.imageSmoothingEnabled = !pixelMode; // context state resets when the canvas is resized
  sctx.clearRect(0, 0, W, H);
  sctx.fillStyle = checkerPattern;
  sctx.fillRect(0, 0, W, H);

  if (state.onion && !state.playing) {
    if (state.current > 0) drawFrame(sctx, state.current - 1, 0.3);
    if (state.current < state.frames.length - 1) drawFrame(sctx, state.current + 1, 0.15);
  }

  drawFrame(sctx, state.current, 1);

  if (!state.playing) drawSelectionOverlay();
}

const HANDLE_PX = 7;     // handle half-size in screen pixels
const ROT_OFFSET_PX = 26; // rotation handle distance above bbox in screen px

function objectCorners(obj) {
  // corners in stage space, order: TL TR BR BL
  const a = assetOf(obj);
  if (!a) return null;
  const hw = a.w / 2, hh = a.h / 2;
  const pts = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
  const cos = Math.cos(obj.rot), sin = Math.sin(obj.rot);
  return pts.map(([lx, ly]) => {
    const x = lx * obj.sx, y = ly * obj.sy;
    return { x: obj.x + x * cos - y * sin, y: obj.y + x * sin + y * cos };
  });
}

function rotHandlePos(obj) {
  const a = assetOf(obj);
  const topLocalY = -(a.h / 2) * Math.abs(obj.sy) - ROT_OFFSET_PX / state.zoom;
  const cos = Math.cos(obj.rot), sin = Math.sin(obj.rot);
  return { x: obj.x - topLocalY * sin, y: obj.y + topLocalY * cos };
}

function drawSelectionOverlay() {
  const obj = selObj();
  if (!obj) return;
  const corners = objectCorners(obj);
  if (!corners) return;
  const lw = 1.5 / state.zoom;
  const hs = HANDLE_PX / state.zoom;

  sctx.save();
  sctx.lineWidth = lw;
  sctx.strokeStyle = '#4f8ef7';
  sctx.beginPath();
  corners.forEach((p, i) => (i ? sctx.lineTo(p.x, p.y) : sctx.moveTo(p.x, p.y)));
  sctx.closePath();
  sctx.stroke();

  // rotation stalk + handle
  const topMid = { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 };
  const rh = rotHandlePos(obj);
  sctx.beginPath();
  sctx.moveTo(topMid.x, topMid.y);
  sctx.lineTo(rh.x, rh.y);
  sctx.stroke();
  sctx.beginPath();
  sctx.arc(rh.x, rh.y, hs * 0.8, 0, Math.PI * 2);
  sctx.fillStyle = '#4f8ef7';
  sctx.fill();

  // corner scale handles
  sctx.fillStyle = '#fff';
  for (const p of corners) {
    sctx.fillRect(p.x - hs / 2, p.y - hs / 2, hs, hs);
    sctx.strokeRect(p.x - hs / 2, p.y - hs / 2, hs, hs);
  }
  sctx.restore();
}

/* ------------------------------------------------------------------ *
 * Coordinate helpers / hit testing
 * ------------------------------------------------------------------ */

function stagePoint(ev) {
  const r = stage.getBoundingClientRect();
  return {
    x: (ev.clientX - r.left) / r.width * state.project.width,
    y: (ev.clientY - r.top) / r.height * state.project.height,
  };
}

function toLocal(obj, px, py) {
  // stage point -> object local (unscaled image) space
  const dx = px - obj.x, dy = py - obj.y;
  const cos = Math.cos(-obj.rot), sin = Math.sin(-obj.rot);
  const ux = dx * cos - dy * sin;
  const uy = dx * sin + dy * cos;
  return {
    x: ux / (obj.sx || 1e-6),
    y: uy / (obj.sy || 1e-6),
    ux, uy, // rotation removed but scale still applied
  };
}

function hitObject(px, py) {
  const f = curFrame();
  for (let li = f.layers.length - 1; li >= 0; li--) {
    const layer = f.layers[li];
    if (!layer.visible || layer.locked) continue;
    for (let oi = layer.objects.length - 1; oi >= 0; oi--) {
      const obj = layer.objects[oi];
      const a = assetOf(obj);
      if (!a) continue;
      const l = toLocal(obj, px, py);
      if (Math.abs(l.x) <= a.w / 2 && Math.abs(l.y) <= a.h / 2) return { layer: li, index: oi };
    }
  }
  return null;
}

function hitHandle(px, py) {
  // returns 'rot' | corner index 0..3 | null, for the selected object
  const obj = selObj();
  if (!obj) return null;
  const tol = (HANDLE_PX + 4) / state.zoom;

  const rh = rotHandlePos(obj);
  if (Math.hypot(px - rh.x, py - rh.y) <= tol) return 'rot';

  const corners = objectCorners(obj);
  for (let i = 0; i < 4; i++) {
    if (Math.hypot(px - corners[i].x, py - corners[i].y) <= tol) return i;
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Pointer interaction (move / rotate / scale)
 * ------------------------------------------------------------------ */

const drag = { mode: null };

stage.addEventListener('pointerdown', (ev) => {
  if (state.playing) return;
  try { stage.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic events have no active pointer */ }
  const p = stagePoint(ev);

  const handle = hitHandle(p.x, p.y);
  if (handle !== null) {
    const obj = selObj();
    pushUndo();
    if (handle === 'rot') {
      drag.mode = 'rotate';
      drag.rot0 = obj.rot;
      drag.ang0 = Math.atan2(p.y - obj.y, p.x - obj.x);
    } else {
      drag.mode = 'scale';
      drag.corner = handle;
      const a = assetOf(obj);
      drag.hw = a.w / 2; drag.hh = a.h / 2;
      drag.sx0 = obj.sx; drag.sy0 = obj.sy;
    }
    return;
  }

  const hit = hitObject(p.x, p.y);
  if (hit) {
    state.selection = hit;
    state.activeLayer = hit.layer;
    const obj = selObj();
    pushUndo();
    drag.mode = 'move';
    drag.x0 = obj.x; drag.y0 = obj.y;
    drag.px0 = p.x; drag.py0 = p.y;
    refreshLayers();
    refreshProps();
    renderStage();
  } else {
    state.selection = null;
    drag.mode = null;
    refreshLayers();
    refreshProps();
    renderStage();
  }
});

stage.addEventListener('pointermove', (ev) => {
  if (!drag.mode) return;
  const obj = selObj();
  if (!obj) return;
  const p = stagePoint(ev);

  if (drag.mode === 'move') {
    obj.x = drag.x0 + (p.x - drag.px0);
    obj.y = drag.y0 + (p.y - drag.py0);
    if (ev.shiftKey) { // axis lock
      if (Math.abs(p.x - drag.px0) > Math.abs(p.y - drag.py0)) obj.y = drag.y0;
      else obj.x = drag.x0;
    }
  } else if (drag.mode === 'rotate') {
    const ang = Math.atan2(p.y - obj.y, p.x - obj.x);
    let rot = drag.rot0 + (ang - drag.ang0);
    if (ev.shiftKey) rot = Math.round(rot / (Math.PI / 12)) * (Math.PI / 12); // 15° snap
    obj.rot = rot;
  } else if (drag.mode === 'scale') {
    const l = toLocal(obj, p.x, p.y); // uses current rot; scale from unrotated coords
    const cornerX = drag.corner === 1 || drag.corner === 2 ? drag.hw : -drag.hw;
    const cornerY = drag.corner === 2 || drag.corner === 3 ? drag.hh : -drag.hh;
    let nsx = l.ux / cornerX;
    let nsy = l.uy / cornerY;
    if (ev.shiftKey) { // uniform, keep sign
      const u = Math.max(Math.abs(nsx), Math.abs(nsy));
      nsx = Math.sign(nsx || 1) * u;
      nsy = Math.sign(nsy || 1) * u;
    }
    const MIN = 0.01;
    obj.sx = Math.abs(nsx) < MIN ? Math.sign(nsx || 1) * MIN : nsx;
    obj.sy = Math.abs(nsy) < MIN ? Math.sign(nsy || 1) * MIN : nsy;
  }
  refreshProps();
  renderStage();
});

stage.addEventListener('pointerup', () => {
  if (drag.mode) {
    if (drag.mode === 'move') { const o = selObj(); if (o) snapObj(o); }
    drag.mode = null;
    commitLight();
  }
});

stage.addEventListener('dblclick', (ev) => {
  // cycle selection through overlapping objects
  const p = stagePoint(ev);
  const f = curFrame();
  const hits = [];
  f.layers.forEach((layer, li) => {
    if (!layer.visible || layer.locked) return;
    layer.objects.forEach((obj, oi) => {
      const a = assetOf(obj);
      if (!a) return;
      const l = toLocal(obj, p.x, p.y);
      if (Math.abs(l.x) <= a.w / 2 && Math.abs(l.y) <= a.h / 2) hits.push({ layer: li, index: oi });
    });
  });
  if (hits.length < 2) return;
  const cur = hits.findIndex((h) => state.selection && h.layer === state.selection.layer && h.index === state.selection.index);
  state.selection = hits[(cur + 1) % hits.length];
  state.activeLayer = state.selection.layer;
  refreshLayers(); refreshProps(); renderStage();
});

/* ------------------------------------------------------------------ *
 * Mutation entry point — call after any model change to sync UI.
 * ------------------------------------------------------------------ */

function commitLight() {  // stage + thumbnail + props (cheap path used during/after drags)
  renderStage();
  renderThumb(state.current);
  refreshProps();
}

function refreshAll() {
  clampState();
  resizeStageToProject();
  renderStage();
  rebuildTimeline();
  refreshLayers();
  refreshProps();
  refreshAssets();
  refreshFrameLabel();
}

function clampState() {
  state.current = Math.max(0, Math.min(state.current, state.frames.length - 1));
  state.activeLayer = Math.max(0, Math.min(state.activeLayer, curFrame().layers.length - 1));
  const s = state.selection;
  if (s) {
    const f = curFrame();
    if (!f.layers[s.layer] || !f.layers[s.layer].objects[s.index]) state.selection = null;
  }
}

/* ------------------------------------------------------------------ *
 * Asset library
 * ------------------------------------------------------------------ */

function loadImageFromDataURL(dataURL) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image'));
    img.src = dataURL;
  });
}

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

async function addAsset(name, dataURL) {
  const img = await loadImageFromDataURL(dataURL);
  const id = 'a' + assetSeq++;
  state.assets.set(id, { id, name, dataURL, img, w: img.naturalWidth, h: img.naturalHeight });
  return id;
}

function assetInUse(id) {
  return state.frames.some((f) => f.layers.some((l) => l.objects.some((o) => o.asset === id)));
}

function refreshAssets() {
  const list = $('asset-list');
  list.innerHTML = '';
  for (const a of state.assets.values()) {
    const div = document.createElement('div');
    div.className = 'asset-item' + (state.selectedAsset === a.id ? ' selected' : '');
    const th = document.createElement('canvas');
    const scale = Math.min(96 / a.w, 56 / a.h, 1);
    th.width = Math.max(1, Math.round(a.w * scale));
    th.height = Math.max(1, Math.round(a.h * scale));
    th.getContext('2d').drawImage(a.img, 0, 0, th.width, th.height);
    const nm = document.createElement('div');
    nm.className = 'asset-name';
    nm.textContent = a.name;
    nm.title = `${a.name} (${a.w}×${a.h})`;
    div.append(th, nm);
    div.addEventListener('click', () => { state.selectedAsset = a.id; refreshAssets(); });
    div.addEventListener('dblclick', () => { state.selectedAsset = a.id; placeSelectedAsset(false); });
    list.appendChild(div);
  }
}

function placeSelectedAsset(allFrames, atX, atY) {
  const id = state.selectedAsset;
  if (!id || !state.assets.has(id)) { alert('Select an asset in the library first.'); return; }
  pushUndo();
  const cx = atX == null ? state.project.width / 2 : atX;
  const cy = atY == null ? state.project.height / 2 : atY;
  if (allFrames) {
    state.frames.forEach((f, fi) => {
      const li = Math.min(state.activeLayer, f.layers.length - 1);
      f.layers[li].objects.push(makeObj(id, cx, cy));
      renderThumb(fi);
    });
  } else {
    curLayer().objects.push(makeObj(id, cx, cy));
    state.selection = { layer: state.activeLayer, index: curLayer().objects.length - 1 };
  }
  refreshLayers(); refreshProps(); renderStage(); renderThumb(state.current);
  if (allFrames) rebuildTimeline();
}

function deleteSelectedAsset() {
  const id = state.selectedAsset;
  if (!id) return;
  if (assetInUse(id)) { alert('Asset is used by objects in one or more frames. Delete those objects first.'); return; }
  state.assets.delete(id);
  state.selectedAsset = null;
  refreshAssets();
}

/* ------------------------------------------------------------------ *
 * Import images
 * ------------------------------------------------------------------ */

function sortFiles(files) {
  return [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

async function importFiles(files, mode, dropPoint) {
  const images = sortFiles(files).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(f.name));
  if (!images.length) return;

  const pristine = projectIsPristine();
  pushUndo();

  const ids = [];
  for (const file of images) {
    try {
      const dataURL = await readFileAsDataURL(file);
      ids.push(await addAsset(file.name.replace(/\.[^.]+$/, ''), dataURL));
    } catch (e) {
      console.warn('Skipping', file.name, e);
    }
  }
  if (!ids.length) { refreshAssets(); return; }

  if (mode === 'frames') {
    // Fresh project: adopt the first image's dimensions as the canvas size.
    if (pristine) {
      const first = state.assets.get(ids[0]);
      state.project.width = first.w;
      state.project.height = first.h;
      $('inp-width').value = first.w;
      $('inp-height').value = first.h;
      state.frames = [];
    }
    const cx = state.project.width / 2, cy = state.project.height / 2;
    for (const id of ids) {
      const f = newFrame();
      f.layers[0].objects.push(makeObj(id, cx, cy));
      state.frames.push(f);
    }
    state.current = state.frames.length - ids.length;
  } else {
    // Library mode: optionally place at the drop point on the current frame.
    if (dropPoint) {
      ids.forEach((id, i) => {
        curLayer().objects.push(makeObj(id, dropPoint.x + i * 14, dropPoint.y + i * 14));
      });
      state.selection = { layer: state.activeLayer, index: curLayer().objects.length - 1 };
    }
    state.selectedAsset = ids[ids.length - 1];
  }
  refreshAll();
}

/* ------------------------------------------------------------------ *
 * Frames
 * ------------------------------------------------------------------ */

function layerNamesOf(frame) { return frame.layers.map((l) => l.name); }

function frameAdd() {
  pushUndo();
  state.frames.splice(state.current + 1, 0, newFrame(layerNamesOf(curFrame())));
  state.current++;
  state.selection = null;
  refreshAll();
}

function frameDuplicate() {
  pushUndo();
  state.frames.splice(state.current + 1, 0, JSON.parse(JSON.stringify(curFrame())));
  state.current++;
  state.selection = null;
  refreshAll();
}

function frameDelete() {
  if (state.frames.length <= 1) { alert('A project needs at least one frame.'); return; }
  pushUndo();
  state.frames.splice(state.current, 1);
  state.current = Math.min(state.current, state.frames.length - 1);
  state.selection = null;
  refreshAll();
}

function frameMove(dir) {
  const to = state.current + dir;
  if (to < 0 || to >= state.frames.length) return;
  pushUndo();
  const [f] = state.frames.splice(state.current, 1);
  state.frames.splice(to, 0, f);
  state.current = to;
  refreshAll();
}

function gotoFrame(i, keepSelection) {
  state.current = Math.max(0, Math.min(i, state.frames.length - 1));
  if (!keepSelection) state.selection = null;
  clampState();
  renderStage();
  refreshLayers();
  refreshProps();
  refreshFrameLabel();
  markTimelineCurrent();
}

function refreshFrameLabel() {
  $('frame-label').textContent = `Frame ${state.current + 1} / ${state.frames.length}`;
}

/* ------------------------------------------------------------------ *
 * Timeline (thumbnails)
 * ------------------------------------------------------------------ */

const THUMB_H = 56;

function rebuildTimeline() {
  const tl = $('timeline');
  tl.innerHTML = '';
  state.frames.forEach((f, i) => {
    const item = document.createElement('div');
    item.className = 'tl-frame' + (i === state.current ? ' current' : '');
    const c = document.createElement('canvas');
    const ratio = state.project.width / state.project.height;
    c.height = THUMB_H;
    c.width = Math.max(24, Math.round(THUMB_H * ratio));
    const num = document.createElement('div');
    num.className = 'tl-num';
    num.textContent = i + 1;
    item.append(c, num);
    item.addEventListener('click', () => gotoFrame(i));
    tl.appendChild(item);
    paintThumb(c, i);
  });
  markTimelineCurrent();
}

function paintThumb(canvas, frameIndex) {
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = !pixelMode;
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#222329';
  g.fillRect(0, 0, canvas.width, canvas.height);
  const s = Math.min(canvas.width / state.project.width, canvas.height / state.project.height);
  g.save();
  g.scale(s, s);
  drawFrame(g, frameIndex, 1);
  g.restore();
}

function renderThumb(frameIndex) {
  const item = $('timeline').children[frameIndex];
  if (item) paintThumb(item.querySelector('canvas'), frameIndex);
}

function markTimelineCurrent() {
  [...$('timeline').children].forEach((el, i) => {
    el.classList.toggle('current', i === state.current);
    if (i === state.current) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}

/* ------------------------------------------------------------------ *
 * Layers panel
 * ------------------------------------------------------------------ */

function refreshLayers() {
  const list = $('layer-list');
  list.innerHTML = '';
  const f = curFrame();
  // display top layer first
  for (let li = f.layers.length - 1; li >= 0; li--) {
    const layer = f.layers[li];
    const item = document.createElement('div');
    item.className = 'layer-item' + (li === state.activeLayer ? ' active' : '');

    const head = document.createElement('div');
    head.className = 'layer-head';

    const eye = document.createElement('span');
    eye.className = 'layer-toggle' + (layer.visible ? '' : ' off');
    eye.textContent = '👁';
    eye.title = 'Toggle visibility';
    eye.addEventListener('click', (e) => {
      e.stopPropagation();
      layer.visible = !layer.visible;
      refreshLayers(); renderStage(); renderThumb(state.current);
    });

    const lock = document.createElement('span');
    lock.className = 'layer-toggle' + (layer.locked ? '' : ' off');
    lock.textContent = '🔒';
    lock.title = 'Toggle lock (locked layers ignore clicks)';
    lock.addEventListener('click', (e) => {
      e.stopPropagation();
      layer.locked = !layer.locked;
      refreshLayers();
    });

    const name = document.createElement('span');
    name.className = 'layer-name';
    name.textContent = layer.name;
    name.title = 'Double-click to rename';
    name.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const nn = prompt('Layer name:', layer.name);
      if (nn) { layer.name = nn; refreshLayers(); }
    });

    head.append(eye, lock, name);
    item.appendChild(head);

    if (layer.objects.length) {
      const chips = document.createElement('div');
      chips.className = 'layer-objs';
      layer.objects.forEach((obj, oi) => {
        const a = assetOf(obj);
        const chip = document.createElement('span');
        const sel = state.selection && state.selection.layer === li && state.selection.index === oi;
        chip.className = 'obj-chip' + (sel ? ' selected' : '');
        chip.textContent = a ? a.name : '?';
        chip.title = 'Click to select this object';
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          state.selection = { layer: li, index: oi };
          state.activeLayer = li;
          refreshLayers(); refreshProps(); renderStage();
        });
        chips.appendChild(chip);
      });
      item.appendChild(chips);
    }

    item.addEventListener('click', () => {
      state.activeLayer = li;
      refreshLayers();
    });
    list.appendChild(item);
  }
}

function layerAdd() {
  pushUndo();
  const f = curFrame();
  const idx = state.activeLayer + 1;
  f.layers.splice(idx, 0, newLayer('Layer ' + (f.layers.length + 1)));
  state.activeLayer = idx;
  refreshLayers();
}

function layerDelete() {
  const f = curFrame();
  if (f.layers.length <= 1) { alert('A frame needs at least one layer.'); return; }
  pushUndo();
  f.layers.splice(state.activeLayer, 1);
  state.activeLayer = Math.max(0, state.activeLayer - 1);
  state.selection = null;
  refreshLayers(); refreshProps(); renderStage(); renderThumb(state.current);
}

function layerMove(dir) {
  const f = curFrame();
  const to = state.activeLayer + dir;
  if (to < 0 || to >= f.layers.length) return;
  pushUndo();
  const [l] = f.layers.splice(state.activeLayer, 1);
  f.layers.splice(to, 0, l);
  if (state.selection && state.selection.layer === state.activeLayer) state.selection.layer = to;
  state.activeLayer = to;
  refreshLayers(); renderStage(); renderThumb(state.current);
}

/* ------------------------------------------------------------------ *
 * Properties panel
 * ------------------------------------------------------------------ */

function refreshProps() {
  const obj = selObj();
  $('props-empty').hidden = !!obj;
  $('props-form').hidden = !obj;
  if (!obj) return;
  const set = (id, v) => { const el = $(id); if (document.activeElement !== el) el.value = v; };
  set('prop-x', Math.round(obj.x * 10) / 10);
  set('prop-y', Math.round(obj.y * 10) / 10);
  set('prop-rot', Math.round((obj.rot * 180) / Math.PI * 10) / 10);
  set('prop-sx', Math.round(obj.sx * 100) / 100);
  set('prop-sy', Math.round(obj.sy * 100) / 100);
  set('prop-op', obj.opacity);
}

function bindProp(id, apply) {
  $(id).addEventListener('change', () => {
    const obj = selObj();
    if (!obj) return;
    pushUndo();
    apply(obj, parseFloat($(id).value) || 0);
    commitLight();
  });
  if (id === 'prop-op') { // live preview for the opacity slider
    $(id).addEventListener('input', () => {
      const obj = selObj();
      if (!obj) return;
      obj.opacity = parseFloat($(id).value);
      renderStage();
    });
  }
}

function objDelete() {
  const s = state.selection;
  if (!s) return;
  pushUndo();
  curFrame().layers[s.layer].objects.splice(s.index, 1);
  state.selection = null;
  refreshLayers(); refreshProps(); renderStage(); renderThumb(state.current);
}

function objDuplicate() {
  const obj = selObj();
  if (!obj) return;
  pushUndo();
  const copy = JSON.parse(JSON.stringify(obj));
  copy.x += 16; copy.y += 16;
  const layer = curFrame().layers[state.selection.layer];
  layer.objects.push(copy);
  state.selection = { layer: state.selection.layer, index: layer.objects.length - 1 };
  refreshLayers(); refreshProps(); renderStage(); renderThumb(state.current);
}

function objReorder(toFront) {
  const s = state.selection;
  if (!s) return;
  pushUndo();
  const objs = curFrame().layers[s.layer].objects;
  const [o] = objs.splice(s.index, 1);
  if (toFront) { objs.push(o); s.index = objs.length - 1; }
  else { objs.unshift(o); s.index = 0; }
  refreshLayers(); renderStage(); renderThumb(state.current);
}

function objCopyToFrames(all) {
  const obj = selObj();
  if (!obj) return;
  pushUndo();
  const li = state.selection.layer;
  const copyInto = (fi) => {
    const f = state.frames[fi];
    const target = f.layers[Math.min(li, f.layers.length - 1)];
    target.objects.push(JSON.parse(JSON.stringify(obj)));
    renderThumb(fi);
  };
  if (all) {
    state.frames.forEach((_, fi) => { if (fi !== state.current) copyInto(fi); });
  } else {
    if (state.current + 1 >= state.frames.length) { alert('This is the last frame.'); state.undoStack.pop(); return; }
    copyInto(state.current + 1);
  }
}

/* ------------------------------------------------------------------ *
 * Zoom
 * ------------------------------------------------------------------ */

function setZoom(z) {
  state.zoom = Math.max(0.05, Math.min(16, z));
  stage.style.width = state.project.width * state.zoom + 'px';
  stage.style.height = state.project.height * state.zoom + 'px';
  $('zoom-label').textContent = Math.round(state.zoom * 100) + '%';
  renderStage();
}

function zoomFit() {
  const wrap = $('stage-wrap');
  const pad = 40;
  const z = Math.min(
    (wrap.clientWidth - pad) / state.project.width,
    (wrap.clientHeight - pad) / state.project.height
  );
  setZoom(Math.min(z, 4));
}

function zoomAt(z, clientX, clientY) {
  // keep the stage point under the cursor stationary while zooming
  const wrap = $('stage-wrap');
  const r0 = stage.getBoundingClientRect();
  const fx = (clientX - r0.left) / r0.width;
  const fy = (clientY - r0.top) / r0.height;
  setZoom(z);
  const r1 = stage.getBoundingClientRect();
  wrap.scrollLeft += (r1.left + fx * r1.width) - clientX;
  wrap.scrollTop += (r1.top + fy * r1.height) - clientY;
}

$('stage-wrap').addEventListener('wheel', (e) => {
  // trackpad pinch arrives as ctrlKey+wheel; also support Ctrl/Cmd+scroll
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  zoomAt(state.zoom * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
}, { passive: false });

function resizeStageToProject() {
  stage.width = state.project.width;
  stage.height = state.project.height;
  buildChecker();
  setZoom(state.zoom);
}

/* ------------------------------------------------------------------ *
 * Playback
 * ------------------------------------------------------------------ */

let playTimer = null;

function setPlaying(on) {
  state.playing = on;
  $('btn-play').textContent = on ? '⏸' : '▶';
  if (playTimer) { clearInterval(playTimer); playTimer = null; }
  if (on) {
    state.selection = null;
    refreshProps();
    playTimer = setInterval(() => {
      let next = state.current + 1;
      if (next >= state.frames.length) {
        if ($('inp-loop').checked) next = 0;
        else { setPlaying(false); return; }
      }
      state.current = next;
      renderStage();
      refreshFrameLabel();
      markTimelineCurrent();
    }, 1000 / state.project.fps);
  } else {
    refreshLayers();
    renderStage();
  }
}

/* ------------------------------------------------------------------ *
 * Export — clean render, PNG sequence in a ZIP, sprite sheet.
 * ------------------------------------------------------------------ */

function renderClean(frameIndex) {
  const c = document.createElement('canvas');
  c.width = state.project.width;
  c.height = state.project.height;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = !pixelMode;
  drawFrame(g, frameIndex, 1);
  return c;
}

function canvasToU8(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) return reject(new Error('PNG encode failed'));
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, 'image/png');
  });
}

/* --- minimal ZIP writer (method 0 = stored, no compression) --- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

function buildZip(files) { // files: [{name, data: Uint8Array}]
  const enc = new TextEncoder();
  const { time, date } = dosDateTime(new Date());
  const parts = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const crc = crc32(f.data);
    const lfh = new DataView(new ArrayBuffer(30));
    lfh.setUint32(0, 0x04034b50, true);
    lfh.setUint16(4, 20, true);          // version needed
    lfh.setUint16(6, 0x0800, true);      // UTF-8 names
    lfh.setUint16(8, 0, true);           // method: stored
    lfh.setUint16(10, time, true);
    lfh.setUint16(12, date, true);
    lfh.setUint32(14, crc, true);
    lfh.setUint32(18, f.data.length, true);
    lfh.setUint32(22, f.data.length, true);
    lfh.setUint16(26, nameBytes.length, true);
    lfh.setUint16(28, 0, true);
    parts.push(lfh.buffer, nameBytes, f.data);

    const cdh = new DataView(new ArrayBuffer(46));
    cdh.setUint32(0, 0x02014b50, true);
    cdh.setUint16(4, 20, true);
    cdh.setUint16(6, 20, true);
    cdh.setUint16(8, 0x0800, true);
    cdh.setUint16(10, 0, true);
    cdh.setUint16(12, time, true);
    cdh.setUint16(14, date, true);
    cdh.setUint32(16, crc, true);
    cdh.setUint32(20, f.data.length, true);
    cdh.setUint32(24, f.data.length, true);
    cdh.setUint16(28, nameBytes.length, true);
    cdh.setUint32(42, offset, true);
    central.push(cdh.buffer, nameBytes);

    offset += 30 + nameBytes.length + f.data.length;
  }

  const centralSize = central.reduce((s, b) => s + (b.byteLength || b.length), 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, files.length, true);
  eocd.setUint16(10, files.length, true);
  eocd.setUint32(12, centralSize, true);
  eocd.setUint32(16, offset, true);
  return new Blob([...parts, ...central, eocd.buffer], { type: 'application/zip' });
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function exportSequence() {
  const btn = $('btn-export-seq');
  btn.disabled = true;
  btn.textContent = 'Exporting…';
  try {
    const files = [];
    const pad = String(state.frames.length).length > 4 ? String(state.frames.length).length : 4;
    for (let i = 0; i < state.frames.length; i++) {
      const data = await canvasToU8(renderClean(i));
      files.push({ name: `${state.project.name}_${String(i).padStart(pad, '0')}.png`, data });
    }
    download(buildZip(files), `${state.project.name}_frames.zip`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Export PNG Sequence';
  }
}

async function exportSpriteSheet() {
  const n = state.frames.length;
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const W = state.project.width, H = state.project.height;
  const sheet = document.createElement('canvas');
  sheet.width = cols * W;
  sheet.height = rows * H;
  const g = sheet.getContext('2d');
  for (let i = 0; i < n; i++) {
    g.drawImage(renderClean(i), (i % cols) * W, Math.floor(i / cols) * H);
  }
  const png = await canvasToU8(sheet);
  const meta = {
    frameWidth: W, frameHeight: H, frames: n, columns: cols, rows,
    fps: state.project.fps,
    frameRects: Array.from({ length: n }, (_, i) => ({ x: (i % cols) * W, y: Math.floor(i / cols) * H, w: W, h: H })),
  };
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta, null, 2));
  download(buildZip([
    { name: `${state.project.name}_sheet.png`, data: png },
    { name: `${state.project.name}_sheet.json`, data: metaBytes },
  ]), `${state.project.name}_sheet.zip`);
}

/* ------------------------------------------------------------------ *
 * Persistence — the project auto-saves to localStorage every few
 * seconds and is restored on launch, so there is no Open/Save UI.
 * (Dropping an exported .json onto the stage still loads it.)
 * ------------------------------------------------------------------ */

const AUTOSAVE_KEY = 'frameforge-autosave';
let lastSavedSig = '';
let autosaveFailed = false;

function serializeProject() {
  return {
    app: 'frame-forge',
    version: 1,
    project: state.project,
    assets: [...state.assets.values()].map((a) => ({ id: a.id, name: a.name, dataURL: a.dataURL })),
    frames: state.frames,
  };
}

function projectSig() {
  // cheap change detector: asset pixel data never changes after import,
  // so ids stand in for the (potentially huge) dataURLs
  return JSON.stringify({ p: state.project, f: state.frames, a: [...state.assets.keys()] });
}

function autosave() {
  const sig = projectSig();
  if (sig === lastSavedSig) return;
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(serializeProject()));
    lastSavedSig = sig;
    autosaveFailed = false;
  } catch (e) {
    if (!autosaveFailed) console.warn('Autosave failed — project may exceed browser storage quota.', e);
    autosaveFailed = true;
  }
}

setInterval(autosave, 4000);

async function loadProject(json) {
  const data = JSON.parse(json);
  if (data.app !== 'frame-forge') throw new Error('Not a Frame Forge project file.');
  state.assets.clear();
  for (const a of data.assets) {
    const img = await loadImageFromDataURL(a.dataURL);
    state.assets.set(a.id, { ...a, img, w: img.naturalWidth, h: img.naturalHeight });
    const num = parseInt(a.id.slice(1), 10);
    if (num >= assetSeq) assetSeq = num + 1;
  }
  state.project = data.project;
  state.frames = data.frames;
  state.current = 0;
  state.activeLayer = 0;
  state.selection = null;
  state.selectedAsset = null;
  state.undoStack.length = 0;
  state.redoStack.length = 0;
  $('inp-width').value = state.project.width;
  $('inp-height').value = state.project.height;
  $('inp-fps').value = state.project.fps;
  refreshAll();
  zoomFit();
}

/* ------------------------------------------------------------------ *
 * New project modal
 * ------------------------------------------------------------------ */

function openNewModal() { $('modal-backdrop').hidden = false; $('new-name').focus(); }
function closeNewModal() { $('modal-backdrop').hidden = true; }

function createProject() {
  const name = $('new-name').value.trim() || 'animation';
  const w = Math.max(1, parseInt($('new-width').value, 10) || 512);
  const h = Math.max(1, parseInt($('new-height').value, 10) || 512);
  const nFrames = Math.max(1, parseInt($('new-frames').value, 10) || 1);
  const fps = Math.max(1, parseInt($('new-fps').value, 10) || 12);

  state.project = { name, width: w, height: h, fps };
  state.assets.clear();
  state.frames = Array.from({ length: nFrames }, () => newFrame());
  state.current = 0;
  state.activeLayer = 0;
  state.selection = null;
  state.selectedAsset = null;
  state.undoStack.length = 0;
  state.redoStack.length = 0;
  assetSeq = 1;

  $('inp-width').value = w;
  $('inp-height').value = h;
  $('inp-fps').value = fps;
  closeNewModal();
  refreshAll();
  zoomFit();
}

/* ------------------------------------------------------------------ *
 * Drag & drop
 * ------------------------------------------------------------------ */

const stageWrap = $('stage-wrap');

['dragenter', 'dragover'].forEach((t) =>
  stageWrap.addEventListener(t, (e) => {
    e.preventDefault();
    stageWrap.classList.add('drop-active');
  })
);
stageWrap.addEventListener('dragleave', (e) => {
  if (e.target === stageWrap) stageWrap.classList.remove('drop-active');
});
stageWrap.addEventListener('drop', async (e) => {
  e.preventDefault();
  stageWrap.classList.remove('drop-active');
  const files = [...e.dataTransfer.files];
  if (!files.length) return;
  const proj = files.find((f) => f.name.endsWith('.json'));
  if (proj) {
    try { await loadProject(await proj.text()); } catch (err) { alert('Could not open project: ' + err.message); }
    return;
  }
  const p = e.target === stage ? stagePoint(e) : { x: state.project.width / 2, y: state.project.height / 2 };
  importFiles(files, 'library', p);
});

/* ------------------------------------------------------------------ *
 * Keyboard shortcuts
 * ------------------------------------------------------------------ */

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  const mod = e.metaKey || e.ctrlKey;

  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (mod && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    if (e.shiftKey) frameDuplicate(); else objDuplicate();
    return;
  }
  if (mod && e.key.toLowerCase() === 'c') {
    const obj = selObj();
    if (obj) { state.clipboard = JSON.stringify(obj); e.preventDefault(); }
    return;
  }
  if (mod && e.key.toLowerCase() === 'v') {
    if (state.clipboard) {
      e.preventDefault();
      pushUndo();
      const copy = JSON.parse(state.clipboard);
      curLayer().objects.push(copy);
      state.selection = { layer: state.activeLayer, index: curLayer().objects.length - 1 };
      refreshLayers(); refreshProps(); renderStage(); renderThumb(state.current);
    }
    return;
  }
  if (mod) return; // don't hijack remaining browser shortcuts (Cmd+-, Cmd+= zoom, etc.)

  switch (e.key) {
    case ' ':
      e.preventDefault();
      setPlaying(!state.playing);
      break;
    case 'Delete':
    case 'Backspace':
      e.preventDefault();
      objDelete();
      break;
    case ',': gotoFrame(state.current - 1); break;
    case '.': gotoFrame(state.current + 1); break;
    case 'Home': gotoFrame(0); break;
    case 'End': gotoFrame(state.frames.length - 1); break;
    case 'o': case 'O':
      state.onion = !state.onion;
      $('btn-onion').classList.toggle('primary', state.onion);
      renderStage();
      break;
    case 'f': case 'F': zoomFit(); break;
    case '+': case '=': setZoom(state.zoom * 1.25); break;
    case '-': case '_': setZoom(state.zoom / 1.25); break;
    case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': {
      const obj = selObj();
      if (!obj) break;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      pushUndo();
      if (e.key === 'ArrowLeft') obj.x -= step;
      if (e.key === 'ArrowRight') obj.x += step;
      if (e.key === 'ArrowUp') obj.y -= step;
      if (e.key === 'ArrowDown') obj.y += step;
      commitLight();
      break;
    }
  }
});

/* ------------------------------------------------------------------ *
 * Wire up UI
 * ------------------------------------------------------------------ */

let importMode = 'library';

$('btn-new').addEventListener('click', openNewModal);
$('new-cancel').addEventListener('click', closeNewModal);
$('new-create').addEventListener('click', createProject);
$('modal-backdrop').addEventListener('click', (e) => { if (e.target === $('modal-backdrop')) closeNewModal(); });

$('btn-import-frames').addEventListener('click', () => { importMode = 'frames'; $('file-images').click(); });
$('btn-import-library').addEventListener('click', () => { importMode = 'library'; $('file-images').click(); });
$('file-images').addEventListener('change', (e) => {
  importFiles([...e.target.files], importMode);
  e.target.value = '';
});

$('btn-export-seq').addEventListener('click', exportSequence);
$('btn-export-sheet').addEventListener('click', exportSpriteSheet);

$('btn-undo').addEventListener('click', undo);
$('btn-redo').addEventListener('click', redo);
$('btn-onion').addEventListener('click', () => {
  state.onion = !state.onion;
  $('btn-onion').classList.toggle('primary', state.onion);
  renderStage();
});

function applyPixelMode() {
  document.body.classList.toggle('pixel-mode', pixelMode);
  $('btn-pixel').classList.toggle('primary', pixelMode);
  renderStage();
  rebuildTimeline();
}
$('btn-pixel').addEventListener('click', () => {
  pixelMode = !pixelMode;
  localStorage.setItem('frameforge-pixelmode', pixelMode ? '1' : '0');
  applyPixelMode();
});
if (pixelMode) applyPixelMode();

$('btn-resize').addEventListener('click', () => {
  const w = Math.max(1, parseInt($('inp-width').value, 10) || state.project.width);
  const h = Math.max(1, parseInt($('inp-height').value, 10) || state.project.height);
  state.project.width = w;
  state.project.height = h;
  refreshAll();
  zoomFit();
});

$('btn-zoom-in').addEventListener('click', () => setZoom(state.zoom * 1.25));
$('btn-zoom-out').addEventListener('click', () => setZoom(state.zoom / 1.25));
$('btn-zoom-fit').addEventListener('click', zoomFit);

$('btn-place').addEventListener('click', () => placeSelectedAsset(false));
$('btn-place-all').addEventListener('click', () => placeSelectedAsset(true));
$('btn-asset-delete').addEventListener('click', deleteSelectedAsset);

$('btn-first').addEventListener('click', () => gotoFrame(0));
$('btn-prev').addEventListener('click', () => gotoFrame(state.current - 1));
$('btn-next').addEventListener('click', () => gotoFrame(state.current + 1));
$('btn-last').addEventListener('click', () => gotoFrame(state.frames.length - 1));
$('btn-play').addEventListener('click', () => setPlaying(!state.playing));
$('inp-fps').addEventListener('change', () => {
  state.project.fps = Math.max(1, Math.min(120, parseInt($('inp-fps').value, 10) || 12));
  if (state.playing) { setPlaying(false); setPlaying(true); }
});

$('btn-frame-add').addEventListener('click', frameAdd);
$('btn-frame-dup').addEventListener('click', frameDuplicate);
$('btn-frame-del').addEventListener('click', frameDelete);
$('btn-frame-left').addEventListener('click', () => frameMove(-1));
$('btn-frame-right').addEventListener('click', () => frameMove(1));

$('btn-layer-add').addEventListener('click', layerAdd);
$('btn-layer-del').addEventListener('click', layerDelete);
$('btn-layer-up').addEventListener('click', () => layerMove(1));
$('btn-layer-down').addEventListener('click', () => layerMove(-1));

bindProp('prop-x', (o, v) => { o.x = v; });
bindProp('prop-y', (o, v) => { o.y = v; });
bindProp('prop-rot', (o, v) => { o.rot = (v * Math.PI) / 180; });
bindProp('prop-sx', (o, v) => { o.sx = v || 0.01; });
bindProp('prop-sy', (o, v) => { o.sy = v || 0.01; });
bindProp('prop-op', (o, v) => { o.opacity = Math.max(0, Math.min(1, v)); });

$('btn-flip-h').addEventListener('click', () => { const o = selObj(); if (o) { pushUndo(); o.sx = -o.sx; commitLight(); } });
$('btn-flip-v').addEventListener('click', () => { const o = selObj(); if (o) { pushUndo(); o.sy = -o.sy; commitLight(); } });
$('btn-obj-front').addEventListener('click', () => objReorder(true));
$('btn-obj-back').addEventListener('click', () => objReorder(false));
$('btn-obj-dup').addEventListener('click', objDuplicate);
$('btn-obj-del').addEventListener('click', objDelete);
$('btn-copy-next').addEventListener('click', () => objCopyToFrames(false));
$('btn-copy-all').addEventListener('click', () => objCopyToFrames(true));

/* ---- resizable library panel ---- */
{
  const splitter = $('splitter');
  const panel = $('assets-panel');
  const LIB_W_KEY = 'frameforge-libwidth';
  const saved = parseInt(localStorage.getItem(LIB_W_KEY), 10);
  if (saved) panel.style.width = Math.max(140, Math.min(saved, window.innerWidth * 0.6)) + 'px';

  splitter.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    splitter.setPointerCapture(e.pointerId);
    splitter.classList.add('dragging');
    const startX = e.clientX;
    const startW = panel.getBoundingClientRect().width;
    const onMove = (ev) => {
      panel.style.width = Math.max(140, Math.min(startW + ev.clientX - startX, window.innerWidth * 0.6)) + 'px';
    };
    const onUp = () => {
      splitter.classList.remove('dragging');
      splitter.removeEventListener('pointermove', onMove);
      splitter.removeEventListener('pointerup', onUp);
      localStorage.setItem(LIB_W_KEY, Math.round(panel.getBoundingClientRect().width));
    };
    splitter.addEventListener('pointermove', onMove);
    splitter.addEventListener('pointerup', onUp);
  });
}

window.addEventListener('beforeunload', (e) => {
  autosave();
  // only nag if we could NOT persist the work
  if (autosaveFailed && !projectIsPristine()) { e.preventDefault(); e.returnValue = ''; }
});

/* ------------------------------------------------------------------ *
 * Boot — restore the autosaved project if there is one
 * ------------------------------------------------------------------ */

buildChecker();
(async () => {
  const saved = localStorage.getItem(AUTOSAVE_KEY);
  if (saved) {
    try {
      await loadProject(saved);
      lastSavedSig = projectSig();
      return;
    } catch (e) {
      console.warn('Could not restore autosaved project:', e);
    }
  }
  refreshAll();
  zoomFit();
})();
