process.env.VITE_DEMO = '1'; // sample logic runs against the demo flag
import assert from 'node:assert';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; }, key: () => null, length: 0 };
const P = await import('../src/lib/packages.js');
assert.equal(P.normalizeStatus('in transit'), 'shipped'); assert.equal(P.normalizeStatus('Out for delivery'), 'out_for_delivery'); assert.equal(P.normalizeStatus('Delivered'), 'delivered');
assert.equal(P.normalizeStatus('label created'), 'ordered'); assert.equal(P.normalizeStatus('out_for_delivery'), 'out_for_delivery'); assert.equal(P.normalizeStatus(undefined), 'ordered');
assert.deepEqual(P.getAll(), [], 'starts empty');
const l = []; const p = P.addManual(l, { carrier: 'ups', label: 'Shoes', tracking: ' 1Z999 ' }); assert.equal(p.carrier, 'UPS'); assert.equal(p.tracking, '1Z999'); assert.equal(p.status, 'ordered');
assert.equal(P.addManual(l, { label: '' }), null); P.cycle(p); assert.equal(p.status, 'shipped'); P.cycle(p); P.cycle(p); assert.equal(p.status, 'delivered'); P.cycle(p); assert.equal(p.status, 'ordered');
P.saveManual(l); assert.equal(P.getAll().length, 1);
ls['cache.v1.data.packages'] = JSON.stringify({ t: 1, d: { packages: [{ carrier: 'USPS', item: 'Refill', tracking_number: '9400', status: 'In Transit' }, { carrier: 'Weird Co', label: 'Thing', status: 'delivered' }, { nothing: 1 }, { carrier: 'USPS', item: 'Refill', tracking_number: '9400' }] } });
const all = P.getAll(); assert.equal(all.length, 3); const imp = all.filter(x => x.src === 'import'); assert.equal(imp[0].status, 'shipped'); assert.equal(imp[1].carrier, 'Weird Co');
assert.deepEqual(P.sortPackages(all).map(x => x.status), ['shipped', 'ordered', 'delivered']);
console.log('packages tests passed');
P.clearLive();
assert.equal(P.parseLive(null).ready, false);
assert.equal(P.parseLive({ ok: true, ready: false, mail: { count: 3, image: true }, usps: { delivering: 1 } }).ready, false, 'unready mail stays empty');
assert.equal(P.parseLive({ ok: true, ready: false, mail: { count: 3 } }).mail.count, 0);
assert.equal(P.parseLive({ ok: false, ready: true, mail: { count: 3 } }).ready, false, 'ok false is treated as not ready, not an error');
const live = P.parseLive({ ok: true, ready: true, mail: { count: 3, image: true, rev: 'abc1234' }, usps: { delivering: 1, delivered: 2 } });
assert.equal(live.ready, true);
assert.equal(live.mail.count, 3);
assert.equal(live.mail.image, true);
assert.equal(live.mail.rev, 'abc1234');
assert.equal(live.usps.delivering, 1);
assert.equal(live.usps.delivered, 2);
assert.equal(live.rows.length, 2);
assert.equal(live.rows[0].carrier, 'USPS');
assert.equal(live.rows[0].status, 'out_for_delivery');
assert.equal(live.rows[1].status, 'delivered');
P.setLive({ ok: true, ready: true, mail: { count: 1, image: false }, usps: { delivering: 0, delivered: 0 } });
assert.equal(P.getMail().mail.count, 1);
assert.equal(P.liveRows().length, 0);
const before = P.getAll().length;
P.setLive({ ok: true, ready: true, mail: { count: 2, image: true }, usps: { delivering: 1, delivered: 0 } });
assert.equal(P.getAll().length, before + 1);
assert.equal(P.getAll().filter(x => x.src === 'mail')[0].label, 'USPS package arriving');
P.clearLive();
assert.equal(P.getMail().ready, false);
console.log('packages live mapping ok');

