import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { createAccountApi } from './account-api.mjs';

const root = resolve(import.meta.dirname, '..');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};
/** Local developer service only. Do not expose port 4173 publicly. */
export function createAppServer(options = {}) {
  const api = createAccountApi({ dataDir: options.dataDir ?? resolve(root, '.ajourney-dev-data') });
  return http.createServer(async (req, res) => {
    try {
      // Restrict Host to loopback names to prevent DNS rebinding to the local API.
      const [hostname, port] = String(req.headers.host ?? '').split(':');
      if (!['localhost', '127.0.0.1'].includes(hostname) || !/^[0-9]{1,5}$/.test(port ?? '')) {
        res.writeHead(403);
        res.end('Invalid host');
        return;
      }
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (await api.handle(req, res, pathname)) {
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        res.end('Method not allowed');
        return;
      }
      // Serve only browser resources and built modules, not credentials, git metadata,
      // server code, tests, config files or arbitrary project files.
      const routed = pathname === '/' ? '/web/workspace.html' : pathname;
      if (!routed.startsWith('/web/') && !routed.startsWith('/dist/')) {
        throw Error('Invalid asset route');
      }
      // Never expose server implementation or test fixtures from a public
      // browser asset route. The account service is localhost-only, but the
      // privacy boundary should not depend on obscurity.
      if (
        [
          '/web/serve.mjs',
          '/web/account-api.mjs',
          '/web/community-api.mjs',
          '/web/community-model.mjs',
          '/web/party-api.mjs'
        ].includes(routed) ||
        /\.test\.mjs$/.test(routed)
      ) {
        throw Error('Server source is private');
      }
      const file = resolve(root, '.' + routed);
      if (file !== root && !file.startsWith(root + sep)) {
        throw Error('Invalid path');
      }
      const bytes = await readFile(file);
      res.writeHead(200, {
        'content-type': types[extname(file)] ?? 'application/octet-stream',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store',
        'content-security-policy':
          "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
      });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch {
      // Do not attempt a second response after headers have already been sent.
      if (res.headersSent) {
        res.end();
        return;
      }
      res.writeHead(404, { 'x-content-type-options': 'nosniff' });
      res.end('Not found');
    }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  createAppServer().listen(4173, '127.0.0.1', () => {
    console.log('Ajourney local development workspace: http://localhost:4173/');
    console.log('Local-only account store. NOT a production authentication/deployment server.');
  });
}
