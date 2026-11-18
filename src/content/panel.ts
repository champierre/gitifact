/**
 * プレビューパネル（拡張機能の preview.html を埋め込む iframe とリサイズ用ハンドル）。
 * blob ページでは 1 枚、PR の差分ページではファイルごとに複数枚が同時に存在しうる。
 */
import { DEFAULT_HEIGHT, MIN_HEIGHT, type FromPreviewFrame, type ToPreviewFrame } from '../shared/types';

export const EXT_ORIGIN = new URL(chrome.runtime.getURL('')).origin;

/**
 * After the extension is reloaded/updated, content scripts in already-open tabs keep running but
 * every `chrome.runtime` call throws "Extension context invalidated". Detect that and shut down.
 */
export function contextAlive(): boolean {
  try {
    return typeof chrome.runtime?.id === 'string';
  } catch {
    return false;
  }
}

export function currentTheme(): 'light' | 'dark' {
  const html = document.documentElement;
  const mode = html.getAttribute('data-color-mode') || 'light';
  if (mode === 'auto') return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return mode === 'dark' ? 'dark' : 'light';
}

/** Preview ボタンに添える Gitifact のロゴ。GitHub 純正のボタンと見分けられるようにする。 */
export function logoImg(): HTMLImageElement {
  const img = document.createElement('img');
  img.className = 'gitifact-logo';
  img.src = chrome.runtime.getURL('icons/icon-32.png');
  img.alt = '';
  img.width = 14;
  img.height = 14;
  return img;
}

export interface PreviewPanel {
  el: HTMLElement;
  frame: HTMLIFrameElement;
}

const frames = new Set<HTMLIFrameElement>();
/** 直近に使われた高さ。新しく開くパネルの初期値になる。 */
let height = DEFAULT_HEIGHT;

export function createPanel(previewUrl: string): PreviewPanel {
  const el = document.createElement('div');
  el.className = 'gitifact-panel';
  const frame = document.createElement('iframe');
  frame.className = 'gitifact-frame';
  frame.src = previewUrl;
  frame.title = 'Gitifact preview';
  frame.style.height = `${height}px`;
  const resizer = document.createElement('div');
  resizer.className = 'gitifact-resizer';
  resizer.title = 'Drag to resize';
  resizer.setAttribute('role', 'separator');
  resizer.setAttribute('aria-orientation', 'horizontal');
  resizer.addEventListener('mousedown', (e) => startResize(e, frame));
  el.append(frame, resizer);
  frames.add(frame);
  return { el, frame };
}

export function destroyPanel(p: PreviewPanel): void {
  frames.delete(p.frame);
  p.el.remove();
}

function startResize(e: MouseEvent, frame: HTMLIFrameElement): void {
  e.preventDefault();
  const startY = e.clientY;
  const startH = frame.getBoundingClientRect().height;
  const overlay = document.createElement('div');
  overlay.className = 'gitifact-drag-overlay';
  document.body.appendChild(overlay);
  const move = (ev: MouseEvent) => {
    height = Math.max(MIN_HEIGHT, Math.round(startH + ev.clientY - startY));
    frame.style.height = `${height}px`;
  };
  const up = () => {
    overlay.remove();
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    postTo(frame, { type: 'gitifact:height', height });
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

function postTo(frame: HTMLIFrameElement, msg: ToPreviewFrame): void {
  if (!contextAlive()) return;
  frame.contentWindow?.postMessage(msg, EXT_ORIGIN);
}

/** 開いているすべてのプレビューに送る（テーマ変更など）。 */
export function postToFrames(msg: ToPreviewFrame): void {
  for (const f of frames) postTo(f, msg);
}

window.addEventListener('message', (event: MessageEvent) => {
  if (event.origin !== EXT_ORIGIN) return;
  const frame = Array.from(frames).find((f) => f.contentWindow === event.source);
  if (!frame) return;
  const msg = event.data as FromPreviewFrame;
  if (msg && msg.type === 'gitifact:ready') {
    if (typeof msg.height === 'number' && msg.height >= MIN_HEIGHT) {
      height = Math.round(msg.height);
      frame.style.height = `${height}px`;
    }
    postTo(frame, { type: 'gitifact:theme', theme: currentTheme() });
  }
});
