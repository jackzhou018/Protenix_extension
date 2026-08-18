const STORAGE_KEY = 'pxAutomationState';
const $ = (id) => document.getElementById(id);

const emptyState = () => ({
  version: 2,
  queue: [],
  running: false,
  paused: false,
  currentId: null,
  queueCursor: 0,
  submitUrl: '',
  downloadedKeys: [],
  note: '',
  settings: {
    modelName: 'protenix_base_default_v1.0.0',
    msa: 'unchanged',
    template: 'unchanged',
    delayMs: 3000,
    outcomeTimeoutMs: 180000
  },
  updatedAt: Date.now()
});

function setStatus(message, kind = 'info') {
  const el = $('status');
  el.textContent = message;
  el.className = `status ${kind}`;
}

async function readState() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  return stored[STORAGE_KEY] || emptyState();
}

async function writeState(state) {
  state.updatedAt = Date.now();
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
  renderState(state);
}

function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function safeFileName(name) {
  return (name || 'protenix_job').replace(/[^a-z0-9_.-]+/gi, '_').replace(/^_+|_+$/g, '') || 'protenix_job';
}

function validateEntry(entry, sourceName, index) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error(`${sourceName}: entry ${index + 1} is not a JSON object.`);
  }
  if (!Array.isArray(entry.sequences) || entry.sequences.length === 0) {
    throw new Error(`${sourceName}: entry ${index + 1} has no sequences array.`);
  }
}

async function parseFiles(files) {
  const jobs = [];
  for (const file of files) {
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch (error) {
      throw new Error(`${file.name}: invalid JSON (${error.message}).`);
    }
    const entries = Array.isArray(parsed) ? parsed : [parsed];
    if (!entries.length) throw new Error(`${file.name}: the JSON array is empty.`);
    entries.forEach((entry, index) => {
      validateEntry(entry, file.name, index);
      const name = String(entry.name || `${file.name.replace(/\.json$/i, '')}_${index + 1}`);
      jobs.push({
        id: newId(),
        name,
        fileName: `${safeFileName(name)}.json`,
        json: JSON.stringify([entry], null, 2),
        status: 'pending',
        attempts: 0,
        error: '',
        addedAt: Date.now()
      });
    });
  }
  return jobs;
}

function getSettings() {
  return {
    modelName: $('modelName').value,
    msa: $('msaSetting').value,
    template: $('templateSetting').value,
    delayMs: Math.max(1000, Number($('jobDelay').value) || 3000),
    outcomeTimeoutMs: Math.max(30000, (Number($('outcomeTimeout').value) || 180) * 1000)
  };
}

function applySettings(settings = {}) {
  if (settings.modelName !== undefined) $('modelName').value = settings.modelName;
  if (settings.msa) $('msaSetting').value = settings.msa;
  if (settings.template) $('templateSetting').value = settings.template;
  if (settings.delayMs) $('jobDelay').value = settings.delayMs;
  if (settings.outcomeTimeoutMs) $('outcomeTimeout').value = Math.round(settings.outcomeTimeoutMs / 1000);
}

function renderState(state) {
  const counts = state.queue.reduce((acc, job) => {
    acc[job.status] = (acc[job.status] || 0) + 1;
    return acc;
  }, {});
  const total = state.queue.length;
  $('queueSummary').textContent = total
    ? `${total} total · ${counts.pending || 0} pending · ${(counts.reviewing || 0) + (counts.submitting || 0)} active · ${counts.submitted || 0} submitted · ${counts.skipped || 0} skipped · ${counts.failed || 0} failed`
    : 'Queue is empty.';

  const selection = nextPendingSelection(state);
  $('queuePosition').textContent = selection
    ? `Next JSON: ${selection.job.name} (${selection.index + 1}/${total})`
    : 'No pending JSON selected.';
  $('previousJson').disabled = !selection;
  $('nextJson').disabled = !selection;

  if (state.note) {
    const kind = state.paused ? 'warn' : state.running ? 'ok' : 'info';
    setStatus(state.note, kind);
  } else if (state.running) {
    setStatus('Queue is running. Watch the progress panel on the Protenix page.', 'ok');
  }
}

function pendingCandidates(state) {
  return state.queue
    .map((job, index) => ({ job, index }))
    .filter(({ job }) => job.status === 'pending');
}

function nextPendingSelection(state) {
  const candidates = pendingCandidates(state);
  if (!candidates.length) return null;
  const total = state.queue.length;
  const cursor = Number.isInteger(state.queueCursor)
    ? ((state.queueCursor % total) + total) % total
    : candidates[0].index;
  return candidates.find(({ index }) => index >= cursor) || candidates[0];
}

async function selectAdjacentJson(direction) {
  const state = await readState();
  const candidates = pendingCandidates(state);
  if (!candidates.length) {
    setStatus('There are no pending JSON jobs to select.', 'warn');
    return;
  }
  const displayed = nextPendingSelection(state);
  const cursor = displayed?.index ?? candidates[0].index;
  const selected = direction < 0
    ? ([...candidates].reverse().find(({ index }) => index < cursor) || candidates[candidates.length - 1])
    : (candidates.find(({ index }) => index > cursor) || candidates[0]);
  state.queueCursor = selected.index;
  state.note = `Selected next JSON: ${selected.job.name}.`;
  await writeState(state);
}

async function getActiveProtenixTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) throw new Error('No active browser tab was found.');
  if (!/^https?:\/\/([a-z0-9-]+\.)*protenix-server\.com\//i.test(tab.url || '')) {
    throw new Error('Open the Protenix submission page in this tab first.');
  }
  return tab;
}

