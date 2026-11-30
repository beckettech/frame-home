// Sample content for the Us page (opt-in preview only; never stored as real data).
export var SAMPLE_KEY = 'us.sample';
export function usSample() {
  return {
    lists: [
      { title: 'Sample: Movies to watch', items: ['Sample: A cozy comedy for Friday', 'Sample: That documentary Sam mentioned', 'Sample: A classic Alex loves'] },
      { title: 'Sample: Bucket list', items: ['Sample: Road trip along the coast', 'Sample: Cook a new recipe together each month', 'Sample: Stargazing weekend'] }],
    notes: [
      { from: 'Alex', text: 'Sample: Thanks for being my favorite part of every day.', created: 1792328400 },
      { from: 'Sam', text: 'Sample: Can’t wait for dinner with you tonight!', created: 1792342800 }],
    past: [
      { from: 'Sam', text: 'Sample: Can’t wait for dinner with you tonight!', created: 1792342800 },
      { from: 'Alex', text: 'Sample: Thanks for being my favorite part of every day.', created: 1792328400 },
      { from: 'Sam', text: 'Sample: Thinking of you on my way home.', created: 1791846000 },
      { from: 'Alex', text: 'Sample: That walk last night was perfect.', created: 1791162000 }],
    together: { days: 100, label: 'Sample: 100 days together' },
  };
}

export function noteWhen(n, now) {
  var t = n && (n.created || n.t);
  if (!t) return '';
  if (t < 1e12) t = t * 1000;
  var d = new Date(t);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
}
