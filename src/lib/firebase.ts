import { initializeApp } from 'firebase/app';
import { API } from './erp';
import { fixStorageUrl } from './img';
import { parseSlideLayout, type SlideLayout } from './deckSlots';
import { parsePhotoOriginals, type PhotoOriginal } from './photoOriginals';
import type { RoomImage } from './roomImages';
import { parseRoomImages } from './roomSetting';
import { prepareUpload, uploadWithProgress, type UploadStatus } from './uploadPrep';
import {
  getFirestore,
  connectFirestoreEmulator,
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  setDoc,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  Timestamp,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
} from 'firebase/firestore';
import {
  getStorage,
  connectStorageEmulator,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
} from 'firebase/storage';

// Firebase configuration for easternmillscom project
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyDummyKeyForDevelopment',
  authDomain: 'easternmillscom.firebaseapp.com',
  projectId: 'easternmillscom',
  storageBucket: 'easternmillscom.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

// Initialize Firebase — Eastern Mills (dispatches, sample bazar, showroom, rug gallery)
const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const storage = getStorage(app);
// A private copy to test on (Firebase emulators on this computer). Never in a build.
if (import.meta.env.DEV && import.meta.env.VITE_PRIVATE_COPY) {
  connectFirestoreEmulator(db, '127.0.0.1', 8085);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
}

// ─── Kapetto (kapetto-daa5e) — separate Firebase project for kapetto_* data ───
const kapettoConfig = {
  apiKey: import.meta.env.VITE_KAPETTO_API_KEY || '',
  authDomain: 'kapetto-daa5e.firebaseapp.com',
  projectId: 'kapetto-daa5e',
  storageBucket: 'kapetto-daa5e.firebasestorage.app',
};
const kapettoApp = initializeApp(kapettoConfig, 'kapetto');
export const dbKapetto = getFirestore(kapettoApp);
// Storage stays on EM bucket (kapetto assets live there by design)

// Collection references
const DISPATCHES_COLLECTION = 'sample_dispatches_to_buyers';
const SAMPLE_BAZAR_COLLECTION = 'sample_bazar';
const SHOWROOM_COLLECTION = 'showroom_products';
const EMPL_DESIGNS_COLLECTION = 'empl_designs';
const KAPETTO_PIPELINE_COLLECTION = 'kapetto_pipeline';
const KAPETTO_SAMPLE_KITS_COLLECTION = 'kapetto_sample_kits';

// ============================================
// Types
// ============================================

export interface DispatchPhoto {
  type: string;
  url: string;
  carpetNo: string;
  uploadedAt: string;
}

export interface DispatchProduct {
  carpetNo: string;
  emDesignName: string;
  clientDesignName?: string;
  quality?: string;
  // Raw photos from dispatch (reference only)
  rawPhotos: {
    frontPhoto?: string;
    backPhoto?: string;
    labelPhoto?: string;
    dyedHankPhoto?: string;
  };
  // Studio quality photos (uploaded by photographer)
  studioPhotos: DispatchPhoto[];
}

export interface DispatchForPhotos {
  id: string;
  buyerName: string;
  buyerCode: string;
  dispatchDate: string;
  products: DispatchProduct[];
  hasStudioPhotos: boolean;
  studioPhotoCount: number;
  pptFile?: {
    url: string;
    name: string;
    uploadedAt: string;
  };
}

export interface SampleBazarPhoto {
  type: string;
  url: string;
  uploadedAt: string;
}

export interface SampleBazarForPhotos {
  id: string;
  carpetNo: string;
  emDesignName: string;
  quality: string;
  createdAt: string;
  photos: SampleBazarPhoto[];
  hasPhotos: boolean;
  photoCount: number;
}

// ============================================
// Kapetto Kits Types
// ============================================

export interface KapettoKit {
  id: string;
  name: string;
  company: string;
  title?: string;
  segment?: string;
  stage: string;
  designerCode?: string;
  kitPhotos?: string[];
  sampleKitId?: string;
  updatedAt: any;
}

export interface KapettoSampleKitProduct {
  productName: string;
  collectionName: string;
  imageUrl: string;
  material: string;
  construction: string;
  quantity: number;
  leadTime: string;
  psfPrice: number | null;
}

export interface KapettoSampleKit {
  id: string;
  pipelineLeadId: string;
  products: KapettoSampleKitProduct[];
}

// ============================================
// Utility Functions
// ============================================

function timestampToString(timestamp: Timestamp | Date | { seconds: number; nanoseconds: number } | string | null | undefined): string {
  const UNKNOWN_DATE = '2020-01-01T00:00:00.000Z';

  if (!timestamp) return UNKNOWN_DATE;
  if (typeof timestamp === 'string') return timestamp;
  if (timestamp instanceof Date) return timestamp.toISOString();
  if (typeof timestamp === 'object' && 'toDate' in timestamp && typeof timestamp.toDate === 'function') {
    return timestamp.toDate().toISOString();
  }
  if (typeof timestamp === 'object' && 'seconds' in timestamp) {
    return new Date(timestamp.seconds * 1000).toISOString();
  }
  return UNKNOWN_DATE;
}

// ============================================
// Sample Dispatches - For Studio Portal
// ============================================

/**
 * Get all dispatches that need photos
 */
export async function getPendingDispatches(): Promise<DispatchForPhotos[]> {
  try {
    const dispatchesRef = collection(db, DISPATCHES_COLLECTION);
    const q = query(dispatchesRef, orderBy('createdAt', 'desc'));
    const snapshot = await getDocs(q);

    return snapshot.docs.map((docSnap) => {
      const data = docSnap.data();

      // Map products from the actual dispatch structure
      const products = (data.products || []).map((p: any) => {
        // Raw photos from dispatch (for reference)
        const rawPhotos = {
          frontPhoto: p.frontPhoto || undefined,
          backPhoto: p.backPhoto || undefined,
          labelPhoto: p.labelPhoto || undefined,
          dyedHankPhoto: p.dyedHankPhoto || undefined,
        };

        // Studio photos (uploaded by photographer)
        const studioPhotos: DispatchPhoto[] = p.studioPhotos || [];

        return {
          carpetNo: p.carpetNo || '',
          emDesignName: p.emDesignName || p.designName || '',
          clientDesignName: p.clientDesignName,
          quality: p.rawMaterials?.undyedYarn || p.construction?.quality || p.quality || p.yarnType || p.material || '',
          rawPhotos,
          studioPhotos,
        };
      });

      // Count studio photos only
      const allStudioPhotos = products.flatMap((p: DispatchProduct) => p.studioPhotos);
      const hasStudioPhotos = products.length > 0 && products.every((p: DispatchProduct) =>
        p.studioPhotos.some(photo => photo.type === 'main')
      );

      return {
        id: docSnap.id,
        buyerName: data.buyerName || '',
        buyerCode: data.buyerCode || '',
        dispatchDate: timestampToString(data.dispatchDate || data.createdAt),
        products,
        hasStudioPhotos,
        studioPhotoCount: allStudioPhotos.length,
        pptFile: data.pptFile || undefined,
      };
    });
  } catch (error) {
    console.error('Error fetching dispatches:', error);
    return [];
  }
}