const empty = P.mailSummary(P.parseLive(null));
assert.deepEqual(empty, ['No mail today']);
assert.deepEqual(P.mailSummary(P.parseLive({ ok: true, ready: false, mail: { count: 3 } })), ['No mail today']);
const sum = P.mailSummary(P.parseLive({ ok: true, ready: true, mail: { count: 3, image: true }, usps: { delivering: 1, delivered: 0 } }));
assert.deepEqual(sum, ['📬 3 pieces of mail today', '📦 1 USPS package on the way']);
const one = P.mailSummary(P.parseLive({ ok: true, ready: true, mail: { count: 1 }, usps: { delivering: 0, delivered: 2 } }));
assert.deepEqual(one, ['📬 1 piece of mail today', '✅ 2 delivered']);
assert.deepEqual(P.mailSummary(P.parseLive({ ok: true, ready: true, mail: { count: 0 }, usps: { delivering: 0, delivered: 0 } })), ['No mail today']);
assert.ok(P.samplePackages().every(p => /Alex|Sam/.test(p.label)), 'sample packages name only Alex and Sam');
console.log('packages summary copy ok');

function mail(count, updated) {
  return P.parseLive({ ok: true, ready: true, mail: { count: count, image: true }, usps: { delivering: 0, delivered: 0 }, updated: updated });
}
delete ls[P.SEEN_KEY];
const mon = new Date(2026, 10, 9, 12, 0, 0);
const tue = new Date(2026, 10, 10, 12, 0, 0);
const monMail = mail(2, '2026-11-09T07:36:15-05:00');
assert.equal(P.digestDay(monMail, tue), '2026-11-09', 'digest day comes from updated, not the clock');
assert.equal(P.mailBadge(null, mon), '', 'no data hides the badge');
assert.equal(P.mailBadge(P.parseLive(null), mon), '', 'unready hides the badge');
assert.equal(P.mailBadge(mail(0, '2026-11-09T07:36:15-05:00'), mon), '', 'count 0 hides the badge');
assert.equal(P.mailBadge(monMail, mon), '2', 'unseen mail shows the count');
assert.equal(P.badgeLabel(9), '9');
assert.equal(P.badgeLabel(10), '9+');
assert.equal(P.mailBadge(mail(12, '2026-11-09T07:36:15-05:00'), mon), '9+', 'counts over 9 show 9+');
P.seeMail(monMail, mon);
assert.equal(P.mailBadge(monMail, mon), '2', 'opening Mail keeps the badge all day');
assert.equal(P.mailBadge(mail(2, '2026-11-09T18:00:00-05:00'), mon), '2', 'same day and count stay');
assert.equal(P.mailBadge(mail(3, '2026-11-09T18:00:00-05:00'), mon), '3', 'a higher count updates the badge');
assert.equal(P.mailBadge(mail(2, '2026-11-10T07:30:00-05:00'), tue), '2', "a new day's digest updates the badge");
assert.equal(P.mailBadge(mail(0, '2026-11-10T07:30:00-05:00'), tue), '', 'the next day with no mail hides the badge');
console.log('packages mail badge ok');

assert.equal(P.mailDayLabel('2026-11-12', 4, '2026-11-12'), 'Today');
assert.equal(P.mailDayLabel('2026-11-11', 3, '2026-11-12'), 'Wed Nov 11 · 3 letters');
assert.equal(P.mailDayLabel('2026-11-11', 1, '2026-11-12'), 'Wed Nov 11 · 1 letter');
assert.equal(P.mailDayLabel('2026-11-10', 0, '2026-11-12'), 'Tue Nov 10 · No mail');
assert.equal(P.mailLetters(0), 'No mail');
const pack = P.parseMailDays({
  ok: true, today: '2026-11-12',
  days: [
    { date: '2026-11-12', count: 4, image: true },
    { date: '2026-11-11', count: 3, image: true },
    { date: '2026-11-10', count: 0, image: false },
    { date: 'nope', count: 9, image: true }
  ]
}, '2026-11-12');
assert.equal(pack.today, '2026-11-12');
assert.deepEqual(pack.days.map(d => d.date), ['2026-11-12', '2026-11-11', '2026-11-10']);
assert.equal(P.canStepMailDay(pack.days, '2026-11-12', -1), true);
assert.equal(P.canStepMailDay(pack.days, '2026-11-12', 1), false);
assert.equal(P.canStepMailDay(pack.days, '2026-11-10', -1), false);
assert.equal(P.canStepMailDay(pack.days, '2026-11-10', 1), true);
assert.equal(P.stepMailDay(pack.days, '2026-11-12', -1), '2026-11-11');
assert.equal(P.stepMailDay(pack.days, '2026-11-11', -1), '2026-11-10');
assert.equal(P.stepMailDay(pack.days, '2026-11-11', 1), '2026-11-12');
assert.equal(P.stepMailDay(pack.days, '2026-11-12', 1), '2026-11-12');
assert.equal(P.mailDayAt(pack.days, '2026-11-11').count, 3);
const onlyToday = P.parseMailDays({ ok: true, today: '2026-11-12', days: [] }, '2026-11-12');
assert.deepEqual(onlyToday.days.map(d => d.date), ['2026-11-12']);
assert.equal(P.canStepMailDay(onlyToday.days, '2026-11-12', -1), false);
console.log('packages mail days ok');

