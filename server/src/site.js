// Serves the built website (the client's `dist` folder) from the same server as the API and the WebSocket, so ONE
// address works for all three: https://host/ is the website, https://host/api/... is the API, wss://host/ws is the
// live socket. It is only switched on when WEB_DIR points at a folder with an index.html.
//
// It is mounted AFTER every /api route and the /api 404, so it can never answer an /api address. A page address
// that is not a real file (/predict, /chat) gets index.html, because the client works out the screen itself.
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

const LONG = 'public, max-age=31536000, immutable';

// Returns an Express router, or null when there is no site to serve.
export function createSite(dir, log = console) {
  if (!dir) return null;
  const root = path.resolve(dir);
  const indexFile = path.join(root, 'index.html');
  if (!fs.existsSync(indexFile)) {
    log.warn?.(`WEB_DIR is set to ${root} but there is no index.html in it, so no website is served`);
    return null;
  }

  const router = express.Router();

  router.use(
    express.static(root, {
      index: false, // "/" is handled below, so it is always the fresh index.html
      redirect: false,
      // Files in /assets carry a hash of their content in the name (app-3f9a1c.js), so they can be cached for a
      // year. Everything else (the page, /config.js, /sw.js, the manifest) must be re-checked on every visit, or
      // a new release would not reach people who already have the old one.
      setHeaders(res, file) {
        const top = path.relative(root, file).split(path.sep)[0];
        res.setHeader('Cache-Control', top === 'assets' ? LONG : 'no-cache');
      },
    }),
  );

  router.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path === '/ws' || req.path.startsWith('/ws/')) return next(); // the socket is never a page
    // A request for a file that does not exist (/assets/old-123.js) is a real 404. Answering it with the page
    // would hand the browser HTML where it expects a script.
    if (path.extname(req.path)) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexFile);
  });

  return router;
}
