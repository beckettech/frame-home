// Max-view apps opened from the v11 dock (src/v10/dash.js APPS_OK). The v9 sidebar Home pages were removed (Alex 11/16):
// unknown and legacy routes land on v11 Home (#today).
import { registerApp } from '../registry.js';
import checklist from './checklist.js';
import recipes from './recipes.js';
import meals from './meals.js';
import packages from './packages.js';
import photo from './photo.js';
import us from './us.js';
[meals, checklist, recipes, packages, us, photo].forEach(registerApp);
