// Photos (#app/photo): the shared album as a lazy grid. No full-screen photo view.
import * as P from '../lib/photo.js';
export function gridHtml(list, at) { return list.map(function (n, i) { return '<img class="pgi" data-i="' + (i + (at || 0)) + '" src="' + P.url(n) + '" width="180" height="113" loading="lazy" decoding="async" alt="">'; }).join(''); }
export default {
  id: 'photo', name: 'Photos', icon: '📷', hidden: true,
  mount: function (root) {
    function paint(names) {
      root.innerHTML = '';
      if (!names.length) root.appendChild(Object.assign(document.createElement('div'), { className: 'glass empty-note', textContent: 'No photos yet.' }));
      else root.innerHTML = '<div class="pgrid">' + gridHtml(names) + '</div>';
    }
    paint(P.widgetList());
    P.syncList().then(function () { paint(P.widgetList()); });
  },
};