async function sendToPage(type, payload = {}) {
  const tab = await getActiveProtenixTab();
  try {
    return await chrome.tabs.sendMessage(tab.id, { type, ...payload });
  } catch (firstError) {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    await new Promise((resolve) => setTimeout(resolve, 250));
    return chrome.tabs.sendMessage(tab.id, { type, ...payload });
  }
}

$('addFiles').addEventListener('click', async () => {
  const files = Array.from($('jsonFiles').files || []);
  if (!files.length) { setStatus('Choose at least one Protenix JSON file.', 'err'); return; }
  try {
    setStatus('Reading JSON files…');
    const jobs = await parseFiles(files);
    const state = await readState();
    if (!state.queue.some((job) => job.status === 'pending' || job.status === 'failed')) {
      state.queueCursor = state.queue.length;
    }
    state.queue.push(...jobs);
    state.note = `Added ${jobs.length} job${jobs.length === 1 ? '' : 's'} to the queue.`;
    await writeState(state);
    $('jsonFiles').value = '';
  } catch (error) {
    setStatus(error.message, 'err');
  }
});

$('clearQueue').addEventListener('click', async () => {
  if (!confirm('Clear the entire local submission queue? This does not delete anything from Protenix.')) return;
  const state = emptyState();
  applySettings(state.settings);
  await writeState(state);
  setStatus('Local queue cleared.', 'ok');
});

$('previousJson').addEventListener('click', () => selectAdjacentJson(-1));
$('nextJson').addEventListener('click', () => selectAdjacentJson(1));

$('startQueue').addEventListener('click', async () => {
  try {
    const tab = await getActiveProtenixTab();
    const state = await readState();
    if (!state.queue.some((job) => job.status === 'pending' || job.status === 'failed')) {
      throw new Error('There are no pending jobs in the queue.');
    }
    state.queue.forEach((job) => {
      if (job.status === 'failed') { job.status = 'pending'; job.error = ''; }
    });
    state.settings = getSettings();
    state.running = true;
    state.paused = false;
    state.note = 'Starting the Protenix submission queue…';
    state.submitUrl = `${new URL(tab.url).origin}/model/prediction/add`;
    await writeState(state);
    await sendToPage('PX_RUN');
    window.close();
  } catch (error) {
    setStatus(error.message, 'err');
  }
});

$('resumeQueue').addEventListener('click', async () => {
  try {
    const state = await readState();
    if (!state.queue.length) throw new Error('The queue is empty.');
    state.running = true;
    state.paused = false;
    state.note = 'Resuming the queue…';
    await writeState(state);
    await sendToPage('PX_RESUME');
    window.close();
  } catch (error) {
    setStatus(error.message, 'err');
  }
});

$('stopQueue').addEventListener('click', async () => {
  const state = await readState();
  const current = state.queue.find((job) => job.id === state.currentId);
  state.running = false;
  state.paused = true;
  state.note = current?.status === 'reviewing' && !current.serverRequestSentAt
    ? 'Queue stopped before final confirmation; no server request was sent for the current JSON.'
    : 'Queue stopped. Any server request already sent was not reversed.';
  await writeState(state);
  try { await sendToPage('PX_STOP'); } catch (_) { /* state is already safely stopped */ }
});

$('markSubmitted').addEventListener('click', async () => {
  try {
    await sendToPage('PX_MARK_SUBMITTED');
    window.close();
  } catch (error) {
    setStatus(error.message, 'err');
  }
});

$('retryCurrent').addEventListener('click', async () => {
  try {
    const state = await readState();
    const index = state.queue.findIndex((job) => job.id === state.currentId);
    if (index < 0) throw new Error('There is no current JSON to retry.');
    const current = state.queue[index];
    if (!confirm(`Retry ${current.name}? First verify that it was not accepted in Protenix history, or you could create a duplicate prediction.`)) return;
    current.status = 'pending';
    current.error = '';
    delete current.serverRequestSentAt;
    delete current.challengeSeen;
    delete current.pageTimeOrigin;
    delete current.submissionUrl;
    state.currentId = null;
    state.queueCursor = index;
    state.running = false;
    state.paused = true;
    state.note = `${current.name} was returned to pending and selected as the next JSON.`;
    await writeState(state);
    try { await sendToPage('PX_STOP'); } catch (_) { /* storage state is already paused */ }
  } catch (error) {
    setStatus(error.message, 'err');
  }
});

$('skipCurrent').addEventListener('click', async () => {
  try {
    await sendToPage('PX_SKIP_CURRENT');
    window.close();
  } catch (error) {
    setStatus(error.message, 'err');
  }
});

$('openGenerator').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('generator.html') });
});

$('downloadPredictions').addEventListener('click', async () => {
  const desiredDownloads = Math.max(1, Number($('downloadCount').value) || 0);
  const delayMs = Math.max(250, Number($('downloadDelay').value) || 750);
  try {
    await sendToPage('PX_DOWNLOAD', { desiredDownloads, delayMs });
    setStatus(`Downloading up to ${desiredDownloads} completed prediction files. Watch the page panel.`, 'ok');
    window.close();
  } catch (error) {
    setStatus(error.message, 'err');
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEY]) renderState(changes[STORAGE_KEY].newValue || emptyState());
});

(async () => {
  const state = await readState();
  applySettings(state.settings);
  renderState(state);
})();
