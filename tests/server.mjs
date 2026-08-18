import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const testsDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.dirname(testsDir);
const fixture = await readFile(path.join(testsDir, 'protenix-fixture.html'));
const content = await readFile(path.join(projectDir, 'content.js'));

http.createServer((request, response) => {
  if (request.url?.startsWith('/content.js')) {
    response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
    response.end(content);
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  response.end(fixture);
}).listen(8765, '127.0.0.1', () => {
  console.log('Protenix fixture listening on http://127.0.0.1:8765');
});
