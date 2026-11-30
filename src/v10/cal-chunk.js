// lazy calendar fallback for the dashboard: re-export only what dash/ui use, so the live chunk carries no sample export names
export { loadAll, cachedAll, eventsBetween } from '../lib/calendar-data.js';
