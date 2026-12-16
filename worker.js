import { summarize } from './parser.js';

self.onmessage = async ({ data: file }) => {
  try {
    const start = performance.now();
    const stats = summarize(JSON.parse(await file.text()));
    self.postMessage({ stats: { ...stats, ms: Math.round(performance.now() - start) } });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
