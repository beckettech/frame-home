// App registry. Each app: { id, name, icon, mount(container, ctx) -> optional cleanup fn }
var apps = [];
export function registerApp(app) { apps.push(app); }
export function getApps() { return apps.slice(); }
