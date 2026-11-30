import { DEMO, clockNow } from '../lib/demo.js';
// Us: shared lists, love notes and the days-together counter. Past notes is a simple scrollable list of every note, newest first.
import { h, store, save } from '../lib/util.js';
import { comingSoon } from '../lib/soon.js';
import { SAMPLE_KEY, usSample, noteWhen } from '../lib/us-sample.js';
import { liveOn, notesHistory } from '../v10/live.js';
import { S as V } from '../v10/ui.js';
import { ki } from '../v10/kubai.js';
export function loveList(live, v11) { var l = (live && live.length ? live : v11 || []); return { n: l.length, top: l.slice(0, 3) }; }
export default {
  id: 'us', name: 'Us', icon: 'heart',
  mount: function (root) {
    var sampleOn = DEMO && store(SAMPLE_KEY, false), view = 'home', notes = [], more = false, cursor = null, loading = false;
    root.className = ((root.className || '') + ' usroot').replace(/^\s+/, '');
    function setTitle(t) { var el = document.querySelector('#max .mxt'); if (el) el.textContent = t; }
    function card(cls, title, icon, text, what, body) {
      if (body) return h('div', { class: 'glass us-card ' + cls }, [h('h4', null, title), body]);
      var icel = typeof icon === 'string' && icon.charAt(0) === '<' ? h('div', { class: 'us-ic', html: icon }) : h('div', { class: 'us-ic' }, icon);
      return h('div', { class: 'glass us-card ' + cls, onclick: function () { comingSoon(what); } }, [h('h4', null, title), icel, h('p', { class: 'muted' }, text), h('span', { class: 'soon-pill' }, 'Coming soon')]);
    }
    function setSample(v) { sampleOn = v; save(SAMPLE_KEY, v); if (v) useSample(); else { notes = []; cursor = null; more = false; pull(); } render(); }
    function useSample() {
      var S = usSample();
      notes = (S.past || S.notes || []).map(function (n) { return { from: n.from, text: n.text, created: n.created, sample: true }; });
      more = false; cursor = null;
    }
    function liveNow() {
      var t = Math.floor(+clockNow() / 1000);
      return notes.filter(function (n) { return !n.expires || n.expires > t; });
    }
    function openPast() { view = 'past'; setTitle('Past notes'); render(); }
    function closePast() { view = 'home'; setTitle('Us'); render(); }
    function ncard(n) {
      var text = n.text || '', tag = (DEMO && (n.sample || sampleOn) && text.indexOf('Sample: ') === 0);
      if (tag) text = text.slice(8);
      return h('div', { class: 'glass us-ncard' }, [
        h('div', { class: 'us-nmeta' }, [(n.from || 'Note') + '  ·  ' + noteWhen(n)].concat(tag ? [h('span', { class: 'sample-tag' }, 'Sample')] : [])),
        h('p', null, text)
      ]);
    }
    function loveBody(S) {
      var today = S ? S.notes : liveNow().slice(0, 3);
      if (!S && !today.length) today = (V.notes || []).slice(0, 3);
      var n = S ? ((S.notes || []).length) : (liveNow().length || (V.notes || []).length);
      var kids = [];
      if (n > 0) kids.push(h('p', { class: 'us-ncount muted' }, n + (n === 1 ? ' note' : ' notes') + ' today'));
      if (today && today.length) {
        today.forEach(function (n) {
          var text = n.text || '';
          if (S && text.indexOf('Sample: ') === 0) text = text.slice(8);
          kids.push(h('p', { class: 'us-nlive' }, [h('b', null, n.from + ': '), text]));
        });
      } else {
        kids.push(h('p', { class: 'muted' }, 'No note on the frame today.'));
      }
      kids.push(h('button', { type: 'button', class: 'us-past-btn', onclick: function (e) { if (e && e.stopPropagation) e.stopPropagation(); openPast(); } }, 'Past notes'));
      return h('div', null, kids);
    }
    function render() {
      root.innerHTML = '';
      if (view === 'past') {
        var page = h('div', { class: 'us-pastpage' });
        page.appendChild(h('div', { class: 'us-pastbar' }, [h('button', { type: 'button', class: 'btn us-back', onclick: closePast }, 'Back')]));
        var list = h('div', { class: 'us-past' }, (notes.length ? notes : (V.notes || [])).length ? (notes.length ? notes : V.notes).map(ncard) : [h('p', { class: 'muted us-pempty' }, 'No notes yet.')]);
        page.appendChild(list);
        if (more) page.appendChild(h('button', { type: 'button', class: 'btn us-more', onclick: function () { pull(false); } }, loading ? 'Loading…' : 'Load more'));
        root.appendChild(page);
        return;
      }
      var page = h('div', { class: 'us-page' }); root.appendChild(page);
      var S = DEMO && sampleOn ? usSample() : null;
      if (DEMO && !S) page.appendChild(h('div', { class: 'toolbar' }, [h('button', { class: 'btn', onclick: function () { setSample(true); } }, 'Show sample')]));
      if (DEMO && S) page.appendChild(h('div', { class: 'sample-banner' }, ['SAMPLE CONTENT – NOT YOURS ', h('button', { class: 'btn', style: 'padding:2px 12px;margin-left:12px;font-size:13px', onclick: function () { setSample(false); } }, 'Hide')]));
      page.appendChild(h('div', { class: 'us-grid' }, [
        card('big', 'Our lists', ki('film', 56), 'Movies to watch, a bucket list and more.', 'Our lists', S && h('div', null, S ? S.lists.map(function (l) { return h('div', { style: 'margin-bottom:12px' }, [h('div', { style: 'font-weight:700;font-size:20px;margin-bottom:4px' }, l.title)].concat(l.items.map(function (i) { return h('div', { style: 'font-size:18px;padding:3px 0' }, '• ' + i); }))); }) : [])),
        card('', 'Love notes', ki('heart', 56), 'Little notes for each other.', 'Love notes', loveBody(S)),
        card('', 'Together', ki('heart', 56), 'Counting our days together.', 'Days together', S && h('div', null, [h('div', { class: 'us-ic', html: ki('heart', 56) }), h('p', null, S.together.label)]))]));
    }
    function pull(reset) {
      if (reset !== false) { notes = []; cursor = null; more = false; }
      if (DEMO && sampleOn) { useSample(); render(); return; }
      if (!liveOn()) { render(); return; }
      loading = true;
      notesHistory(20, cursor && cursor.before, cursor && cursor.id).then(function (j) {
        var items = (j && j.items) || [];
        notes = reset === false ? notes.concat(items) : items;
        more = !!(j && j.more);
        var last = items[items.length - 1];
        cursor = last ? { before: last.created, id: last.id } : cursor;
        loading = false; render();
      }, function () { loading = false; render(); });
    }
    if (DEMO && sampleOn) useSample();
    render();
    pull(true);
    return function () {
      setTitle('Us');
      root.className = (root.className || '').replace(/\busroot\b/g, '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    };
  },
};
