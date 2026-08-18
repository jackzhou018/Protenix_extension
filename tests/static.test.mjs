import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testsDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(testsDir);
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
const popupHtml = await readFile(path.join(root, 'popup.html'), 'utf8');
const popupJs = await readFile(path.join(root, 'popup.js'), 'utf8');
const content = await readFile(path.join(root, 'content.js'), 'utf8');

assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, '1.1.3');
assert.match(content, /model_name_input/);
assert.match(content, /arco-select-option/);
assert.match(content, /selectJsonUploadMode/);
assert.match(content, /input\[type="radio"\]/);
assert.match(content, /waitForJsonImport/);
assert.match(content, /FORM_READY_TIMEOUT_MS = 30000/);
assert.match(content, /UI_RETRY_LIMIT = 4/);
assert.match(content, /retryTransientUiFailure/);
assert.match(content, /waitForSubmitButton/);
assert.match(content, /arco-modal-wrapper/);
assert.match(content, /submit the task/);
assert.match(content, /serverRequestSentAt/);
assert.match(content, /submitted successfully/);
assert.match(content, /consumeSubmittedSuccessModal/);
assert.match(content, /selectAdjacentPending/);
assert.match(popupHtml, /Previous JSON/);
assert.match(popupHtml, /Next JSON/);
assert.match(popupHtml, /Retry current JSON/);
assert.match(content, /\/model\/prediction\/add/);
assert.match(content, /\/model\/prediction\/history/);
assert.match(content, /a\.arco-link\[href\]/);
assert.match(content, /\.tar\\\.gz/);
assert.match(content, /PX_DOWNLOAD/);

for (const match of popupJs.matchAll(/\$\(['"]([^'"]+)['"]\)/g)) {
  assert.match(popupHtml, new RegExp(`id=["']${match[1]}["']`), `Missing popup element #${match[1]}`);
}

console.log('Protenix extension static integration checks passed.');
