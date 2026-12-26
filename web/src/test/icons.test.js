import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Every icon the manifest and the page point at must exist, be a real PNG, and have the size it claims. A wrong name here
// means a blank home-screen icon on a phone, which nobody sees until it is installed.
const pub = path.resolve(__dirname, '../../public');
const html = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(pub, 'manifest.webmanifest'), 'utf8'));
const sw = fs.readFileSync(path.join(pub, 'sw.js'), 'utf8');

function png(src) {
  const file = path.join(pub, src.replace(/^\//, ''));
  expect(fs.existsSync(file), `${src} exists`).toBe(true);
  const b = fs.readFileSync(file);
  expect(b.subarray(1, 4).toString(), `${src} is a PNG`).toBe('PNG');
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
}

describe('app icons', () => {
  it('every manifest icon exists, is a PNG of the size it says, and the four purposes are covered', () => {
    for (const icon of manifest.icons) {
      expect(png(icon.src)).toBe(icon.sizes);
      expect(icon.type).toBe('image/png');
    }
    const purposes = manifest.icons.map((i) => `${i.purpose}:${i.sizes}`).sort();
    expect(purposes).toEqual(['any:192x192', 'any:512x512', 'maskable:192x192', 'maskable:512x512']);
  });

  it('the page points at the two favicons and the 180px touch icon, and they are the right size', () => {
    const links = [...html.matchAll(/<link rel="(icon|apple-touch-icon)"[^>]*?sizes="(\d+x\d+)"[^>]*?href="([^"]+)"/g)].map((m) => ({ rel: m[1], sizes: m[2], href: m[3] }));
    expect(links.map((l) => `${l.rel} ${l.sizes}`)).toEqual(['icon 32x32', 'icon 48x48', 'apple-touch-icon 180x180']);
    for (const l of links) expect(png(l.href)).toBe(l.sizes);
  });

  it('the offline cache holds the manifest icons, and the old files are still there for anything that asks for them', () => {
    for (const icon of manifest.icons) expect(sw).toContain(`'${icon.src}'`);
    expect(png('/icon-192.png')).toBe('192x192');
    expect(png('/icon-512.png')).toBe('512x512');
  });
});
