import { buildLibraryIndex } from '../lib/libraryIndex.mts';

/**
 * Rebuilds the library index every 6 hours (about 37.6k document reads a run).
 * Between runs the browser adds records created or edited since `builtAt`
 * itself (src/lib/libraryIndex.ts), and tag filters read tags live, so the
 * index only needs to be roughly current.
 */
export default async () => {
  const r = await buildLibraryIndex((m) => console.log(m));
  return new Response(JSON.stringify(r), { headers: { 'Content-Type': 'application/json' } });
};

export const config = { schedule: '0 */6 * * *' };
