// Lightning alert chime: synthesized at runtime with WebAudio (two soft bell strikes, sine partials + decay).
// Self-generated in code: no audio file, no third-party sample, nothing to license.
// Alex 2026-11-19: the frame stays silent except on-screen keyboard key clicks. playChime, prepAudio and
// unlockAudio are no-ops until that rule changes (FRAME_MUTE). Patterns stay in PAT for a later unmute.
export var FRAME_MUTE = true;

export function prepAudio() {}
export function unlockAudio() {}

// chime names match Frame Home's events (`chime`): lightning = the alert's two strikes A5->E5, door = B5->G5, soft = one A5, none
export var PAT = { lightning: [[880, 0, 1], [659.25, 0.42, 0.9]], door: [[987.77, 0, 1], [783.99, 0.36, 0.95]], soft: [[880, 0, 0.6]] };

// -> always false while FRAME_MUTE (callers use the return to label "Chime muted")
export function playChime() { return false; }

export function muteMedia(node) {
  if (!FRAME_MUTE || !node) return;
  function hush(el) {
    if (!el) return;
    try { el.muted = true; el.defaultMuted = true; el.volume = 0; if (el.setAttribute) el.setAttribute('muted', ''); } catch (e) {}
  }
  if (node.tagName === 'AUDIO' || node.tagName === 'VIDEO') hush(node);
  if (!node.querySelectorAll) return;
  var list = node.querySelectorAll('audio,video');
  for (var i = 0; i < list.length; i++) hush(list[i]);
}

export function watchMedia(doc) {
  var d = doc || (typeof document !== 'undefined' ? document : null);
  if (!FRAME_MUTE || !d) return;
  muteMedia(d);
  if (d.addEventListener) {
    d.addEventListener('play', function (e) {
      var t = e.target; if (t && (t.tagName === 'AUDIO' || t.tagName === 'VIDEO')) muteMedia(t);
    }, true);
  }
  if (typeof MutationObserver === 'function' && d.documentElement) {
    new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var ns = muts[i].addedNodes; if (!ns) continue;
        for (var j = 0; j < ns.length; j++) muteMedia(ns[j]);
      }
    }).observe(d.documentElement, { childList: true, subtree: true });
  }
}
