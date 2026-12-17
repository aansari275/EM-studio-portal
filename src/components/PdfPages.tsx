import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Draws every page of a PDF as a picture, one under the other.
 *
 * Why not just an <iframe>: phone browsers either show only the first page or
 * refuse to show a PDF inside a page at all. Drawing the pages ourselves means
 * a buyer on a phone sees exactly what a buyer on a laptop sees.
 *
 * Nothing can be stretched: each page is drawn at its own proportions and the
 * picture is only ever scaled as a whole (width 100%, height follows).
 *
 * This file is loaded only when a buyer opens the preview, so the PDF library
 * is not part of the buyer page's first load.
 */
export default function PdfPages({ url, onFail }: { url: string; onFail?: () => void }) {
  const holder = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [pages, setPages] = useState(0);
  const [drawn, setDrawn] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let doc: PDFDocumentProxy | null = null;
    const box = holder.current;
    if (!box) return;
    // The parent mounts a fresh copy per file (key = url), so state starts clean.
    box.replaceChildren();

    (async () => {
      try {
        doc = await getDocument({ url }).promise;
        if (cancelled) return;
        setPages(doc.numPages);
        // Sharp on a phone screen without drawing more pixels than it can use.
        const cssWidth = Math.min(box.clientWidth || 800, 1400);
        const density = Math.min(window.devicePixelRatio || 1, 2);
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n);
          if (cancelled) return;
          const natural = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: (cssWidth * density) / natural.width });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.className = 'block h-auto w-full bg-white shadow-sm';
          canvas.setAttribute('role', 'img');
          canvas.setAttribute('aria-label', `Page ${n} of ${doc.numPages}`);
          box.appendChild(canvas);
          await page.render({ canvas, viewport }).promise;
          if (cancelled) return;
          setDrawn(n);
          if (n === 1) setState('ready');
        }
      } catch {
        if (!cancelled) { setState('failed'); onFail?.(); }
      }
    })();

    return () => { cancelled = true; doc?.destroy().catch(() => {}); };
  }, [url, onFail]);

  return (
    <div className="h-full overflow-y-auto overscroll-contain bg-neutral-200 px-2 py-3 sm:px-6 sm:py-6">
      {state === 'loading' && <p role="status" className="py-16 text-center text-sm text-neutral-500">Loading the preview…</p>}
      {state === 'failed' && (
        <p role="alert" className="py-16 text-center text-sm text-neutral-600">
          The preview could not be shown here.{' '}
          <a href={url} target="_blank" rel="noreferrer" className="font-semibold text-[#2F4C69] underline">Open the file</a>
        </p>
      )}
      <div ref={holder} className="mx-auto flex max-w-[1400px] flex-col gap-2 sm:gap-4" />
      {state === 'ready' && drawn < pages && (
        <p role="status" className="py-4 text-center text-xs text-neutral-500">Loading page {drawn + 1} of {pages}…</p>
      )}
    </div>
  );
}
