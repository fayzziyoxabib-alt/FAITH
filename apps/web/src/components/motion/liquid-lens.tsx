'use client';

import { useEffect } from 'react';

/**
 * The bending of light at the rim of liquid glass (.lq in globals.css). Red pushes the backdrop
 * sideways and blue up and down; the grey middle leaves it alone, so only the edge refracts.
 */
const MAP = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" preserveAspectRatio="none">'
  + '<defs><linearGradient id="r" x1="100%" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="red"/></linearGradient>'
  + '<linearGradient id="b" x1="0" y1="0" x2="0" y2="100%"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="blue"/></linearGradient></defs>'
  + '<rect width="200" height="100" fill="#000"/><rect width="200" height="100" fill="url(#r)"/><rect width="200" height="100" fill="url(#b)" style="mix-blend-mode:screen"/>'
  + '<rect x="7" y="11" width="186" height="78" rx="34" fill="#800080" style="filter:blur(5px)"/></svg>',
)}`;

/**
 * Only Chromium can run an SVG filter on what is behind an element, and the filter is redrawn
 * whenever the background moves. So the lens is for wide screens on computers with power to spare;
 * phones, modest laptops, people who asked for less motion and other browsers keep the blur alone.
 */
export function LiquidLens() {
  useEffect(() => {
    const brands = (navigator as { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands;
    const root = document.documentElement;
    const able = navigator.hardwareConcurrency >= 8 && matchMedia('(min-width: 1024px) and (hover: hover)').matches && root.dataset.reduced !== 'true';
    if (able && brands?.some((b) => b.brand === 'Chromium')) root.dataset.lens = '1';
  }, []);
  return (
    <svg aria-hidden width="0" height="0" className="pointer-events-none absolute">
      <filter id="lq-lens" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feImage href={MAP} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="map" />
        <feDisplacementMap in="SourceGraphic" in2="map" scale="38" xChannelSelector="R" yChannelSelector="B" />
      </filter>
    </svg>
  );
}