/**
 * Get a single dispatch for photo upload
 */
export async function getDispatchForPhotos(id: string): Promise<DispatchForPhotos | null> {
  try {
    const docRef = doc(db, DISPATCHES_COLLECTION, id);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists()) return null;

    const data = docSnap.data();

    // Map products from the actual dispatch structure
    const products = (data.products || []).map((p: any) => {
      // Raw photos from dispatch (for reference)
      const rawPhotos = {
        frontPhoto: p.frontPhoto || undefined,
        backPhoto: p.backPhoto || undefined,
        labelPhoto: p.labelPhoto || undefined,
        dyedHankPhoto: p.dyedHankPhoto || undefined,
      };

      // Studio photos (uploaded by photographer)
      const studioPhotos: DispatchPhoto[] = p.studioPhotos || [];

      return {
        carpetNo: p.carpetNo || '',
        emDesignName: p.emDesignName || p.designName || '',
        clientDesignName: p.clientDesignName,
        quality: p.rawMaterials?.undyedYarn || p.construction?.quality || p.quality || p.yarnType || p.material || '',
        rawPhotos,
        studioPhotos,
      };
    });

    // Count studio photos only
    const allStudioPhotos = products.flatMap((p: DispatchProduct) => p.studioPhotos);

    return {
      id: docSnap.id,
      buyerName: data.buyerName || '',
      buyerCode: data.buyerCode || '',
      dispatchDate: timestampToString(data.dispatchDate || data.createdAt),
      products,
      hasStudioPhotos: products.length > 0 && products.every((p: DispatchProduct) => p.studioPhotos.some(photo => photo.type === 'main')),
      studioPhotoCount: allStudioPhotos.length,
      pptFile: data.pptFile || undefined,
    };
  } catch (error) {
    console.error('Error fetching dispatch:', error);
    return null;
  }
}

/**
 * Upload a photo for a dispatch product
 * Saves to studioPhotos array within the product to avoid conflicts with existing photos
 */
export async function uploadDispatchPhoto(
  dispatchId: string,
  carpetNo: string,
  file: File,
  photoType: string
): Promise<string> {
  try {
    // Upload to Firebase Storage
    const extension = file.name.split('.').pop() || 'jpg';
    const fileName = `${carpetNo}_${photoType}_${Date.now()}.${extension}`;
    const storagePath = `studio-photos/dispatches/${dispatchId}/${fileName}`;

    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file);
    const downloadURL = await getDownloadURL(storageRef);

    // Update the dispatch document
    const docRef = doc(db, DISPATCHES_COLLECTION, dispatchId);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists()) throw new Error('Dispatch not found');

    const data = docSnap.data();
    const products = data.products || [];

    // Find and update the product with studioPhotos
    const updatedProducts = products.map((p: any) => {
      if (p.carpetNo === carpetNo || (!p.carpetNo && !carpetNo)) {
        const existingStudioPhotos = p.studioPhotos || [];
        // Remove existing photo of same type
        const filteredPhotos = existingStudioPhotos.filter((photo: any) => photo.type !== photoType);
        return {
          ...p,
          studioPhotos: [
            ...filteredPhotos,
            {
              type: photoType,
              url: downloadURL,
              carpetNo,
              uploadedAt: new Date().toISOString(),
            },
          ],
        };
      }
      return p;
    });

    await updateDoc(docRef, {
      products: updatedProducts,
      updatedAt: serverTimestamp(),
    });

    return downloadURL;
  } catch (error) {
    console.error('Error uploading dispatch photo:', error);
    throw error;
  }
}

// ============================================
// Sample Bazar - For Studio Portal
// ============================================

/**
 * Get all sample bazar items that need photos
 */
export async function getPendingSampleBazar(): Promise<SampleBazarForPhotos[]> {
  try {
    const sampleBazarRef = collection(db, SAMPLE_BAZAR_COLLECTION);
    const q = query(sampleBazarRef, orderBy('createdAt', 'desc'));
    const snapshot = await getDocs(q);

    return snapshot.docs.map((docSnap) => {
      const data = docSnap.data();
      const photos = data.photos || [];
      const hasMainPhoto = photos.some((p: any) => p.type === 'main');

      return {
        id: docSnap.id,
        carpetNo: data.carpetNo || '',
        emDesignName: data.emDesignName || data.designName || '',
        quality: data.quality || '',
        createdAt: timestampToString(data.createdAt),
        photos,
        hasPhotos: hasMainPhoto,
        photoCount: photos.length,
      };
    });
  } catch (error) {
    console.error('Error fetching sample bazar:', error);
    return [];
  }
}

/**
 * Get a single sample bazar item for photo upload
 */
export async function getSampleBazarForPhotos(id: string): Promise<SampleBazarForPhotos | null> {
  try {
    const docRef = doc(db, SAMPLE_BAZAR_COLLECTION, id);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists()) return null;

    const data = docSnap.data();
    const photos = data.photos || [];

    return {
      id: docSnap.id,
      carpetNo: data.carpetNo || '',
      emDesignName: data.emDesignName || data.designName || '',
      quality: data.quality || '',
      createdAt: timestampToString(data.createdAt),
      photos,
      hasPhotos: photos.some((p: any) => p.type === 'main'),
      photoCount: photos.length,
    };
  } catch (error) {
    console.error('Error fetching sample bazar item:', error);
    return null;
  }
}

/**
 * Upload a PPT file for a dispatch
 */
export async function uploadDispatchPpt(
  dispatchId: string,
  file: File
): Promise<string> {
  try {
    // Upload to Firebase Storage
    const extension = file.name.split('.').pop() || 'pptx';
    const fileName = `presentation_${Date.now()}.${extension}`;
    const storagePath = `studio-photos/dispatches/${dispatchId}/ppt/${fileName}`;

    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file);
    const downloadURL = await getDownloadURL(storageRef);

    // Update the dispatch document
    const docRef = doc(db, DISPATCHES_COLLECTION, dispatchId);

    await updateDoc(docRef, {
      pptFile: {
        url: downloadURL,
        name: file.name,
        uploadedAt: new Date().toISOString(),
      },
      updatedAt: serverTimestamp(),
    });

    return downloadURL;
  } catch (error) {
    console.error('Error uploading PPT:', error);
    throw error;
  }
}

/**
 * Upload a photo for a sample bazar product
 */
export async function uploadSampleBazarPhoto(
  productId: string,
  file: File,
  photoType: string
): Promise<string> {
  try {
    // Upload to Firebase Storage
    const extension = file.name.split('.').pop() || 'jpg';
    const fileName = `${photoType}_${Date.now()}.${extension}`;
    const storagePath = `sample-bazar/${productId}/${fileName}`;

    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file);
    const downloadURL = await getDownloadURL(storageRef);

    // Update the sample bazar document
    const docRef = doc(db, SAMPLE_BAZAR_COLLECTION, productId);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists()) throw new Error('Product not found');

    const data = docSnap.data();
    const existingPhotos = data.photos || [];

    // Remove existing photo of same type
    const filteredPhotos = existingPhotos.filter((photo: any) => photo.type !== photoType);

    await updateDoc(docRef, {
      photos: [
        ...filteredPhotos,
        {
          type: photoType,
          url: downloadURL,
          uploadedAt: new Date().toISOString(),
        },
      ],
      updatedAt: serverTimestamp(),
    });

    return downloadURL;
  } catch (error) {
    console.error('Error uploading sample bazar photo:', error);
    throw error;
  }
}

