// Keeps the last export on this device (IndexedDB). Nothing is sent anywhere.
const open = () => new Promise((resolve, reject) => {
  const req = indexedDB.open('tana-graph-xr', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('files');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function run(mode, action) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('files', mode);
      const req = action(tx.objectStore('files'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const saveExport = (file) => run('readwrite', (s) => s.put(file, 'export'));
export const loadExport = () => run('readonly', (s) => s.get('export'));
export const forgetExport = () => run('readwrite', (s) => s.delete('export'));
