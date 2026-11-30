// Tiny tooltip that always stays inside the viewport (native title="" tooltips run off the right edge and never show on touch).
// attachTip(el, text): tap/click toggles it (auto-hides), mouse hover also shows it.
import { layer } from './util.js';
var box = null, timer = null, EDGE = 8;
export function clampLeft(left, width, vw, edge) { edge = edge == null ? EDGE : edge; var max = vw - edge - width; if (max < edge) max = edge; return Math.max(edge, Math.min(left, max)); }
export function hideTip() { clearTimeout(timer); if (box) box.style.display = 'none'; }
export function showTip(el, text) {
  if (!box) { box = document.createElement('div'); box.id = 'tip'; box.setAttribute('role', 'tooltip'); layer().appendChild(box); document.addEventListener('click', function (e) { if (!e.target || !e.target.getAttribute || !e.target.getAttribute('data-tip')) hideTip(); }, true); }
  box.textContent = text; box.style.display = 'block'; box.style.left = '0px'; box.style.top = '0px';
  var r = el.getBoundingClientRect(), w = box.offsetWidth, hgt = box.offsetHeight, vw = window.innerWidth || 1280, vh = window.innerHeight || 800;
  var top = r.bottom + 6; if (top + hgt > vh - EDGE) top = Math.max(EDGE, r.top - hgt - 6);
  box.style.left = clampLeft(r.left + r.width / 2 - w / 2, w, vw) + 'px'; box.style.top = top + 'px';
  clearTimeout(timer); timer = setTimeout(hideTip, 3500);
}
export function attachTip(el, text) {
  el.setAttribute('data-tip', text);
  el.addEventListener('click', function () { if (box && box.style.display === 'block' && box.textContent === text) hideTip(); else showTip(el, text); });
  el.addEventListener('mouseenter', function () { showTip(el, text); }); el.addEventListener('mouseleave', hideTip);
  return el;
}
