// Copies MediaPipe's WASM runtime from node_modules into public/wasm so the app
// serves it itself (works offline, no CDN). Runs after `bun install` / `npm install`.
import { cpSync, existsSync, mkdirSync } from 'node:fs';

const from = new URL('../node_modules/@mediapipe/tasks-vision/wasm/', import.meta.url);
const to = new URL('../public/wasm/', import.meta.url);

if (existsSync(from)) {
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
  console.log('copied MediaPipe WASM to public/wasm');
} else {
  console.warn('MediaPipe WASM not found; run the install first');
}