/**
 * Upload a STUDIO photo for a sample bazar product
 * This writes to the new `studioImages` array field (NOT the legacy photos array)
 * Studio photos are professional photos taken by the studio team
 */
export async function uploadSampleBazarStudioPhoto(
  productId: string,
  file: File,
  photoType: string = 'main'
): Promise<string> {
  try {
    // Upload to Firebase Storage - use studio subfolder
    const extension = file.name.split('.').pop() || 'jpg';
    const fileName = `studio_${photoType}_${Date.now()}.${extension}`;
    const storagePath = `sample-bazar/${productId}/studio/${fileName}`;

    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file);
    const downloadURL = await getDownloadURL(storageRef);

    // Update the sample bazar document - append to studioImages array
    const docRef = doc(db, SAMPLE_BAZAR_COLLECTION, productId);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists()) throw new Error('Product not found');

    const data = docSnap.data();
    const existingStudioImages = data.studioImages || [];

    // For 'main' type, replace existing main photo; for others, append
    let newStudioImages;
    if (photoType === 'main') {
      // Replace existing main photo
      newStudioImages = existingStudioImages.filter((img: any) => img.type !== 'main');
    } else {
      newStudioImages = [...existingStudioImages];
    }

    // Add the new photo
    newStudioImages.push({
      url: downloadURL,
      uploadedAt: new Date().toISOString(),
      uploadedBy: 'Studio Team',
      type: photoType,
    });

    await updateDoc(docRef, {
      studioImages: newStudioImages,
      updatedAt: serverTimestamp(),
    });

    return downloadURL;
  } catch (error) {
    console.error('Error uploading sample bazar studio photo:', error);
    throw error;
  }
}

/**
 * Get sample bazar items that need studio photos
 * Returns items that don't have any studioImages yet
 */
export async function getSampleBazarNeedingStudioPhotos(): Promise<SampleBazarForPhotos[]> {
  try {
    const sampleBazarRef = collection(db, SAMPLE_BAZAR_COLLECTION);
    const q = query(sampleBazarRef, orderBy('createdAt', 'desc'));
    const snapshot = await getDocs(q);

    return snapshot.docs
      .map((docSnap) => {
        const data = docSnap.data();
        const studioImages = data.studioImages || [];
        const photos = data.photos || [];
        const hasStudioMain = studioImages.some((img: any) => img.type === 'main');

        return {
          id: docSnap.id,
          carpetNo: data.carpetNo || '',
          emDesignName: data.designName || data.emDesignName || '',
          quality: data.quality || data.construction || '',
          createdAt: timestampToString(data.createdAt),
          photos,
          hasPhotos: hasStudioMain,
          photoCount: studioImages.length,
          // Additional fields for studio context
          studioImages,
          factoryImages: data.images || {},
        };
      })
      .filter((item) => !item.hasPhotos); // Only show items needing studio photos
  } catch (error) {
    console.error('Error fetching sample bazar for studio photos:', error);
    return [];
  }
}

// ============================================
// Showroom Products - Rug Gallery
// ============================================

export interface ShowroomProduct {
  id: string;
  baseStyleNumber: string; // Design identifier (e.g., "EM-17-AM-418")
  styleNumber: string; // Full ID with color (e.g., "EM-17-AM-418-GREY-YELLOW")
  displayName: string;
  firebaseUrl: string; // Main image URL
  additionalImages?: string[];
  color?: string;
  materials?: string;
  construction?: string;
  category?: string;
  size?: string;
  gsm?: string; // Grams per square meter
  createdAt?: string;
  // Source tracking
  source?: string; // e.g., "Heimtextil 2026"
  tags?: string[]; // e.g., ["Heimtextil 2026"]
  /** The studio picked the main photo by hand, so firebaseUrl is the hero
   *  even when another file happens to be named main.* */
  heroPinned?: boolean;
  /** Soft deleted from the studio. Hidden from the library, kept in the data. */
  deleted?: boolean;
  /** This record's own photo boxes on its deck slide, set in the preview.
   *  Absent means the house layout. See deckSlots.ts. */
  slideLayout?: SlideLayout;
  /** Cutouts kept from the Library preview and the photo each replaced,
   *  so Restore original can put it back. See photoOriginals.ts. */
  photoOriginals?: PhotoOriginal[];
  /** Room setting images kept from the preview, first = the one decks use. See roomSetting.ts. */
  roomImages?: RoomImage[];
}

export interface DesignGroup {
  designName: string; // baseStyleNumber
  displayName: string;
  mainImage: string;
  photoCount: number;
  colorVariants: ShowroomProduct[];
  materials?: string;
  construction?: string;
}

export interface EmplDesignPhoto {
  url: string;
  type: string;
  uploadedAt: string;
}

