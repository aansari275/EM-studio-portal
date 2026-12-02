// Rebuild the library index by hand: npm run index:library
// Writes library_index/* only. See netlify/lib/libraryIndex.mts.
import { buildLibraryIndex } from '../netlify/lib/libraryIndex.mts';

const r = await buildLibraryIndex((m) => console.log(m));
console.log(JSON.stringify(r));
