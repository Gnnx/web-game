// Serves an extracted deploy artifact so the crawler can prove it works standalone.
// usage: node tools/artifact-server.cjs <dir> <port>
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(process.argv[2] || '.');
const port = Number(process.argv[3] || 8133);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript;charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain',
};

http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = path.join(root, u);
  if (u.endsWith('/')) f = path.join(root, 'index.html');
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'content-type': mime[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(port, '0.0.0.0', () => console.log(`artifact server for ${root} on :${port}`));
