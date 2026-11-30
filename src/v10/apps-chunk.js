// lazy chunk: the v9 app screens (opened in the max panel). Loaded on the first #app/... route, not at cold start.
import '../apps/index.js';
export { getApps } from '../registry.js';
