import { readGraph, withoutImports } from './tana.js';
import { layout, timeline, lifeMap } from './layout.js';

self.onmessage = async ({ data: { file, emailDomains } }) => {
  try {
    const start = performance.now();
    const graph = withoutImports(readGraph(JSON.parse(await file.text())), emailDomains);
    if (!graph.nodes.length) throw new Error('The export contains no visible nodes.');
    const shape = layout(graph);
    const life = lifeMap(graph, shape.positions);
    self.postMessage({ universe: { ...graph, ...shape, time: timeline(graph), life, ms: Math.round(performance.now() - start) } });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
