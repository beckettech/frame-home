// Where today's love notes sit. Pure: no DOM, no note text.
// A drag is {day, items:[{id, x, y}]}. The old single {id, day, x, y} record still loads.
export var PLACE_KEY = 'note.place';
export function noteKey(n) {
  if (n && n.id) return String(n.id);
  var s = (n && n.from || '') + '|' + (n && n.text || ''), h = 2166136261;
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return 'h' + h.toString(16);
}
export function localDay(d) { var m = d.getMonth() + 1, x = d.getDate(); return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (x < 10 ? '0' : '') + x; }
export function overlap(a, b) {
  var x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return x > 0 && y > 0 ? x * y : 0;
}
function inside(r, board) { return r.x >= board.x && r.y >= board.y && r.x + r.w <= board.x + board.w + 0.5 && r.y + r.h <= board.y + board.h + 0.5; }
function clear(r, board, obstacles) { if (!inside(r, board)) return false; for (var i = 0; i < obstacles.length; i++) if (overlap(r, obstacles[i]) > 0) return false; return true; }
// Prefer an empty day cell or blank week column. If nothing fits, the least-overlapping spot at a smaller size.
export function placeNote(board, obstacles, size, cells) {
  obstacles = obstacles || []; cells = cells || []; size = size || { w: 148, h: 64 };
  var i, c, w, h, sc, r, got;
  for (i = 0; i < cells.length; i++) {
    c = cells[i]; if (c.w < 48 || c.h < 36) continue;
    w = Math.min(size.w, c.w - 8); h = Math.min(size.h, c.h - 8); sc = Math.min(w / size.w, h / size.h);
    if (sc < 0.62) continue;
    r = { x: c.x + 4, y: c.y + 4, w: w, h: h };
    if (clear(r, board, obstacles)) return { x: r.x, y: r.y, scale: Math.round(sc * 100) / 100 };
  }
  var step = 24, best = null, bestArea = Infinity;
  function consider(rect, scale) {
    if (!inside(rect, board)) return null;
    var area = 0; for (var k = 0; k < obstacles.length; k++) area += overlap(rect, obstacles[k]);
    if (area === 0) return { x: rect.x, y: rect.y, scale: scale, hit: 0 };
    if (area < bestArea) { bestArea = area; best = { x: rect.x, y: rect.y, scale: scale, hit: area }; }
    return null;
  }
  var y, x;
  for (y = board.y; y + size.h <= board.y + board.h + 0.5; y += step) for (x = board.x; x + size.w <= board.x + board.w + 0.5; x += step) { got = consider({ x: x, y: y, w: size.w, h: size.h }, 1); if (got) return got; }
  w = Math.round(size.w * 0.62); h = Math.round(size.h * 0.62);
  for (y = board.y; y + h <= board.y + board.h + 0.5; y += step) for (x = board.x; x + w <= board.x + board.w + 0.5; x += step) { got = consider({ x: x, y: y, w: w, h: h }, 0.62); if (got) return got; }
  if (best) return best;
  return { x: board.x, y: board.y, scale: 0.62, hit: obstacles.length ? 1 : 0 };
}
export function clampPos(x, y, w, h, board) {
  var maxX = board.x + Math.max(0, board.w - w), maxY = board.y + Math.max(0, board.h - h);
  return { x: Math.max(board.x, Math.min(maxX, x)), y: Math.max(board.y, Math.min(maxY, y)) };
}
// Full-size note. Clamp it onto the board; if that covers an obstacle, the nearest clear spot of the same size.
export function snapClear(x, y, w, h, board, obstacles) {
  obstacles = obstacles || [];
  var c = clampPos(x, y, w, h, board), r = { x: c.x, y: c.y, w: w, h: h };
  if (clear(r, board, obstacles)) return { x: r.x, y: r.y };
  var step = 16, best = null, bestD = Infinity, yy, xx, dx, dy, d;
  for (yy = board.y; yy + h <= board.y + board.h + 0.5; yy += step) {
    for (xx = board.x; xx + w <= board.x + board.w + 0.5; xx += step) {
      r = { x: xx, y: yy, w: w, h: h };
      if (!clear(r, board, obstacles)) continue;
      dx = xx - c.x; dy = yy - c.y; d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = { x: xx, y: yy }; }
    }
  }
  return best || { x: c.x, y: c.y };
}
export function moreLabel(n) { return '+' + n + (n === 1 ? ' note' : ' notes'); }
// Small +N chip. Bottom edge, right side first, so it can sit under a card and off the page dots.
export function loveChip(w, h, board, obstacles) {
  obstacles = obstacles || [];
  var y = board.y + board.h - h, x, k, r, hit;
  if (y < board.y || y + h > board.y + board.h + 0.5) return { id: 'chip', more: true };
  for (x = board.x + board.w - w - 12; x + 0.5 >= board.x; x -= 8) {
    r = { x: x, y: y, w: w, h: h };
    hit = false;
    for (k = 0; k < obstacles.length; k++) if (overlap(r, obstacles[k]) > 0) { hit = true; break; }
    if (!hit) return { id: 'chip', x: x, y: y };
  }
  return { id: 'chip', more: true };
}
// Bottom edge, left to right. A saved x,y stays when it is still clear.
// `grids` (the calendar and the photo) are off limits once the bottom row is full.
// A note that still has no clear spot is {id, more:true} for the +N chip, never stacked on the grid.
export function loveRow(items, w, h, board, obstacles, gap, grids) {
  gap = gap == null ? 12 : gap;
  obstacles = obstacles || [];
  grids = grids || [];
  items = items || [];
  var boxes = obstacles.slice(), placed = {}, i, it, id, ih, s;
  function high(item) { return item && typeof item.h === 'number' ? item.h : h; }
  function occupy(nid, px, py, ph) {
    placed[nid] = { id: nid, x: px, y: py };
    boxes.push({ x: px, y: py, w: w + gap, h: ph });
  }
  function hits(px, py, ph, extra) {
    var r = { x: px, y: py, w: w, h: ph }, k;
    if (py < board.y || px < board.x || px + w > board.x + board.w + 0.5 || py + ph > board.y + board.h + 0.5) return true;
    for (k = 0; k < boxes.length; k++) if (overlap(r, boxes[k]) > 0) return true;
    if (extra) for (k = 0; k < extra.length; k++) if (overlap(r, extra[k]) > 0) return true;
    return false;
  }
  var free = [];
  for (i = 0; i < items.length; i++) {
    it = items[i]; id = String(it.id); ih = high(it);
    if (typeof it.x === 'number' && typeof it.y === 'number') {
      s = snapClear(it.x, it.y, w, ih, board, boxes);
      occupy(id, s.x, s.y, ih);
    } else free.push(it);
  }
  function placeFree(item) {
    var ph = high(item), y0 = board.y + board.h - ph, x, y, nid = String(item.id);
    for (x = board.x; x + w <= board.x + board.w + 0.5; x += gap) if (!hits(x, y0, ph)) { occupy(nid, x, y0, ph); return; }
    for (y = y0 - 4; y + 0.5 >= board.y; y -= 8) {
      for (x = board.x; x + w <= board.x + board.w + 0.5; x += 12) if (!hits(x, y, ph, grids)) { occupy(nid, x, y, ph); return; }
    }
    placed[nid] = { id: nid, more: true };
  }
  for (i = 0; i < free.length; i++) placeFree(free[i]);
  var out = [];
  for (i = 0; i < items.length; i++) out.push(placed[String(items[i].id)]);
  return out;
}
export function loadPlace(raw, today, id) {
  if (!raw || raw.day !== today || String(raw.id) !== String(id)) return null;
  if (typeof raw.x !== 'number' || typeof raw.y !== 'number') return null;
  return { x: raw.x, y: raw.y };
}
export function savePlace(id, day, x, y) { return { id: String(id), day: day, x: x, y: y }; }
// One record for every note dropped today. A legacy single record is kept when a second note is saved.
export function putPlace(raw, day, id, x, y) {
  var items = [], i, it, sid = String(id);
  if (raw && raw.day === day && raw.items) {
    for (i = 0; i < raw.items.length; i++) {
      it = raw.items[i];
      if (it && String(it.id) !== sid && typeof it.x === 'number' && typeof it.y === 'number') items.push({ id: String(it.id), x: it.x, y: it.y });
    }
  } else if (raw && raw.day === day && raw.id != null && String(raw.id) !== sid && typeof raw.x === 'number' && typeof raw.y === 'number') {
    items.push({ id: String(raw.id), x: raw.x, y: raw.y });
  }
  items.push({ id: sid, x: x, y: y });
  return { day: day, items: items };
}
export function loadSpot(raw, today, id) {
  if (!raw || raw.day !== today) return null;
  if (raw.items) {
    var i, it, sid = String(id);
    for (i = 0; i < raw.items.length; i++) {
      it = raw.items[i];
      if (it && String(it.id) === sid && typeof it.x === 'number' && typeof it.y === 'number') return { x: it.x, y: it.y };
    }
    return null;
  }
  return loadPlace(raw, today, id);
}
// Newest candidate for today. A note that no source still lists is not kept.
export function pickHeld(cands, day) {
  var next = null, i, n;
  for (i = 0; i < (cands || []).length; i++) {
    n = cands[i];
    if (!n || !n.text || n.day !== day) continue;
    if (!next || n.at >= next.at) next = { id: n.id, from: n.from || '', text: n.text, at: n.at, day: day };
  }
  return next;
}
// Every note for today, oldest first, so the first one is the bottom-left of the row.
export function pickRow(cands, day) {
  var out = [], seen = {}, i, n;
  for (i = 0; i < (cands || []).length; i++) {
    n = cands[i];
    if (!n || !n.text || n.day !== day || seen[n.id]) continue;
    seen[n.id] = 1;
    out.push({ id: n.id, from: n.from || '', text: n.text, at: n.at, day: day });
  }
  out.sort(function (a, b) { return a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
  return out;
}

// Post-it pile spot for a note id (Alex 11/9): stable colour, tilt (+-3..6 deg) and offset from an FNV-1a hash of the id.
// The offset keeps the rotated note (bounding box <= n * 1.11 at 6 deg) 8px inside `box`.
export var PILE_COLORS = ['yel', 'pnk', 'mnt', 'blu', 'org'];
export var PILE_SEP = 28; // a note sits at least this far (x or y) from the one under it, so an older note always peeks out
export function pileSpot(id, box, n, under) {
  var h = 2166136261, i; id = String(id); n = n || 150;
  for (i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  var room = Math.max(0, Math.floor((box.w - 16 - n * 1.11) / 2)), ry = Math.max(0, Math.floor((box.h - 16 - n * 1.11) / 2)), dx = ((h & 128) ? 1 : -1) * (0.35 + 0.65 * (h & 127) / 127), dy = ((h >>> 8 & 128) ? 1 : -1) * (0.35 + 0.65 * (h >>> 8 & 127) / 127); // off-centre, so older notes peek out
  var cx = box.x + (box.w - n) / 2, cy = box.y + (box.h - n) / 2;
  if (under && Math.abs(cx + dx * room - under.x) < PILE_SEP && Math.abs(cy + dy * ry - under.y) < PILE_SEP) dx = -dx; // too close: mirror (still stable)
  if (under && Math.abs(cx + dx * room - under.x) < PILE_SEP && Math.abs(cy + dy * ry - under.y) < PILE_SEP) dx = under.x > cx ? -1 : 1; // a short tile: the far edge
  var deg = (3 + (h >>> 16 & 3)) * ((h >>> 18 & 1) ? 1 : -1);
  return { x: Math.round(cx + dx * room), y: Math.round(cy + dy * ry), deg: deg, color: PILE_COLORS[(h >>> 20) % PILE_COLORS.length] };
}
