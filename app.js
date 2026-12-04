const audio = document.querySelector('#audio');
const video = document.querySelector('#video');
const gainSlider = document.querySelector('#gain');
const gainValue = document.querySelector('#gainValue');
const fileInput = document.querySelector('#fileInput');
const dropZone = document.querySelector('#dropZone');
const libraryElement = document.querySelector('#library');
const libraryCount = document.querySelector('#libraryCount');
const trackName = document.querySelector('#trackName');
const trackMeta = document.querySelector('#trackMeta');
const emptyPlayer = document.querySelector('#emptyPlayer');
const removeTrack = document.querySelector('#removeTrack');
const clearAll = document.querySelector('#clearAll');
const loudWarning = document.querySelector('#loudWarning');

let audioContext;
let gainNode;
let sourceNode;
let currentMedia = null;
let pendingGain = null;
let db;

const mediaList = [];

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('DuckMusicLibrary', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('files', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function dbTransaction(storeName, mode = 'readonly') {
  return db.transaction(storeName, mode).objectStore(storeName);
}

async function saveFile(record) {
  await openDatabase();
  return new Promise((resolve, reject) => {
    const request = dbTransaction('files', 'readwrite').put(record);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function deleteFile(id) {
  return new Promise((resolve, reject) => {
    const request = dbTransaction('files', 'readwrite').delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function clearLibrary() {
  return new Promise((resolve, reject) => {
    const request = dbTransaction('files', 'readwrite').clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function getLibrary() {
  return new Promise((resolve, reject) => {
    const request = dbTransaction('files').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function formatBytes(bytes) {
  if (!bytes) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function ensureAudioGraph(mediaElement) {
  if (!audioContext) {
    audioContext = new AudioContext();

    // A compressor limits dangerous sharp peaks while preserving usable loudness.
    const compressor = audioContext.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 12;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;

    gainNode = audioContext.createGain();
    gainNode.gain.value = gainSlider.value / 100;
    gainNode.connect(compressor);
    compressor.connect(audioContext.destination);
  }

  if (sourceNode) {
    try { sourceNode.disconnect(); } catch (_) {}
  }
  sourceNode = audioContext.createMediaElementSource(mediaElement);
  sourceNode.connect(gainNode);
}

async function playRecord(record) {
  await audioContext?.resume();
  const mediaElement = record.type.startsWith('video/') ? video : audio;
  const other = mediaElement === video ? audio : video;

  other.pause();
  other.hidden = true;
  mediaElement.hidden = false;
  emptyPlayer.hidden = true;

  if (mediaElement.src && mediaElement.src.startsWith('blob:')) {
    URL.revokeObjectURL(mediaElement.src);
  }

  mediaElement.src = URL.createObjectURL(record.blob);
  mediaElement.load();
  ensureAudioGraph(mediaElement);
  await audioContext.resume();

  currentMedia = record;
  trackName.textContent = record.name;
  trackMeta.textContent = `${record.type.split('/')[0]} · ${formatBytes(record.size)}`;
  removeTrack.disabled = false;

  try { await mediaElement.play(); } catch (_) {}
}

async function addFiles(files) {
  for (const file of files) {
    if (!file.type.startsWith('audio/') && !file.type.startsWith('video/')) continue;

    const record = {
      id: crypto.randomUUID(),
      name: file.name,
      type: file.type,
      size: file.size,
      added: Date.now(),
      blob: file
    };

    await saveFile(record);
  }
  await refreshLibrary();
}

async function refreshLibrary() {
  const records = await getLibrary();
  records.sort((a, b) => b.added - a.added);
  mediaList.splice(0, mediaList.length, ...records);

  libraryCount.textContent = `${records.length} ${records.length === 1 ? 'file' : 'files'}`;
  libraryElement.replaceChildren();

  for (const record of records) {
    const item = document.createElement('div');
    item.className = 'library-item';

    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'library-play';

    const name = document.createElement('span');
    name.className = 'library-name';
    name.text = record.name;

    const meta = document.createElement('span');
    meta.className = 'library-meta';
    meta.textContent = `${record.type.split('/')[0]} · ${formatBytes(record.size)}`;

    play.append(name, meta);
    play.addEventListener('click', () => playRecord(record));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'ghost library-delete';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${record.name}`);
    remove.addEventListener('click', async () => {
      if (currentMedia?.id === record.id) {
        audio.pause(); video.pause();
        audio.removeAttribute('src'); video.removeAttribute('src');
        currentMedia = null;
        emptyPlayer.hidden = false;
        trackName.textContent = 'No track selected';
        trackMeta.textContent = 'Audio and video';
        removeTrack.disabled = true;
        audio.hidden = true;
        video.hidden = true;
      }
      await deleteFile(record.id);
      await refreshLibrary();
    });

    item.append(play, remove);
    libraryElement.append(item);
  }
}

function setGain(value, confirmHighVolume = true) {
  if (value > 100 && confirmHighVolume) {
    pendingGain = value;
    loudWarning.showModal();
    gainSlider.value = '100';
    gainValue.textContent = '100%';
    return;
  }

  gainSlider.value = String(value);
  gainValue.textContent = `${value}%`;
  if (gainNode && audioContext) {
    gainNode.gain.setTargetAtTime(value / 100, audioContext.currentTime, 0.02);
  }
}

gainSlider.addEventListener('input', () => {
  const value = Number(gainSlider.value);
  if (value > 100) {
    setGain(value, true);
  } else {
    setGain(value, false);
  }
});

document.querySelector('#confirmBoost').addEventListener('click', () => {
  if (pendingGain !== null) setGain(pendingGain, false);
  pendingGain = null;
});

loudWarning.addEventListener('close', () => {
  if (loudWarning.returnValue !== 'confirm') {
    setGain(100, false);
  }
  pendingGain = null;
});

fileInput.addEventListener('change', () => {
  addFiles(fileInput.files);
  fileInput.value = '';
});

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('keydown', event => {
  if (event.key === 'Enter' || event.key === ' ') fileInput.click();
});

for (const eventName of ['dragenter', 'dragover']) {
  dropZone.addEventListener(eventName, event => {
    event.preventDefault();
    dropZone.classList.add('dragging');
  });
}
for (const eventName of ['dragleave', 'drop']) {
  dropZone.addEventListener(eventName, event => {
    event.preventEvent?.();
    event.preventDefault();
    dropZone.classList.remove('dragging');
  });
}
dropZone.addEventListener('drop', event => addFiles(event.dataTransfer.files));

removeTrack.addEventListener('click', () => {
  if (!currentMedia) return;
  const record = currentMedia;
  document.querySelector(`.library-delete`)?.click();
  deleteFile(record.id).then(refreshLibrary);
});

clearAll.addEventListener('click', async () => {
  if (!confirm('Clear every saved file from DuckMusic?')) return;
  await clearLibrary();
  audio.pause(); video.pause();
  audio.removeAttribute('src'); video.removeAttribute('src');
  currentMedia = null;
  emptyPlayer.hidden = false;
  trackName.textContent = 'No track selected';
  trackMeta.textContent = 'Audio and video';
  removeTrack.disabled = true;
  audio.hidden = true;
  video.hidden = true;
  await refreshLibrary();
});

(async () => {
  db = await openDatabase();
  await refreshLibrary();
})();