export interface EmplDesign {
  id: string;
  designName: string;
  displayName?: string;
  photos: EmplDesignPhoto[];
  linkedShowroomProducts: string[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Get showroom products with pagination (latest first)
 */
export async function getShowroomProducts(limitCount: number = 100): Promise<ShowroomProduct[]> {
  try {
    const showroomRef = collection(db, SHOWROOM_COLLECTION);
    const q = query(showroomRef, orderBy('createdAt', 'desc'), limit(limitCount));
    const snapshot = await getDocs(q);

    return snapshot.docs.map((docSnap) => mapShowroomDoc(docSnap));
  } catch (error) {
    console.error('Error fetching showroom products:', error);
    return [];
  }
}

/**
 * Get total count of showroom products
 */
export async function getShowroomProductsCount(): Promise<number> {
  try {
    const showroomRef = collection(db, SHOWROOM_COLLECTION);
    const snapshot = await getDocs(showroomRef);
    return snapshot.size;
  } catch (error) {
    console.error('Error getting count:', error);
    return 0;
  }
}

/**
 * Search showroom products by name, style number, color, etc.
 * Fetches all products and filters client-side (Firestore doesn't support full-text search)
 */
/**
 * The whole showroom set, downloaded once and reused for every keystroke.
 * Search is a substring match done here in the browser, so re-downloading
 * thousands of documents per letter typed made live search feel dead.
 * Anything that writes a product calls invalidateShowroomCache().
 */
let showroomDocsCache: { at: number; docs: Promise<any[]> } | null = null;
const SHOWROOM_CACHE_MS = 5 * 60 * 1000;

export function invalidateShowroomCache() {
  showroomDocsCache = null;
}

function loadAllShowroomDocs(): Promise<any[]> {
  if (showroomDocsCache && Date.now() - showroomDocsCache.at < SHOWROOM_CACHE_MS) {
    return showroomDocsCache.docs;
  }
  const docs = (async () => {
    const showroomRef = collection(db, SHOWROOM_COLLECTION);
    const allDocs: any[] = [];
    let lastDoc: any = null;
    const batchSize = 500;
    while (allDocs.length < 10000) {
      const q = lastDoc
        ? query(showroomRef, orderBy('createdAt', 'desc'), limit(batchSize), startAfter(lastDoc))
        : query(showroomRef, orderBy('createdAt', 'desc'), limit(batchSize));
      const snapshot = await getDocs(q);
      if (snapshot.empty) break;
      allDocs.push(...snapshot.docs);
      lastDoc = snapshot.docs[snapshot.docs.length - 1];
      if (snapshot.docs.length < batchSize) break;
    }
    return allDocs;
  })();
  showroomDocsCache = { at: Date.now(), docs };
  docs.catch(() => { showroomDocsCache = null; });
  return docs;
}

export interface ShowroomPage {
  items: ShowroomProduct[];
  total: number;
  /** Where the next page starts, or null when this was the last one. */
  nextOffset: number | null;
}

/** Every field the search matches on, for the local fallback scan. */
function matchesLocally(d: any, id: string, term: string): boolean {
  return (
    d.displayName?.toLowerCase().includes(term) ||
    d.styleNumber?.toLowerCase().includes(term) ||
    d.baseStyleNumber?.toLowerCase().includes(term) ||
    d.productId?.toLowerCase().includes(term) ||
    d.construction?.toLowerCase().includes(term) ||
    d.color?.toLowerCase().includes(term) ||
    d.category?.toLowerCase().includes(term) ||
    d.materials?.toLowerCase().includes(term) ||
    d.size?.toLowerCase().includes(term) ||
    d.gsm?.toLowerCase().includes(term) ||
    id.toLowerCase().includes(term)
  );
}

/**
 * One page of a showroom search, newest first.
 *
 * Server-side first: the function keeps a slim index of every record, so the
 * browser only receives the page it asked for. The local scan below stays as a
 * fallback for `vite dev`, where Netlify functions are not running, and slices
 * the same way so paging behaves identically there.
 */
export async function searchShowroomPage(
  searchTerm: string,
  offset = 0,
  pageSize = 60
): Promise<ShowroomPage> {
  try {
    const res = await fetch(
      `${API}/api/search?q=${encodeURIComponent(searchTerm)}&n=${pageSize}&offset=${offset}`
    );
    if (res.ok) {
      const body = await res.json();
      if (Array.isArray(body.items)) {
        const items = body.items.map((d: any) => mapShowroomData(d.id, d));
        // An older deployed function answers without paging fields. Treat that
        // as a single page rather than asking again for the same records.
        const total = typeof body.total === 'number' ? body.total : offset + items.length;
        const nextOffset = typeof body.nextOffset === 'number' ? body.nextOffset : null;
        return { items, total, nextOffset };
      }
    }
  } catch {
    /* fall through to the local scan */
  }
  try {
    const term = searchTerm.toLowerCase();
    const matched = (await loadAllShowroomDocs()).filter((d) => matchesLocally(d.data(), d.id, term));
    const end = offset + pageSize;
    return {
      items: matched.slice(offset, end).map((d) => mapShowroomDoc(d)),
      total: matched.length,
      nextOffset: end < matched.length ? end : null,
    };
  } catch (error) {
    console.error('Error searching showroom products:', error);
    return { items: [], total: 0, nextOffset: null };
  }
}

/** Unpaged search, kept for the older Rug Gallery page. */
export async function searchShowroomProducts(searchTerm: string, limitCount: number = 200): Promise<ShowroomProduct[]> {
  return (await searchShowroomPage(searchTerm, 0, limitCount)).items;
}

/**
 * Map Firestore doc to ShowroomProduct
 */
function mapShowroomDoc(docSnap: any): ShowroomProduct {
  return mapShowroomData(docSnap.id, docSnap.data());
}

/** Same mapping for a plain object, as returned by /api/search. */
export function mapShowroomData(id: string, data: any): ShowroomProduct {

  const mainImage = fixStorageUrl(data.firebaseUrl || data.imageUrl || '');
  // Support both field names: additionalImages (showroom) and additionalImageUrls (heimtextil)
  const additionalImages = data.additionalImages || data.additionalImageUrls || [];

  let baseStyleNumber = data.baseStyleNumber || '';
  if (!baseStyleNumber) {
    const name = data.styleNumber || data.displayName || '';
    const parts = name.split('-');
    baseStyleNumber = parts.length >= 4 ? parts.slice(0, 4).join('-') : name;
  }

  let materialsStr = data.materials || '';
  if (Array.isArray(data.materials)) {
    materialsStr = data.materials.map((m: any) => typeof m === 'string' ? m : m.name).filter(Boolean).join(', ');
  }

  return {
    id,
    baseStyleNumber,
    styleNumber: data.styleNumber || data.displayName || '',
    displayName: data.displayName || data.styleNumber || '',
    firebaseUrl: mainImage,
    additionalImages: Array.isArray(additionalImages) ? additionalImages.map(fixStorageUrl) : [],
    color: data.color || '',
    materials: materialsStr,
    construction: data.construction || '',
    category: data.category || '',
    size: data.size || '',
    gsm: data.gsm || '',
    createdAt: timestampToString(data.createdAt),
    source: data.source || '',
    tags: data.tags || [],
    heroPinned: !!data.heroPinned,
    deleted: !!data.deletedAt,
    slideLayout: parseSlideLayout(data.slideLayout),
    photoOriginals: parsePhotoOriginals(data.photoOriginals),
    roomImages: parseRoomImages(data.roomImages),
  };
}

/**
 * Get showroom products grouped by design (baseStyleNumber)
 */
export async function getShowroomProductsGrouped(): Promise<DesignGroup[]> {
  const products = await getShowroomProducts();

  // Group by baseStyleNumber
  const grouped = products.reduce((acc, product) => {
    const key = product.baseStyleNumber || product.styleNumber;
    if (!acc[key]) {
      acc[key] = [];
    }
    acc[key].push(product);
    return acc;
  }, {} as Record<string, ShowroomProduct[]>);

  // Convert to DesignGroup array
  return Object.entries(grouped).map(([designName, variants]) => {
    const firstVariant = variants[0];

    // Count all photos (main + additional for all variants)
    const photoCount = variants.reduce((count, v) => {
      let c = v.firebaseUrl ? 1 : 0;
      c += v.additionalImages?.length || 0;
      return count + c;
    }, 0);

    return {
      designName,
      displayName: designName,
      mainImage: firstVariant.firebaseUrl || '',
      photoCount,
      colorVariants: variants,
      materials: firstVariant.materials,
      construction: firstVariant.construction,
    };
  }).sort((a, b) => a.designName.localeCompare(b.designName));
}

/**
 * Get a single showroom product by ID
 */
export async function getShowroomProductById(productId: string): Promise<ShowroomProduct | null> {
  try {
    const docRef = doc(db, SHOWROOM_COLLECTION, productId);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists()) return null;

    return mapShowroomDoc(docSnap);
  } catch (error) {
    console.error('Error fetching showroom product:', error);
    return null;
  }
}

/**
 * Get all color variants for a specific design (by baseStyleNumber)
 */
export async function getShowroomProductsByDesign(baseStyleNumber: string): Promise<ShowroomProduct[]> {
  try {
    const showroomRef = collection(db, SHOWROOM_COLLECTION);
    // Query by baseStyleNumber
    const q = query(showroomRef, orderBy('createdAt', 'desc'), limit(50));
    const snapshot = await getDocs(q);

    return snapshot.docs
      .map(doc => mapShowroomDoc(doc))
      .filter(p => p.baseStyleNumber === baseStyleNumber);
  } catch (error) {
    console.error('Error fetching products by design:', error);
    return [];
  }
}

/**
 * Get or create an EMPL design entry
 */
export async function getEmplDesign(designName: string): Promise<EmplDesign | null> {
  try {
    const docRef = doc(db, EMPL_DESIGNS_COLLECTION, designName);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists()) return null;

    const data = docSnap.data();
    return {
      id: docSnap.id,
      designName: data.designName || designName,
      displayName: data.displayName,
      photos: data.photos || [],
      linkedShowroomProducts: data.linkedShowroomProducts || [],
      createdAt: timestampToString(data.createdAt),
      updatedAt: timestampToString(data.updatedAt),
    };
  } catch (error) {
    console.error('Error fetching EMPL design:', error);
    return null;
  }
}

