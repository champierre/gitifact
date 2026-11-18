/**
 * PR の「Files changed」ページ対応: HTML ファイルの差分ヘッダーに Preview ボタンを足し、
 * 押されたら差分の代わりに PR の head 時点のファイルをプレビューする。
 * 差分を見るのが主目的のページなので、自動では開かない。
 */
import { locationToParams, parsePullFilesUrl, pullHeadRef, type PullFilesUrlParts } from '../shared/github-url';
import type { FileLocation } from '../shared/types';
import { createPanel, currentTheme, destroyPanel, logoImg, type PreviewPanel } from './panel';
import { embeddedPullInfo, findPullFiles, type PullFileEntry } from './pull-dom';

const BTN_ATTR = 'data-gitifact-pr-path';

/** 開いているプレビュー（パス → パネル）。GitHub が DOM を作り直しても開いた状態を保つために持つ。 */
const open = new Map<string, PreviewPanel>();
let pageKey: string | null = null;

function previewUrl(pull: PullFilesUrlParts, file: PullFileEntry): string {
  // ファイル自身の「View file」リンク > URL のコミット指定 > 埋め込みデータの head > PR の head ref
  const sha = file.sha ?? pull.sha ?? embeddedPullInfo(document, pull.number).headSha;
  const ref = sha ?? pullHeadRef(pull.number);
  const loc: FileLocation = { owner: pull.owner, repo: pull.repo, ref, refName: ref, path: file.path };
  return chrome.runtime.getURL(`preview.html?${locationToParams(loc, { theme: currentTheme(), embedded: '1' })}`);
}

function bodyOf(file: PullFileEntry, panel: PreviewPanel | undefined): Element[] {
  return Array.from(file.entry.children).filter((c) => c !== file.header && c !== panel?.el);
}

function setPressed(btn: Element | null, pressed: boolean): void {
  if (btn && btn.getAttribute('aria-pressed') !== String(pressed)) btn.setAttribute('aria-pressed', String(pressed));
}

function showPreview(pull: PullFilesUrlParts, file: PullFileEntry): void {
  let panel = open.get(file.path);
  if (!panel || !file.entry.contains(panel.el)) {
    if (panel) destroyPanel(panel);
    panel = createPanel(previewUrl(pull, file));
    panel.el.classList.add('gitifact-panel--pr', `gitifact-panel--pr-${file.ui}`);
    file.header.insertAdjacentElement('afterend', panel.el);
    open.set(file.path, panel);
  }
  for (const el of bodyOf(file, panel)) if (!el.classList.contains('gitifact-hidden')) el.classList.add('gitifact-hidden');
}

function hidePreview(file: PullFileEntry): void {
  const panel = open.get(file.path);
  if (panel) destroyPanel(panel);
  open.delete(file.path);
  for (const el of Array.from(file.entry.children)) el.classList.remove('gitifact-hidden');
}

function injectButton(pull: PullFilesUrlParts, file: PullFileEntry): HTMLButtonElement {
  const existing = file.header.querySelector<HTMLButtonElement>(`button[${BTN_ATTR}]`);
  if (existing) return existing;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'gitifact-fallback-btn gitifact-pr-btn';
  btn.append(logoImg(), 'Preview');
  btn.title = 'Preview this HTML file with Gitifact';
  btn.setAttribute(BTN_ATTR, file.path);
  btn.setAttribute('data-gitifact', 'pr-preview-button');
  btn.setAttribute('aria-pressed', 'false');
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    // GitHub がヘッダーを描き直していることがあるので、クリック時点の DOM で引き直す。
    const now = findPullFiles(document, pull.number).find((f) => f.header.contains(btn));
    if (!now) return;
    if (open.has(now.path)) hidePreview(now);
    else showPreview(pull, now);
    setPressed(btn, open.has(now.path));
  });
  file.actions.insertBefore(btn, file.actions.firstChild);
  return btn;
}

export function teardownPull(): void {
  for (const p of open.values()) destroyPanel(p);
  open.clear();
  for (const b of Array.from(document.querySelectorAll(`button[${BTN_ATTR}]`))) b.remove();
  for (const el of Array.from(document.querySelectorAll('.gitifact-hidden'))) {
    if (el.parentElement?.querySelector(':scope > [data-diff-header-wrapper], :scope > .file-header')) el.classList.remove('gitifact-hidden');
  }
  pageKey = null;
}

/** DOM が変わるたびに呼ばれる。何度呼んでも、すでに整っていれば DOM を触らない。 */
export function ensurePull(): void {
  const pull = parsePullFilesUrl(location.href);
  if (!pull) {
    if (pageKey !== null) teardownPull();
    return;
  }
  const key = `${pull.owner}/${pull.repo}#${pull.number}@${pull.sha ?? ''}`;
  if (pageKey !== key) {
    if (pageKey !== null) teardownPull();
    pageKey = key;
  }
  for (const file of findPullFiles(document, pull.number)) {
    const btn = injectButton(pull, file);
    // GitHub が差分を描き直した（React の再描画・遅延読み込み）あとも、開いていたプレビューを戻す。
    if (open.has(file.path)) showPreview(pull, file);
    setPressed(btn, open.has(file.path));
  }
}
