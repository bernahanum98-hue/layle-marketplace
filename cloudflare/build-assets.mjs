import { copyFileSync, cpSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const repo = fileURLToPath(new URL('../', import.meta.url));
const target = join(repo, 'cloudflare', 'public');
mkdirSync(join(target, 'commerce'), { recursive: true });
mkdirSync(join(target, 'seller'), { recursive: true });
for (const [source, asset] of [
  ['index.html', 'index.html'],
  ['layleshop-logo.webp', 'layleshop-logo.webp'],
  ['commerce/checkout.js', 'commerce/checkout.js'],
  ['commerce/seller.html', 'seller/index.html'],
  ['commerce/seller.js', 'seller/seller.js'],
]) copyFileSync(join(repo, source), join(target, asset));
cpSync(join(repo, 'layle-media'), join(target, 'layle-media'), { recursive: true });
