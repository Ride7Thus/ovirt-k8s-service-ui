// Stands in for Apache on the engine host:
//   /ovirt-engine/webadmin/                                fake WebAdmin (webadmin.html)
//   /ovirt-engine/webadmin/plugin/KubernetesPlugin/*      plugin/kubernetes-resources/* (the real plugin)
//   /ovirt-engine/webadmin/harness/kubernetes.json        plugin/kubernetes.json (descriptor + config)
//   /ovirt-autoscaling-ui/, /ovirt-provider-ovn-ui/        a stand-in for the UIs of the neighbours
//   /ovirt-k8s-service-ui/*                                -> BFF (ProxyPass, prefix stripped)
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../../..');
const port = Number(process.env.HARNESS_PORT ?? 8080);
const bff = new URL(process.env.BFF_URL ?? 'http://127.0.0.1:8095');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.css': 'text/css',
};

function sendFile(res: import('node:http').ServerResponse, file: string) {
  if (!existsSync(file)) {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  createReadStream(file).pipe(res);
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const p = url.pathname;
  if (p === '/' || p === '/ovirt-engine' || p === '/ovirt-engine/' || p === '/ovirt-engine/webadmin') {
    res.writeHead(302, { location: '/ovirt-engine/webadmin/' + url.search }).end();
    return;
  }
  if (p === '/ovirt-engine/webadmin/') return sendFile(res, join(here, 'webadmin.html'));
  if (p === '/ovirt-engine/webadmin/harness/kubernetes.json') {
    res.writeHead(200, { 'content-type': 'application/json' }).end(readFileSync(join(root, 'plugin/kubernetes.json')));
    return;
  }
  const pluginPrefix = '/ovirt-engine/webadmin/plugin/KubernetesPlugin/';
  if (p.startsWith(pluginPrefix)) {
    const rel = normalize(p.slice(pluginPrefix.length)).replace(/^(\.\.[/\\])+/, '');
    return sendFile(res, join(root, 'plugin/kubernetes-resources', rel));
  }
  // the UIs of the neighbours: a page that tells its address
  const neighbour = /^\/(ovirt-autoscaling-ui|ovirt-provider-ovn-ui)\/(healthz)?$/.exec(p);
  if (neighbour) {
    res.writeHead(200, { 'content-type': neighbour[2] ? 'application/json' : TYPES['.html'] });
    res.end(neighbour[2] ? '{"ok":true}' : `<h1>${neighbour[1]}</h1><script>const show = () => (document.body.dataset.hash = location.hash); onhashchange = show; show();</script>`);
    return;
  }
  const uiPrefix = '/ovirt-k8s-service-ui';
  if (p === uiPrefix) {
    res.writeHead(302, { location: uiPrefix + '/' + url.search }).end();
    return;
  }
  if (p.startsWith(uiPrefix + '/')) {
    const upstream = httpRequest(
      {
        host: bff.hostname,
        port: bff.port,
        method: req.method,
        path: (req.url ?? '/').slice(uiPrefix.length),
        headers: { ...req.headers, host: bff.host },
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on('error', (e) => res.writeHead(502).end(String(e)));
    req.pipe(upstream);
    return;
  }
  res.writeHead(404).end('not found');
}).listen(port, '0.0.0.0', () => console.log(`webadmin harness on http://localhost:${port}/ovirt-engine/webadmin/`));