/**
 * Get all EMPL designs
 */
export async function getEmplDesigns(): Promise<EmplDesign[]> {
  try {
    const designsRef = collection(db, EMPL_DESIGNS_COLLECTION);
    const snapshot = await getDocs(designsRef);

    return snapshot.docs.map((docSnap) => {
      const data = docSnap.data();
      return {
        id: docSnap.id,
        designName: data.designName || docSnap.id,
        displayName: data.displayName,
        photos: data.photos || [],
        linkedShowroomProducts: data.linkedShowroomProducts || [],
        createdAt: timestampToString(data.createdAt),
        updatedAt: timestampToString(data.updatedAt),
      };
    });
  } catch (error) {
    console.error('Error fetching EMPL designs:', error);
    return [];
  }
}

/**
 * Upload a photo to an EMPL design
 */
export async function uploadDesignPhoto(
  designName: string,
  file: File,
  photoType: string = 'gallery'
): Promise<string> {
  try {
    // Upload to Firebase Storage
    const extension = file.name.split('.').pop() || 'jpg';
    const fileName = `${photoType}_${Date.now()}.${extension}`;
    const storagePath = `empl-designs/${designName}/${fileName}`;

    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file);
    const downloadURL = await getDownloadURL(storageRef);

    // Check if design doc exists
    const docRef = doc(db, EMPL_DESIGNS_COLLECTION, designName);
    const docSnap = await getDoc(docRef);

    const newPhoto: EmplDesignPhoto = {
      url: downloadURL,
      type: photoType,
      uploadedAt: new Date().toISOString(),
    };

    if (docSnap.exists()) {
      // Update existing doc
      const data = docSnap.data();
      const existingPhotos = data.photos || [];

      await updateDoc(docRef, {
        photos: [...existingPhotos, newPhoto],
        updatedAt: serverTimestamp(),
      });
    } else {
      // Create new doc
      await setDoc(docRef, {
        designName,
        photos: [newPhoto],
        linkedShowroomProducts: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    return downloadURL;
  } catch (error) {
    console.error('Error uploading design photo:', error);
    throw error;
  }
}

/**
 * Seed empl_designs collection from Showroom_Products
 * Call this once to populate the master design library
 */
export async function seedEmplDesignsFromShowroom(): Promise<{ created: number; skipped: number }> {
  const products = await getShowroomProducts();

  // Group by baseStyleNumber
  const grouped = products.reduce((acc, product) => {
    const key = product.baseStyleNumber || product.styleNumber;
    if (!acc[key]) {
      acc[key] = [];
    }
    acc[key].push(product);
    return acc;
  }, {} as Record<string, ShowroomProduct[]>);

  let created = 0;
  let skipped = 0;

  for (const [designName, variants] of Object.entries(grouped)) {
    const docRef = doc(db, EMPL_DESIGNS_COLLECTION, designName);
    const docSnap = await getDoc(docRef);

    if (docSnap.exists()) {
      skipped++;
      continue;
    }

    // Create new design entry
    await setDoc(docRef, {
      designName,
      displayName: designName,
      photos: [],
      linkedShowroomProducts: variants.map(v => v.styleNumber),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    created++;
  }

  return { created, skipped };
}

// ============================================
// Migration: Heimtextil Products → Showroom
// ============================================

const HEIMTEXTIL_COLLECTION = 'heimtextil_products';

/**
 * Migrate all heimtextil_products to showroom_products with a tag
 * Run this once to merge the collections
 */
export async function migrateHeimtextilToShowroom(): Promise<{ migrated: number; skipped: number; errors: string[] }> {
  const heimtextilRef = collection(db, HEIMTEXTIL_COLLECTION);
  const snapshot = await getDocs(heimtextilRef);

  let migrated = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const docSnap of snapshot.docs) {
    try {
      const data = docSnap.data();

      // Check if already exists in showroom_products
      const showroomDocRef = doc(db, SHOWROOM_COLLECTION, docSnap.id);
      const existingDoc = await getDoc(showroomDocRef);

      if (existingDoc.exists()) {
        // Update existing doc with tag if not already tagged
        const existingData = existingDoc.data();
        if (!existingData.source) {
          await updateDoc(showroomDocRef, {
            source: 'Heimtextil 2026',
            tags: ['Heimtextil 2026'],
            migratedAt: serverTimestamp(),
          });
        }
        skipped++;
        continue;
      }

      // Create new doc in showroom_products with Heimtextil tag
      await setDoc(showroomDocRef, {
        ...data,
        source: 'Heimtextil 2026',
        tags: ['Heimtextil 2026'],
        migratedAt: serverTimestamp(),
        createdAt: data.createdAt || serverTimestamp(),
      });

      migrated++;
    } catch (error) {
      errors.push(`Error migrating ${docSnap.id}: ${error}`);
    }
  }

  console.log(`Migration complete: ${migrated} migrated, ${skipped} skipped, ${errors.length} errors`);
  return { migrated, skipped, errors };
}

/**
 * Get count of heimtextil_products (to verify before migration)
 */
export async function getHeimtextilCount(): Promise<number> {
  const heimtextilRef = collection(db, HEIMTEXTIL_COLLECTION);
  const snapshot = await getDocs(heimtextilRef);
  return snapshot.size;
}

// ============================================
// Kapetto Kits - For Studio Portal
// ============================================

/**
 * Fetch all pipeline leads (all stages) for the Kapetto Kits tab.
 * Reads from kapetto-daa5e (all kapetto_* collections migrated there 2026-04-11)
 */
export async function getKapettoKits(): Promise<KapettoKit[]> {
  try {
    const pipelineRef = collection(dbKapetto, KAPETTO_PIPELINE_COLLECTION);

    // Fetch all leads — no stage filter
    const snap = await getDocs(pipelineRef);

    const mapDoc = (docSnap: any): KapettoKit => {
      const data = docSnap.data();
      return {
        id: docSnap.id,
        name: data.name || data.contactName || '',
        company: data.company || data.companyName || '',
        title: data.title || '',
        segment: data.segment || '',
        stage: data.stage || '',
        designerCode: data.designerCode || '',
        kitPhotos: data.kitPhotos || [],
        sampleKitId: data.sampleKitId || '',
        updatedAt: data.updatedAt || data.createdAt || null,
      };
    };

    const results = snap.docs.map(mapDoc);

    // Sort by updatedAt desc
    results.sort((a, b) => {
      const aTime = a.updatedAt?.seconds || 0;
      const bTime = b.updatedAt?.seconds || 0;
      return bTime - aTime;
    });

    return results;
  } catch (error) {
    console.error('Error fetching kapetto kits:', error);
    return [];
  }
}

/**
 * Fetch sample kit products by pipeline lead ID
 */
// ============================================
// Kapetto product enrichment helpers
// ============================================

function extractDesignAndColour(productName: string): [string, string] {
  const name = productName.trim();
  const m = name.match(/^([A-Z0-9]+-[0-9]+)/i);
  if (!m) return [name.toUpperCase(), ''];
  const design = m[1].toUpperCase();
  const remainder = name.slice(m[0].length).trim();
  let colour = '';
  if (remainder.includes(' - ')) {
    colour = remainder.split(' - ').slice(-1)[0].trim().toUpperCase();
  } else if (remainder.startsWith('-') || remainder.startsWith('- ')) {
    colour = remainder.replace(/^-\s*/, '').trim().toUpperCase();
  } else {
    colour = remainder.toUpperCase();
  }
  return [design, colour];
}

function normaliseColour(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

interface EnrichmentEntry {
  color: string;
  material: string;
  construction: string;
  leadTime: string;
  psfPrice: number | null;
}

async function buildKitEnrichmentLookup(): Promise<Map<string, EnrichmentEntry[]>> {
  const lookup = new Map<string, EnrichmentEntry[]>();
  const kitsSnap = await getDocs(collection(dbKapetto, KAPETTO_SAMPLE_KITS_COLLECTION));
  for (const docSnap of kitsSnap.docs) {
    const data = docSnap.data();
    for (const p of (data.products || [])) {
      const mat: string = (p.material || '').trim();
      const con: string = (p.construction || '').trim();
      if (!mat && !con) continue;
      const [design, colour] = extractDesignAndColour(p.productName || '');
      const entry: EnrichmentEntry = {
        color: colour,
        material: mat,
        construction: con,
        leadTime: p.leadTime || '',
        psfPrice: p.psfPrice != null ? Number(p.psfPrice) : null,
      };
      if (!lookup.has(design)) lookup.set(design, []);
      lookup.get(design)!.push(entry);
    }
  }
  return lookup;
}

function findEnrichment(productName: string, lookup: Map<string, EnrichmentEntry[]>): EnrichmentEntry | null {
  const [design, colour] = extractDesignAndColour(productName);
  const entries = lookup.get(design);
  if (!entries || entries.length === 0) return null;
  const nc = normaliseColour(colour);
  const ncWords = new Set(nc.split(' ').filter(Boolean));

  // 1. Exact
  for (const e of entries) {
    if (normaliseColour(e.color) === nc) return e;
  }
  // 2. All query words in entry
  for (const e of entries) {
    const ecWords = new Set(normaliseColour(e.color).split(' ').filter(Boolean));
    if (ncWords.size > 0 && [...ncWords].every(w => ecWords.has(w))) return e;
  }
  // 3. All entry words in query
  for (const e of entries) {
    const ecWords = new Set(normaliseColour(e.color).split(' ').filter(Boolean));
    if (ecWords.size > 0 && [...ecWords].every(w => ncWords.has(w))) return e;
  }
  return null;
}

export async function getKapettoSampleKit(leadId: string): Promise<KapettoSampleKit | null> {
  try {
    const kitsRef = collection(dbKapetto, KAPETTO_SAMPLE_KITS_COLLECTION);
    const q = query(kitsRef, where('pipelineLeadId', '==', leadId), limit(1));
    const [snapshot, lookup] = await Promise.all([getDocs(q), buildKitEnrichmentLookup()]);

    if (snapshot.empty) return null;

    const docSnap = snapshot.docs[0];
    const data = docSnap.data();

    return {
      id: docSnap.id,
      pipelineLeadId: data.pipelineLeadId || leadId,
      products: (data.products || []).map((p: any) => {
        const hasMat = !!(p.material || '').trim();
        const hasCon = !!(p.construction || '').trim();
        const enriched = (!hasMat || !hasCon) ? findEnrichment(p.productName || '', lookup) : null;
        return {
          productName: p.productName || '',
          collectionName: p.collectionName || '',
          imageUrl: p.imageUrl || '',
          material: (p.material || '').trim() || enriched?.material || '',
          construction: (p.construction || '').trim() || enriched?.construction || '',
          quantity: p.quantity || 1,
          leadTime: (p.leadTime || '').trim() || enriched?.leadTime || '',
          psfPrice: p.psfPrice != null ? Number(p.psfPrice) : enriched?.psfPrice ?? null,
        };
      }),
    };
  } catch (error) {
    console.error('Error fetching kapetto sample kit:', error);
    return null;
  }
}

/**
 * Upload kit photo to Firebase Storage and update kitPhotos array on pipeline doc
 */
export async function uploadKitPhoto(leadId: string, file: File): Promise<string> {
  try {
    const extension = file.name.split('.').pop() || 'jpg';
    const fileName = `${Date.now()}_${file.name.replace(/\.[^.]+$/, '')}.${extension}`;
    const storagePath = `kapetto-kits/${leadId}/${fileName}`;

    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file);
    const downloadURL = await getDownloadURL(storageRef);

    // Update kapetto_pipeline doc on daa5e: add URL to kitPhotos array
    const docRef = doc(dbKapetto, KAPETTO_PIPELINE_COLLECTION, leadId);
    await updateDoc(docRef, {
      kitPhotos: arrayUnion(downloadURL),
      updatedAt: serverTimestamp(),
    });

    return downloadURL;
  } catch (error) {
    console.error('Error uploading kit photo:', error);
    throw error;
  }
}

/**
 * Upload a photo for a specific product in a sample kit.
 * 1. Uploads file to Firebase Storage
 * 2. Updates kapetto_sample_kits.products[index].imageUrl on daa5e
 * 3. Also appends to kitPhotos[] on the pipeline doc (backward compat for thumbnails)
 */
export async function uploadKitProductImage(
  leadId: string,
  sampleKitId: string,
  productIndex: number,
  file: File
): Promise<string> {
  try {
    const extension = file.name.split('.').pop() || 'jpg';
    const fileName = `${Date.now()}_product${productIndex}.${extension}`;
    const storagePath = `kapetto-sample-kits/${sampleKitId}/products/${fileName}`;

    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file);
    const downloadURL = await getDownloadURL(storageRef);

    // 1. Update the specific product's imageUrl in the sample kit doc (daa5e)
    const kitRef = doc(dbKapetto, KAPETTO_SAMPLE_KITS_COLLECTION, sampleKitId);
    const kitSnap = await getDoc(kitRef);
    if (kitSnap.exists()) {
      const kitData = kitSnap.data();
      const products = [...(kitData.products || [])];
      if (products[productIndex]) {
        products[productIndex] = { ...products[productIndex], imageUrl: downloadURL };
        await updateDoc(kitRef, { products, updatedAt: serverTimestamp() });
      }
    }

    // 2. Also append to kitPhotos on the pipeline doc (backward compat)
    const pipelineRef = doc(dbKapetto, KAPETTO_PIPELINE_COLLECTION, leadId);
    await updateDoc(pipelineRef, {
      kitPhotos: arrayUnion(downloadURL),
      updatedAt: serverTimestamp(),
    });

    return downloadURL;
  } catch (error) {
    console.error('Error uploading kit product image:', error);
    throw error;
  }
}

/**
 * Delete a kit photo from storage and remove from kitPhotos array
 */
export async function deleteKitPhoto(leadId: string, photoUrl: string): Promise<void> {
  try {
    // Extract storage path from download URL
    // Firebase Storage URLs contain the path encoded between /o/ and ?
    const urlObj = new URL(photoUrl);
    const pathMatch = urlObj.pathname.match(/\/o\/(.+)/);
    if (pathMatch) {
      const storagePath = decodeURIComponent(pathMatch[1]);
      const storageRef = ref(storage, storagePath);
      await deleteObject(storageRef).catch((err) => {
        console.warn('Could not delete from storage (may already be deleted):', err);
      });
    }

    // Remove URL from kitPhotos array on pipeline doc (daa5e)
    const docRef = doc(dbKapetto, KAPETTO_PIPELINE_COLLECTION, leadId);
    await updateDoc(docRef, {
      kitPhotos: arrayRemove(photoUrl),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    console.error('Error deleting kit photo:', error);
    throw error;
  }
}

/**
 * Create a new kapetto_sample_kits doc for a pipeline lead (if one doesn't exist).
 * Returns the kit doc ID.
 */
export async function createKapettoSampleKit(leadId: string, leadName: string, leadCompany: string): Promise<string> {
  const kitsRef = collection(dbKapetto, KAPETTO_SAMPLE_KITS_COLLECTION);
  const q = query(kitsRef, where('pipelineLeadId', '==', leadId), limit(1));
  const snap = await getDocs(q);
  if (!snap.empty) return snap.docs[0].id;

  const newKit = {
    pipelineLeadId: leadId,
    leadName,
    leadCompany,
    products: [],
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const docRef = await addDoc(kitsRef, newKit);
  return docRef.id;
}

/**
 * Save (add or update) a product entry in a sample kit.
 * If productIndex is -1, appends a new product. Otherwise updates in place.
 */
export async function upsertKapettoKitProduct(
  kitId: string,
  productIndex: number,
  product: {
    productName: string;
    material: string;
    construction: string;
    leadTime: string;
    psfPrice: number | null;
    imageUrl?: string;
  }
): Promise<void> {
  const kitRef = doc(dbKapetto, KAPETTO_SAMPLE_KITS_COLLECTION, kitId);
  const kitSnap = await getDoc(kitRef);
  if (!kitSnap.exists()) throw new Error('Kit not found');
  const products = [...(kitSnap.data().products || [])];
  const entry = {
    productName: product.productName,
    material: product.material,
    construction: product.construction,
    leadTime: product.leadTime,
    psfPrice: product.psfPrice,
    imageUrl: product.imageUrl ?? (productIndex >= 0 ? products[productIndex]?.imageUrl ?? '' : ''),
    images: productIndex >= 0 ? products[productIndex]?.images ?? [] : [],
    quantity: 1,
    collectionName: '',
  };
  if (productIndex === -1) {
    products.push(entry);
  } else {
    products[productIndex] = entry;
  }
  await updateDoc(kitRef, { products, updatedAt: serverTimestamp() });
}

/**
 * Delete a product entry from a sample kit by index.
 */
export async function deleteKapettoKitProduct(kitId: string, productIndex: number): Promise<void> {
  const kitRef = doc(dbKapetto, KAPETTO_SAMPLE_KITS_COLLECTION, kitId);
  const kitSnap = await getDoc(kitRef);
  if (!kitSnap.exists()) throw new Error('Kit not found');
  const products = [...(kitSnap.data().products || [])];
  products.splice(productIndex, 1);
  await updateDoc(kitRef, { products, updatedAt: serverTimestamp() });
}

/**
 * Colour variants of one design, queried properly.
 *
 * getShowroomProductsByDesign above pulls the 50 newest products and filters in
 * memory, so any design outside that window comes back empty. This asks
 * Firestore for the design directly.
 */
export async function getDesignVariants(baseStyleNumber: string): Promise<ShowroomProduct[]> {
  if (!baseStyleNumber) return [];
  try {
    const snapshot = await getDocs(
      query(collection(db, SHOWROOM_COLLECTION), where('baseStyleNumber', '==', baseStyleNumber), limit(60))
    );
    return snapshot.docs.map((d) => mapShowroomDoc(d));
  } catch (error) {
    console.error('Error fetching design variants:', error);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Creating products and adding photos from the studio.
//
// Until now nothing could write a product: the only setDoc against
// showroom_products lived inside migrateHeimtextilToShowroom, a one-off. And
// uploadDesignPhoto wrote to empl_designs, a collection the library never
// reads and which still holds zero documents. So a photo taken in the studio
// had no way of reaching the library, a PPT or a buyer link.
//
// Storage follows the convention the migration already set:
//   products/<STYLE-NUMBER>/main.jpg      the full-rug shot
//   products/<STYLE-NUMBER>/image-2.jpg   everything after
// The first photo is named main so heroImage() picks it as the hero.

/** Doc id and storage folder: EM 24 MA 7818 and em-24-ma-7818 collapse to one. */
export function styleSlug(styleNumber: string): string {
  return (styleNumber || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/**
 * Style number of a colour variant: the design number plus the colour,
 * EM-17-AM-418 + "Grey Yellow" -> EM-17-AM-418-GREY-YELLOW, the same shape the
 * older showroom variants already use.
 */
export function variantStyleNumber(baseStyleNumber: string, colour: string): string {
  const c = styleSlug(colour);
  return c ? `${baseStyleNumber.trim()}-${c}` : baseStyleNumber.trim();
}

/** EM-23-MA-6727-GREY -> EM-23-MA-6727. Matches mapShowroomDoc's own rule. */
export function deriveBaseStyle(styleNumber: string): string {
  const parts = styleSlug(styleNumber).split('-');
  return parts.length >= 4 ? parts.slice(0, 4).join('-') : styleSlug(styleNumber);
}

export interface NewProductInput {
  styleNumber: string;
  /** Set for a colour variant, so it groups under its design even when the
   *  design number does not follow the four-part EM-YY-XX-NNNN pattern. */
  baseStyleNumber?: string;
  displayName?: string;
  construction?: string;
  materials?: string;
  color?: string;
  size?: string;
  gsm?: string;
}

export async function findProductByStyle(styleNumber: string): Promise<ShowroomProduct | null> {
  const slug = styleSlug(styleNumber);
  if (!slug) return null;
  const direct = await getDoc(doc(db, SHOWROOM_COLLECTION, slug));
  if (direct.exists()) return mapShowroomDoc(direct);
  const snap = await getDocs(
    query(collection(db, SHOWROOM_COLLECTION), where('styleNumber', '==', styleNumber.trim()), limit(1))
  );
  return snap.empty ? null : mapShowroomDoc(snap.docs[0]);
}

/**
 * Style numbers are typed by hand, so EM-26-MA-7420, em 26 ma 7420 and
 * EM.26.MA.7420 are the same design. Compare on letters and digits only.
 */
export function styleKey(styleNumber: string): string {
  return (styleNumber || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * An existing showroom product whose style number matches this one once case,
 * spaces, dashes and dots are ignored, or null.
 *
 * Two lookups, because neither alone is enough: the equality query only finds
 * the exact spelling, and the search index finds other spellings but is not
 * running under `vite dev`. The search is narrowed by the longest run of
 * digits ("7420", which also survives "EM26MA7420" typed without separators),
 * then compared on the normalised key.
 */
export async function findDuplicateStyle(styleNumber: string): Promise<ShowroomProduct | null> {
  const typed = styleNumber.trim();
  const key = styleKey(typed);
  if (key.length < 3) return null;
  const same = (p: ShowroomProduct) => styleKey(p.styleNumber) === key;

  const exact = async () => {
    const [bySlug, byField] = await Promise.all([
      getDoc(doc(db, SHOWROOM_COLLECTION, styleSlug(typed))),
      getDocs(query(collection(db, SHOWROOM_COLLECTION), where('styleNumber', '==', typed), limit(1))),
    ]);
    if (bySlug.exists()) return mapShowroomDoc(bySlug);
    return byField.empty ? null : mapShowroomDoc(byField.docs[0]);
  };

  const fuzzy = async () => {
    const longest = (re: RegExp) => (typed.match(re) || []).sort((a, b) => b.length - a.length)[0] || '';
    const digits = longest(/\d+/g);
    const token = digits.length >= 3 ? digits : longest(/[A-Za-z0-9]+/g);
    if (token.length < 3) return null;
    const res = await fetch(`${API}/api/search?q=${encodeURIComponent(token.toLowerCase())}&n=200`);
    if (!res.ok) return null;
    const { items } = await res.json();
    if (!Array.isArray(items)) return null;
    const hit = items.map((d: any) => mapShowroomData(d.id, d)).find(same);
    return hit || null;
  };

  const [a, b] = await Promise.all([exact().catch(() => null), fuzzy().catch(() => null)]);
  return a || b;
}

export async function createShowroomProduct(input: NewProductInput): Promise<ShowroomProduct> {
  const styleNumber = (input.styleNumber || '').trim();
  if (!styleNumber) throw new Error('A style number is required.');
  const slug = styleSlug(styleNumber);

  // Duplicate style numbers are allowed (Abdul, 5 Nov 2026): the form warns,
  // she decides. The first record keeps the plain slug as its id; later ones
  // get <slug>--2, --3. styleSlug never emits a double dash, so these ids can
  // never belong to a real style number.
  let id = slug;
  for (let n = 2; (await getDoc(doc(db, SHOWROOM_COLLECTION, id))).exists(); n++) id = `${slug}--${n}`;

  const payload: Record<string, unknown> = {
    styleNumber,
    baseStyleNumber: (input.baseStyleNumber || '').trim() || deriveBaseStyle(styleNumber),
    displayName: (input.displayName || styleNumber).trim(),
    firebaseUrl: '',
    additionalImages: [],
    category: 'Area Rug',
    source: 'studio-portal',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  // Firestore rejects undefined, so only write fields that were filled in.
  for (const k of ['construction', 'materials', 'color', 'size', 'gsm'] as const) {
    const v = (input[k] || '').trim();
    if (v) payload[k] = v;
  }

  await setDoc(doc(db, SHOWROOM_COLLECTION, id), payload);
  invalidateShowroomCache();
  const created = await getDoc(doc(db, SHOWROOM_COLLECTION, id));
  return mapShowroomDoc(created);
}

/**
 * Upload photos onto an existing product. Returns the updated product.
 * The first photo on a product with none becomes main.<ext>, so it is the hero.
 */
export async function addProductPhotos(
  product: ShowroomProduct,
  files: File[],
  onProgress?: (done: number, total: number) => void,
  onStatus?: (i: number, s: UploadStatus) => void
): Promise<ShowroomProduct> {
  if (!files.length) return product;
  // The doc id, not the style number: a duplicate number has its own id
  // (<slug>--2) and must not write main.jpg into the first record's folder.
  const slug = (product.id && !product.id.startsWith('em:') ? product.id : '') ||
    styleSlug(product.styleNumber || product.baseStyleNumber);
  if (!slug) throw new Error('This product has no style number, so there is nowhere to file the photos.');

  const docRef = doc(db, SHOWROOM_COLLECTION, slug);
  const existing = await getDoc(docRef);
  if (!existing.exists()) {
    throw new Error(
      `No document at showroom_products/${slug}. This product came from an older import with a ` +
      `different id, so photos cannot be attached to it yet.`
    );
  }

  const data = existing.data() as Record<string, unknown>;
  let hero = (data.firebaseUrl as string) || '';
  const extras = [...((data.additionalImages as string[]) || [])];
  let seq = extras.length + (hero ? 1 : 0) + 1;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    // Originals run 3500-4000px and up to 11 MB. Nothing downstream needs more
    // than ~2000px, and the buyer link is resized again by the image CDN.
    // A PNG cutout follows the 3 MB rule instead (uploadPrep.ts).
    const prep = await prepareUpload(file, onStatus ? (st) => onStatus(i, st) : undefined);
    const ext = prep.type === 'image/png' ? 'png' : (file.name.split('.').pop() || 'jpg').toLowerCase();
    const name = !hero && i === 0 ? `main.${ext}` : `image-${seq++}.${ext}`;
    const sref = ref(storage, `products/${slug}/${name}`);
    await uploadWithProgress(sref, prep.body, { contentType: prep.type === 'image/png' ? 'image/png' : file.type || 'image/jpeg' },
      onStatus ? (st) => onStatus(i, st) : undefined, prep.note);
    const url = await getDownloadURL(sref);
    if (!hero && i === 0) hero = url;
    else extras.push(url);
    onProgress?.(i + 1, files.length);
  }

  await updateDoc(docRef, { firebaseUrl: hero, additionalImages: extras, updatedAt: serverTimestamp() });
  invalidateShowroomCache();
  const fresh = await getDoc(docRef);
  return mapShowroomDoc(fresh);
}
