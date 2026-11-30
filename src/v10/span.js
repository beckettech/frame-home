// v10 multi-day span helpers (ES5 only: Chrome 106 + Node)

export function day0(d) {
  var dt = d instanceof Date ? d : new Date(d);
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

export function firstDay(e) {
  return day0(e.start);
}

export function lastDay(e) {
  return day0(Math.max(e.start, e.end - 1));
}

export function isMulti(e) {
  return +lastDay(e) > +firstDay(e);
}

export function covers(e, d) {
  var t = +day0(d);
  return t >= +firstDay(e) && t <= +lastDay(e);
}

// Build one visible row (a week): per-day arrays of bar slots then single events.
export function spanRow(evs, days) {
  var n = days.length;
  var out = [];
  for (var i = 0; i < n; i++) out.push([]);

  // Multi-day events that cover at least one visible day get a lane.
  var multi = [];
  for (i = 0; i < evs.length; i++) {
    if (!isMulti(evs[i])) continue;
    var vis = -1, count = 0;
    for (var j = 0; j < n; j++) {
      if (days[j] && covers(evs[i], days[j])) {
        if (vis === -1) vis = j;
        count++;
      }
    }
    if (count > 0) multi.push({ e: evs[i], first: vis, span: count, o: multi.length });
  }
  multi.sort(function (a, b) { return a.first - b.first || b.span - a.span || a.o - b.o; });

  // Greedy lane assignment: by first visible day asc, then covered days desc, then input order.
  var lanes = {}; // +day -> array of used lane numbers
  for (i = 0; i < multi.length; i++) {
    var m = multi[i];
    var taken = [];
    for (var k = 0; k < n; k++) {
      if (!days[k] || !covers(m.e, days[k])) continue;
      var used = lanes[+day0(days[k])] || (lanes[+day0(days[k])] = []);
      taken.push(used);
    }
    for (var lane = 0; ; lane++) {
      var free = true;
      for (k = 0; k < taken.length && free; k++) {
        if (taken[k].indexOf(lane) !== -1) free = false;
      }
      if (free) break;
    }
    m.lane = lane;
    for (k = 0; k < n; k++) {
      if (!days[k] || !covers(m.e, days[k])) continue;
      lanes[+day0(days[k])].push(lane);
    }
  }

  // Per day: bar slots in lane order with gap fillers, then single-day events.
  for (i = 0; i < n; i++) {
    if (!days[i]) continue;
    var dnum = +day0(days[i]);
    var topLane = -1;
    for (var k3 = 0; k3 < multi.length; k3++) {
      if (covers(multi[k3].e, days[i])) {
        if (multi[k3].lane > topLane) topLane = multi[k3].lane;
      }
    }
    for (var l2 = 0; l2 <= topLane; l2++) {
      var owner = null;
      for (var k4 = 0; k4 < multi.length; k4++) {
        if (multi[k4].lane === l2 && covers(multi[k4].e, days[i])) { owner = multi[k4]; break; }
      }
      if (!owner) { out[i].push({ gap: true, lane: l2 }); continue; }
      var lab = +day0(days[owner.first]) === dnum;
      var prevOk = i > 0 && !!days[i - 1] && covers(owner.e, days[i - 1]);
      var nextOk = i < n - 1 && !!days[i + 1] && covers(owner.e, days[i + 1]);
      out[i].push({ e: owner.e, sp: true, lane: l2, lab: lab, l: prevOk, r: nextOk, span: owner.span });
    }
    for (k = 0; k < evs.length; k++) {
      if (!isMulti(evs[k]) && +day0(firstDay(evs[k])) === dnum) out[i].push({ e: evs[k] });
    }
  }

  return out;
}

// How many text lines every bar in this row uses (max over labeled bars, capped at 2).
export function barLines(row, cpl, linesFn) {
  var max = 0;
  for (var i = 0; i < row.length; i++) {
    if (!row[i]) continue;
    for (var j = 0; j < row[i].length; j++) {
      var it = row[i][j];
      if (it.sp && it.lab) {
        var lines = Math.min(2, Math.max(1, linesFn(it.e.title, cpl * (it.span || 1))));
        if (lines > max) max = lines;
      }
    }
  }
  return max;
}
