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
const downloadOriginal = document.querySelector('#downloadOriginal');
const downloadWav = document.querySelector('#downloadWav');
const exportStatus = document.querySelector('#exportStatus');
const clearAll = document.querySelector('#clearAll');
const loudWarning = document.querySelector('#loudWarning');
const youtubeUrl = document.querySelector('#youtubeUrl');
const youtubeStatus = document.querySelector('#youtubeStatus');

let audioContext;
let gainNode;
let currentMedia = null;
let pendingGain = null;
let db;
const sourceNodes = new WeakMap();
const mediaList = [];

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('DuckMusicLibrary', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function dbTransaction(storeName, mode = 'readonly') {
  return db.transaction(storeName, mode).objectStore(storeName);
}

function saveFile(record) {
  return new Promise((resolve, reject) => {
    const request = dbTransaction('files', 'readwrite').put(record);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function deleteFile(id) {
  return new Promise((resolve, reject) => {
    const request = dbTransaction('files', 'readwrite').delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function clearLibrary() {
  return new Promise((resolve, reject) => {
    const request = dbTransaction('files', 'readwrite').clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function getLibrary() {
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
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('Audio amplification is not supported by this browser.');
    audioContext = new AudioContextClass();
    const compressor = audioContext.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 12;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    gainNode = audioContext.createGain();
    gainNode.gain.value = Number(gainSlider.value) / 100;
    gainNode.connect(compressor);
    compressor.connect(audioContext.destination);
  }
  let sourceNode = sourceNodes.get(mediaElement);
  if (!sourceNode) {
    sourceNode = audioContext.createMediaElementSource(mediaElement);
    sourceNode.connect(gainNode);
    sourceNodes.set(mediaElement, sourceNode);
  }
}

async function playRecord(record) {
  const mediaElement = record.type.startsWith('video/') ? video : audio;
  const other = mediaElement === video ? audio : video;
  other.pause();
  other.hidden = true;
  mediaElement.hidden = false;
  emptyPlayer.hidden = true;
  if (mediaElement.src?.startsWith('blob:')) URL.revokeObjectURL(mediaElement.src);
  mediaElement.src = URL.createObjectURL(record.blob);
  mediaElement.load();
  try {
    ensureAudioGraph(mediaElement);
    await audioContext.resume();
  } catch (error) {
    exportStatus.textContent = error.message;
  }
  currentMedia = record;
  trackName.textContent = record.name;
  trackMeta.textContent = `${record.type.split('/')[0]} · ${formatBytes(record.size)}`;
  removeTrack.disabled = false;
  downloadOriginal.disabled = false;
  downloadWav.disabled = !record.type.startsWith('audio/');
  exportStatus.textContent = '';
  try { await mediaElement.play(); } catch (_) { /* User can press the native play control. */ }
}

async function addFiles(files) {
  for (const file of files) {
    if (!file.type.startsWith('audio/') && !file.type.startsWith('video/')) continue;
    await saveFile({
      id: crypto.randomUUID(),
      name: file.name,
      type: file.type,
      size: file.size,
      added: Date.now(),
      blob: file
    });
  }
  await refreshLibrary();
}

function resetPlayer() {
  audio.pause();
  video.pause();
  for (const mediaElement of [audio, video]) {
    if (mediaElement.src?.startsWith('blob:')) URL.revokeObjectURL(mediaElement.src);
    mediaElement.removeAttribute('src');
    mediaElement.load();
    mediaElement.hidden = true;
  }
  currentMedia = null;
  emptyPlayer.hidden = false;
  trackName.textContent = 'No track selected';
  trackMeta.textContent = 'Audio and video';
  removeTrack.disabled = true;
  downloadOriginal.disabled = true;
  downloadWav.disabled = true;
  exportStatus.textContent = '';
}

async function removeRecord(id) {
  if (currentMedia?.id === id) resetPlayer();
  await deleteFile(id);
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
    name.textContent = record.name;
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
    remove.addEventListener('click', () => removeRecord(record.id));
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
  if (gainNode && audioContext) gainNode.gain.setTargetAtTime(value / 100, audioContext.currentTime, 0.02);
}

gainSlider.addEventListener('input', () => {
  const value = Number(gainSlider.value);
  setGain(value, value > 100);
});
document.querySelector('#confirmBoost').addEventListener('click', () => {
  if (pendingGain !== null) setGain(pendingGain, false);
  pendingGain = null;
});
loudWarning.addEventListener('close', () => {
  if (loudWarning.returnValue !== 'confirm') setGain(100, false);
  pendingGain = null;
});

fileInput.addEventListener('change', () => {
  addFiles(fileInput.files).catch(error => alert(`Could not save file: ${error.message}`));
  fileInput.value = '';
});
dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('keydown', event => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    fileInput.click();
  }
});
for (const eventName of ['dragenter', 'dragover']) {
  dropZone.addEventListener(eventName, event => {
    event.preventDefault();
    dropZone.classList.add('dragging');
  });
}
for (const eventName of ['dragleave', 'drop']) {
  dropZone.addEventListener(eventName, event => {
    event.preventDefault();
    dropZone.classList.remove('dragging');
  });
}
dropZone.addEventListener('drop', event => {
  addFiles(event.dataTransfer.files).catch(error => alert(`Could not save file: ${error.message}`));
});

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeFilename(name) {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+$/g, '') || 'duckmusic-media';
}

downloadOriginal.addEventListener('click', () => {
  if (!currentMedia) return;
  downloadBlob(currentMedia.blob, safeFilename(currentMedia.name));
  exportStatus.textContent = 'Downloading the original imported file.';
});

function encodeWav(audioBuffer) {
  const channelCount = Math.min(audioBuffer.numberOfChannels, 2);
  const sampleRate = audioBuffer.sampleRate;
  const frameCount = audioBuffer.length;
  const dataBytes = frameCount * channelCount * 2;
  const output = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(output);
  const writeText = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channelCount * 2, true);
  view.setUint16(32, channelCount * 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataBytes, true);
  const channels = Array.from({ length: channelCount }, (_, index) => audioBuffer.getChannelData(index));
  let offset = 44;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const sample = Math.max(-1, Math.min(1, channels[channel][frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([output], { type: 'audio/wav' });
}

downloadWav.addEventListener('click', async () => {
  if (!currentMedia || !currentMedia.type.startsWith('audio/')) return;
  const record = currentMedia;
  downloadWav.disabled = true;
  exportStatus.textContent = 'Converting audio to WAV…';
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('Audio decoding is not supported in this browser.');
    const context = new AudioContextClass();
    try {
      const buffer = await context.decodeAudioData(await record.blob.arrayBuffer());
      const wav = encodeWav(buffer);
      const baseName = safeFilename(record.name).replace(/\.[^.]*$/, '') || 'audio';
      downloadBlob(wav, `${baseName}.wav`);
      exportStatus.textContent = `WAV exported (${formatBytes(wav.size)}).`;
    } finally {
      await context.close();
    }
  } catch (error) {
    exportStatus.textContent = `WAV export failed: ${error.message}`;
  } finally {
    downloadWav.disabled = !currentMedia?.type.startsWith('audio/');
  }
});

removeTrack.addEventListener('click', () => {
  if (currentMedia) removeRecord(currentMedia.id);
});
clearAll.addEventListener('click', async () => {
  if (!confirm('Clear every saved file from DuckMusic?')) return;
  await clearLibrary();
  resetPlayer();
  await refreshLibrary();
});

function getYoutubeLink() {
  let parsed;
  try { parsed = new URL(youtubeUrl.value.trim()); } catch (_) { return null; }
  const allowedHosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be'];
  if (parsed.protocol !== 'https:' || !allowedHosts.includes(parsed.hostname.toLowerCase())) return null;
  return parsed.href;
}

document.querySelector('#copyYoutube').addEventListener('click', async () => {
  const link = getYoutubeLink();
  if (!link) {
    youtubeStatus.textContent = 'Paste a valid HTTPS YouTube link first.';
    return;
  }
  try {
    await navigator.clipboard.writeText(link);
    youtubeStatus.textContent = 'YouTube link copied.';
  } catch (_) {
    youtubeUrl.focus();
    youtubeUrl.select();
    youtubeStatus.textContent = 'Clipboard access is unavailable. The link is selected—copy it manually.';
  }
});
document.querySelector('#openYoutube').addEventListener('click', () => {
  const link = getYoutubeLink();
  if (!link) {
    youtubeStatus.textContent = 'Paste a valid HTTPS YouTube link first.';
    return;
  }
  window.open(link, '_blank', 'noopener,noreferrer');
  youtubeStatus.textContent = 'Opened YouTube in a new tab.';
});
youtubeUrl.addEventListener('input', () => { youtubeStatus.textContent = ''; });

(async () => {
  try {
    db = await openDatabase();
    await refreshLibrary();
  } catch (error) {
    alert(`DuckMusic could not open local storage: ${error.message}`);
  }
})();