assert.equal(P.last4('9400111122223333444455556666'), '6666');
assert.equal(P.last4('6666'), '6666');
assert.equal(P.last4(' 94-00-6666 '), '6666');
assert.equal(P.last4(''), '');
assert.equal(P.wayStep('out_for_delivery'), 'out_for_delivery');
assert.equal(P.wayStep('Delivered'), 'delivered');
assert.equal(P.wayProgress('on_the_way'), 0);
assert.equal(P.wayProgress('delivered'), 3);
const slim = P.mailLine(P.parseLive({ ok: true, ready: true, mail: { count: 2 }, usps: { delivering: 1, delivered: 0 } }));
assert.equal(slim, '📬 2 letters · 📦 1 package on the way');
assert.equal(P.mailLine(P.parseLive({ ok: true, ready: true, mail: { count: 1 }, usps: { delivering: 0, delivered: 0 } })), '📬 1 letter');
assert.equal(P.mailLine(P.parseLive(null)), 'No mail today');
const fullTr = P.parseLive({ ok: true, ready: true, mail: { count: 0 }, usps: { delivering: 1, delivered: 0, tracking: ['9400111122223333444455556666'] } });
assert.deepEqual(fullTr.usps.tracking, ['6666']);
assert.equal(fullTr.on_the_way.length, 1);
assert.equal(fullTr.on_the_way[0].tracking, '6666');
assert.equal(fullTr.on_the_way[0].status, 'on_the_way');
assert.ok(!('expected' in fullTr.on_the_way[0]));
assert.ok(!('by' in fullTr.on_the_way[0]));
assert.ok(!('latest' in fullTr.on_the_way[0]));
assert.ok(!('history' in fullTr.on_the_way[0]));
const rich = P.parseOnTheWay({ on_the_way: [{ carrier: 'USPS', status: 'on_the_way', tracking: '9400111122223333444455556666', expected: 'MONDAY 16 NOV', by: '9 PM', latest: 'Arrived at USPS facility, AUSTIN, TX, Nov 11 12:11 am', history: [{ text: 'Arrived at USPS facility, AUSTIN, TX', at: 'Nov 11 12:11 am' }] }] });
assert.equal(rich[0].tracking, '6666');
assert.equal(rich[0].expected, 'MONDAY 16 NOV');
assert.equal(rich[0].by, '9 PM');
assert.equal(rich[0].history.length, 1);
const hid = P.normalizeWay({ carrier: 'USPS', status: 'on_the_way', expected: '  ', by: '', latest: null, history: [] });
assert.ok(!('expected' in hid) && !('by' in hid) && !('latest' in hid) && !('history' in hid) && !('tracking' in hid));
const padded = P.parseLive({ ok: true, ready: true, mail: { count: 0 }, usps: { delivering: 2, delivered: 0, tracking: ['6666'] } });
assert.equal(padded.on_the_way.length, 2);
assert.equal(padded.on_the_way[0].tracking, '6666');
assert.ok(!padded.on_the_way[1].tracking);
console.log('packages on the way mapping ok');
