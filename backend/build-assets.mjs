import { copyFile, cp, mkdir, rm } from 'node:fs/promises';

const output = new URL('./public/shop-assets/', import.meta.url);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await Promise.all([
  cp(new URL('./ui/', import.meta.url), output, { recursive: true }),
  copyFile(new URL('../layleshop-logo.webp', import.meta.url), new URL('layleshop-logo.webp', output)),
  cp(new URL('../layle-media/', import.meta.url), new URL('layle-media/', output), { recursive: true }),
]);
