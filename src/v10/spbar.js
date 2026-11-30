// v10 multi-day event bars: one solid overlay bar per run of day segments.
// ES5 only; no DOM access at import time (Node-safe).

function hasClass(el, name) {
  return (' ' + el.className + ' ').indexOf(' ' + name + ' ') !== -1;
}

export function barBox(a, b, ca, cb, l, r) {
  var x0 = l ? ca.x : a.x;
  var x1 = r ? cb.x + cb.w : b.x + b.w;
  return { x: x0, y: a.y, w: x1 - x0, h: a.h };
}

export function runs(segs) {
  var out = [];
  for (var i = 0; i < segs.length; i++) {
    if (!segs[i].lab) continue;
    var j = i;
    while (segs[j].r) {
      var k = j + 1;
      while (k < segs.length && segs[k].key !== segs[i].key) k++;
      if (k >= segs.length) break;
      j = k;
    }
    out.push([i, j]);
  }
  return out;
}

export function off(el, root) {
  var x = el.offsetLeft;
  var y = el.offsetTop;
  var p = el.offsetParent;
  while (p && p !== root) {
    if (typeof p.offsetLeft === 'number') x += p.offsetLeft;
    if (typeof p.offsetTop === 'number') y += p.offsetTop;
    p = p.offsetParent;
  }
  if (!p || p !== root) return null;
  return { x: x, y: y, w: el.offsetWidth, h: el.offsetHeight };
}

var COPY_PROPS = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight',
  'letterSpacing', 'color', 'backgroundColor', 'backgroundImage',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'boxShadow', 'textShadow', 'opacity',
  'outlineStyle', 'outlineWidth', 'outlineColor', 'outlineOffset',
  'textAlign'
];

export function spanBars(c) {
  var i, n;
  // remove existing overlays (direct children only)
  for (i = c.children.length - 1; i >= 0; i--) {
    if (hasClass(c.children[i], 'spbar')) c.removeChild(c.children[i]);
  }

  var segs = c.querySelectorAll('.chip.sp[data-sp]');
  if (!segs || !segs.length || c.offsetWidth === 0) {
    if (c.classList && hasClass(c, 'spj')) c.classList.remove('spj');
    return;
  }

  var cs = getComputedStyle(c);
  if (cs.position === 'static') c.style.position = 'relative';

  var info = [];
  for (i = 0; i < segs.length; i++) {
    info.push({ key: segs[i].getAttribute('data-sp'), lab: !hasClass(segs[i], 'spx'), r: hasClass(segs[i], 'sp-r') });
  }

  var rs = runs(info);
  for (i = 0; i < rs.length; i++) {
    var A = segs[rs[i][0]];
    var B = segs[rs[i][1]];
    var l = hasClass(A, 'sp-l');
    var r = hasClass(B, 'sp-r');

    var oa = off(A, c);
    var ob = off(B, c);
    if (!oa || !ob) continue;
    var oca = off(A.parentNode, c);
    var ocb = off(B.parentNode, c);
    if (!oca || !ocb) continue;

    var box = barBox(oa, ob, oca, ocb, l, r);

    var d = document.createElement('div');
    d.className = 'spbar' + (l ? ' sp-l' : '') + (r ? ' sp-r' : '');
    d.textContent = A.textContent;
    var spl = A.getAttribute('data-spl');
    if (spl) d.setAttribute('data-spl', spl);

    var ca2 = getComputedStyle(A);
    for (n = 0; n < COPY_PROPS.length; n++) {
      d.style[COPY_PROPS[n]] = ca2[COPY_PROPS[n]];
    }

    // corner radius: a run that starts mid-row keeps the left radius of its first segment, etc.
    var rad = !l ? getComputedStyle(A).borderTopLeftRadius : (!r ? getComputedStyle(B).borderTopRightRadius : '0px');
    d.style.borderTopLeftRadius = l ? '0px' : rad;
    d.style.borderBottomLeftRadius = l ? '0px' : rad;
    d.style.borderTopRightRadius = r ? '0px' : rad;
    d.style.borderBottomRightRadius = r ? '0px' : rad;

    d.style.left = box.x + 'px';
    d.style.top = box.y + 'px';
    d.style.width = box.w + 'px';
    d.style.height = box.h + 'px';
    if (hasClass(c, 'wkv')) d.style.opacity = '1'; // week all-day bars stay opaque, even when the run starts on a past day

    c.appendChild(d);
  }

  if (c.classList && !hasClass(c, 'spj')) c.classList.add('spj');
}

export function ownOnly(nodes) {
  var count = 0;
  for (var i = 0; i < nodes.length; i++) {
    if (!(nodes[i] && typeof nodes[i].nodeType === 'number' && nodes[i].nodeType === 1)) continue;
    count++;
    if (!hasClass(nodes[i], 'spbar')) return false;
  }
  return count > 0;
}

export function watchSpans(root) {
  if (typeof MutationObserver === 'undefined') return;

  var SEL = '.hwk,.mgrid,.wkv';
  var seen = []; // container elements observed by ResizeObserver (array: object keys would collide)

  function all() {
    var els = root.querySelectorAll(SEL);
    for (var i = 0; i < els.length; i++) {
      if (!els[i].isConnected) continue;
      if (typeof ResizeObserver !== 'undefined' && seen.indexOf(els[i]) === -1) {
        seen.push(els[i]);
        ro.observe(els[i]);
      }
      spanBars(els[i]);
    }
    // drop remembered containers that are no longer connected (loop backwards so splice is safe)
    for (var j = seen.length - 1; j >= 0; j--) {
      var el2 = seen[j];
      if (!el2.isConnected || !root.contains(el2)) {
        seen.splice(j, 1);
        if (ro !== null) { try { ro.unobserve(el2); } catch (e2) {} }
      }
    }
  }

  function relevant(m) {
    var nodes = [];
    for (var i = 0; i < m.addedNodes.length; i++) nodes.push(m.addedNodes[i]);
    for (i = 0; i < m.removedNodes.length; i++) nodes.push(m.removedNodes[i]);

    // element nodes only
    var els2 = [];
    for (var k = 0; k < nodes.length; k++) {
      if (nodes[k] && typeof nodes[k].nodeType === 'number' && nodes[k].nodeType === 1) els2.push(nodes[k]);
    }

    // our own overlay writes: every element is a .spbar -> ignore, or the observer loops forever
    if (els2.length > 0 && ownOnly(els2)) return false;

    for (k = 0; k < els2.length; k++) {
      try {
        if (typeof els2[k].matches === 'function' ? els2[k].matches(SEL) : false) return true;
        if (els2[k].querySelector && els2[k].querySelector(SEL)) return true;
      } catch (e4) {}
    }

    var t = m.target;
    if (t && typeof t.closest === 'function' && t.closest(SEL)) {
      for (k = 0; k < nodes.length; k++) {
        if (!(nodes[k] && typeof nodes[k].nodeType === 'number' && nodes[k].nodeType === 1)) continue;
        if (!hasClass(nodes[k], 'spbar')) return true; // a real node moved inside the calendar
      }
    }

    return false;
  }

  var mo = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) if (relevant(muts[i])) { all(); break; };
  });
  mo.observe(root, { childList: true, subtree: true });

  var ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) spanBars(entries[i].target);
    });
  }

  window.addEventListener('resize', all);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(all);
  all();
}
