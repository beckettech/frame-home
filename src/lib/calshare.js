// Display rule: which calendars an event is shown as belonging to. Pure functions (no secrets, no URLs).
// config.calendarDisplay = { sourceIndex: 0, shareWith: [1], noteOwners: { Alex: 0, Sam: 1 }, sharedColor, sharedLabel }
//  - events from calendars[sourceIndex] default to shared (sourceIndex + every shareWith index)
//  - if the event note (DESCRIPTION) contains a noteOwners name as a whole word (case-insensitive), the event belongs to exactly the named calendar(s)
function esc(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
// -> sorted array of calendar indexes named in the note
export function noteOwners(note, cfg) {
  var map = (cfg && cfg.noteOwners) || {}, out = [], txt = String(note || '');
  Object.keys(map).forEach(function (n) { if (new RegExp('(^|[^A-Za-z0-9_])' + esc(n) + '(?![A-Za-z0-9_])', 'i').test(txt) && out.indexOf(map[n]) < 0) out.push(map[n]); });
  return out.sort(function (a, b) { return a - b; });
}
// -> sorted array of calendar indexes the event belongs to
export function ownersFor(note, srcIndex, cfg) {
  var out = [srcIndex];
  if (cfg && srcIndex === (cfg.sourceIndex || 0)) {
    var named = noteOwners(note, cfg);
    if (named.length) return named;
    (cfg.shareWith || []).forEach(function (i) { if (out.indexOf(i) < 0) out.push(i); });
  }
  return out.sort(function (a, b) { return a - b; });
}
// shown if any owning calendar is visible (visible[i] === false hides one)
export function anyVisible(owners, visible) { return owners.some(function (i) { return !visible || visible[i] !== false; }); }
// calendar indexes that get a toggle chip even without their own feed (the shared targets, once the source has data)
export function mirrorTargets(cfg) { return (cfg && cfg.shareWith) || []; }
// one solid colour + one label for an event owned by several calendars (null for a single owner or no sharedColor configured)
export function sharedLook(owners, cfg) { return owners && owners.length > 1 && cfg && cfg.sharedColor ? { color: cfg.sharedColor, label: cfg.sharedLabel || 'Shared' } : null; }
