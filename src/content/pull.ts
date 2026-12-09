/**
 * PR の「Files changed」ページ対応: HTML ファイルの差分ヘッダーに「Diff | Preview」の切り替えを足し、
 * Preview が選ばれたら差分の代わりに PR の head 時点のファイルをプレビューする。
 * 差分を見るのが主目的のページなので、自動では開かない。
 */
import { locationToParams, parsePullFilesUrl, pullHeadRef, type PullFilesUrlParts } from '../shared/github-url';
import type { FileLocation } from '../shared/types';
import { createPanel, currentTheme, destroyPanel, logoImg, type PreviewPanel } from './panel';
import { embeddedPullInfo, fetchPullHeadSha, findPullFiles, type PullFileEntry } from './pull-dom';

const CONTROL_ATTR = 'data-gitifact-pr-path';

/** 開いているプレビュー（パス → パネル）。GitHub が DOM を作り直しても開いた状態を保つために持つ。 */
const open = new Map<string, PreviewPanel>();
let pageKey: string | null = null;
/** ページから SHA が読めなかったときに PR のページを取り直した結果（ページごとに 1 回だけ取る）。 */
let fetchedHead: Promise<string | null> | null = null;

/** ファイル自身の「View file」リンク > URL のコミット指定 > 埋め込みデータの head。どれもなければ null。 */
function knownSha(pull: PullFilesUrlParts, file: PullFileEntry): string | null {
  return file.sha ?? pull.sha ?? embeddedPullInfo(document, pull.number).headSha;
}

function previewUrl(pull: PullFilesUrlParts, file: PullFileEntry, sha: string | null): string {
  // SHA が最後まで分からなければ PR の head ref に頼る（公開リポジトリならこれでも読める）。
  const ref = sha ?? pullHeadRef(pull.number);
  const loc: FileLocation = { owner: pull.owner, repo: pull.repo, ref, refName: ref, path: file.path };
  return chrome.runtime.getURL(`preview.html?${locationToParams(loc, { theme: currentTheme(), embedded: '1' })}`);
}

function bodyOf(file: PullFileEntry, panel: PreviewPanel | undefined): Element[] {
  return Array.from(file.entry.children).filter((c) => c !== file.header && c !== panel?.el);
}

/** 「Diff | Preview」のどちらが選ばれているかを反映する。すでに合っていれば DOM を触らない。 */
function setSelected(control: Element, preview: boolean): void {
  for (const btn of Array.from(control.querySelectorAll('button'))) {
    const pressed = String((btn.getAttribute('data-gitifact') === 'pr-preview-button') === preview);
    if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
  }
}

function showPreview(pull: PullFilesUrlParts, file: PullFileEntry): void {
  let panel = open.get(file.path);
  if (!panel || !file.entry.contains(panel.el)) {
    if (panel) destroyPanel(panel);
    const sha = knownSha(pull, file);
    const created = createPanel(sha ? previewUrl(pull, file, sha) : 'about:blank');
    panel = created;
    if (!sha) {
      // 画面内遷移などで SHA が読めないときは、PR のページから取り直してから開く。
      fetchedHead ??= fetchPullHeadSha(pull.owner, pull.repo, pull.number);
      const key = pageKey;
      void fetchedHead.then((head) => {
        if (pageKey !== key || open.get(file.path) !== created) return;
        created.frame.src = previewUrl(pull, file, knownSha(pull, file) ?? head);
      });
    }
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

function segment(kind: 'diff' | 'preview'): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'gitifact-seg-btn';
  btn.setAttribute('data-gitifact', `pr-${kind}-button`);
  if (kind === 'preview') {
    btn.append(logoImg(), 'Preview');
    btn.title = 'Preview this HTML file with Gitifact';
  } else {
    btn.textContent = 'Diff';
    btn.title = 'Show the diff';
  }
  return btn;
}

/** ファイルヘッダーに「Diff | Preview」の切り替えを入れる（なければ）。 */
function injectControl(pull: PullFilesUrlParts, file: PullFileEntry): HTMLElement {
  const existing = file.header.querySelector<HTMLElement>(`[${CONTROL_ATTR}]`);
  if (existing) return existing;
  const control = document.createElement('div');
  control.className = 'gitifact-seg';
  control.setAttribute('role', 'group');
  control.setAttribute('aria-label', 'Diff or preview');
  control.setAttribute(CONTROL_ATTR, file.path);
  control.append(segment('diff'), segment('preview'));
  control.addEventListener('click', (e) => {
    const btn = (e.target as Element | null)?.closest('button');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    // GitHub がヘッダーを描き直していることがあるので、クリック時点の DOM で引き直す。
    const now = findPullFiles(document, pull.number).find((f) => f.header.contains(control));
    if (!now) return;
    const wantPreview = btn.getAttribute('data-gitifact') === 'pr-preview-button';
    if (wantPreview && !open.has(now.path)) showPreview(pull, now);
    else if (!wantPreview && open.has(now.path)) hidePreview(now);
    setSelected(control, open.has(now.path));
  });
  file.actions.insertBefore(control, file.actions.firstChild);
  return control;
}

export function teardownPull(): void {
  for (const p of open.values()) destroyPanel(p);
  open.clear();
  for (const b of Array.from(document.querySelectorAll(`[${CONTROL_ATTR}]`))) b.remove();
  for (const el of Array.from(document.querySelectorAll('.gitifact-hidden'))) {
    if (el.parentElement?.querySelector(':scope > [data-diff-header-wrapper], :scope > .file-header')) el.classList.remove('gitifact-hidden');
  }
  pageKey = null;
  fetchedHead = null;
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
    fetchedHead = null;
  }
  for (const file of findPullFiles(document, pull.number)) {
    const control = injectControl(pull, file);
    // GitHub が差分を描き直した（React の再描画・遅延読み込み）あとも、開いていたプレビューを戻す。
    if (open.has(file.path)) showPreview(pull, file);
    setSelected(control, open.has(file.path));
  }
}
