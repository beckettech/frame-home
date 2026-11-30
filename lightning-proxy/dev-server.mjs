// Local runner (no Vercel needed): HOME_LAT=.. HOME_LON=.. node dev-server.mjs  ->  http://localhost:3010/api/lightning
import http from 'node:http';
import handler from './api/lightning.js';
http.createServer(function (req, res) { if (req.url.indexOf('/api/lightning') === 0) handler(req, res); else { res.statusCode = 404; res.end(); } }).listen(process.env.PORT || 3010, function () { console.log('lightning proxy on :' + (process.env.PORT || 3010)); });
