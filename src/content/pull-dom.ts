/**
 * PR の「Files changed」ページから HTML ファイルの差分エントリを探す。
 * 旧 UI（`/pull/N/files`、Rails 描画）と新 UI（`/pull/N/changes`、React 描画）の両方に対応する。
 * DOM を読むだけで、何も書き換えない。
 */
import { isHtmlPath } from '../shared/github-url';

export interface PullFileEntry {
  ui: 'classic' | 'react';
  /** リポジトリ内のパス（リネーム時は新しいパス）。 */
  path: string;
  /** ファイル 1 件分の差分全体を包む要素。 */
  entry: HTMLElement;
  /** この直後にプレビューを差し込む要素（ファイルヘッダー）。 */
  header: HTMLElement;
  /** Preview ボタンを先頭に入れる、ヘッダー右側のボタン置き場。 */
  actions: HTMLElement;
  /** そのファイルの「View file」リンクから読めたコミット SHA（旧 UI のみ）。 */
  sha: string | null;
}

const SHA_IN_BLOB_HREF = /\/blob\/([0-9a-f]{40})\//;

function cleanPath(text: string): string {
  // 新 UI はパスの前後に LRM/RLM を入れている。リネームは「old → new」と表示される。
  const t = text.replace(/[‎‏]/g, '').trim();
  const i = t.lastIndexOf(' → ');
  return i === -1 ? t : t.slice(i + 3).trim();
}

function classicEntries(doc: Document): PullFileEntry[] {
  const out: PullFileEntry[] = [];
  for (const header of Array.from(doc.querySelectorAll<HTMLElement>('.file-header[data-path]'))) {
    const entry = header.closest<HTMLElement>('.file');
    const path = header.getAttribute('data-path');
    if (!entry || !path || header.getAttribute('data-file-deleted') === 'true') continue;
    const fileActions = header.querySelector<HTMLElement>('.file-actions');
    const actions = (fileActions?.firstElementChild as HTMLElement | null) ?? fileActions ?? header;
    let sha: string | null = null;
    for (const a of Array.from(header.querySelectorAll<HTMLAnchorElement>('a[href*="/blob/"]'))) {
      const m = a.getAttribute('href')?.match(SHA_IN_BLOB_HREF);
      if (m) {
        sha = m[1]!;
        break;
      }
    }
    out.push({ ui: 'classic', path, entry, header, actions, sha });
  }
  return out;
}

function reactEntries(doc: Document, deleted: Set<string>): PullFileEntry[] {
  const out: PullFileEntry[] = [];
  for (const wrap of Array.from(doc.querySelectorAll<HTMLElement>('[data-diff-header-wrapper]'))) {
    const entry = wrap.parentElement;
    const inner = wrap.firstElementChild as HTMLElement | null;
    const link = wrap.querySelector('h3 a[href*="#diff-"]') ?? wrap.querySelector('h3 a');
    if (!entry || !inner || !link) continue;
    const path = cleanPath(link.textContent ?? '');
    if (!path || deleted.has(path)) continue;
    const actions = (inner.lastElementChild as HTMLElement | null) ?? inner;
    out.push({ ui: 'react', path, entry, header: wrap, actions, sha: null });
  }
  return out;
}

/** プレビューできる（削除されていない）HTML ファイルの差分エントリを返す。 */
export function findPullFiles(doc: Document, pullNumber: number): PullFileEntry[] {
  const all = [...classicEntries(doc), ...reactEntries(doc, embeddedPullInfo(doc, pullNumber).deleted)];
  return all.filter((f) => isHtmlPath(f.path));
}

export interface EmbeddedPullInfo {
  /** PR の head コミット。読めなければ null。 */
  headSha: string | null;
  /** head 側に存在しない（削除された）ファイルのパス。 */
  deleted: Set<string>;
}

const isSha = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);

/**
 * 新 UI がページに埋め込んでいる JSON から head の SHA と削除ファイルを読む。
 * 別の PR のデータが残っている場合（番号が一致しない場合）は使わない。
 */
export function embeddedPullInfo(doc: Document, pullNumber: number): EmbeddedPullInfo {
  const info: EmbeddedPullInfo = { headSha: null, deleted: new Set() };
  for (const s of Array.from(doc.querySelectorAll('script[type="application/json"][data-target="react-app.embeddedData"]'))) {
    try {
      const payload = JSON.parse(s.textContent ?? '')?.payload;
      const route = payload?.pullRequestsChangesRoute;
      const pr = route?.pullRequest;
      // Conversation タブなどから画面内遷移で来たときは changes route がなく、layout route だけが残っている。
      const layoutPr = payload?.pullRequestsLayoutRoute?.pullRequest;
      const changes = pr?.number === pullNumber;
      const layout = layoutPr?.number === pullNumber;
      if (!changes && !layout) continue;
      const head = [
        changes ? pr.comparison?.headOid : null,
        changes ? route.comparison?.fullDiff?.headOid : null,
        layout ? layoutPr.headSha : null,
      ].find(isSha);
      if (head) info.headSha = head;
      if (!changes) continue;
      for (const d of Array.isArray(route.diffContents) ? route.diffContents : []) {
        if (d && typeof d.path === 'string' && (d.status === 'DELETED' || d.status === 'REMOVED')) info.deleted.add(d.path);
      }
    } catch {
      /* 形が変わっていたら諦めて ref のフォールバックに任せる */
    }
  }
  return info;
}

/**
 * 表示中のページから head の SHA が読めなかったときの予備: PR のページを取り直して埋め込みデータから読む。
 * 非公開リポジトリでは `refs/pull/N/head` の raw が取れない（github.com の /raw/ も 404 になる）ので、
 * SHA を知らないとプレビューできない。commits ページは差分を含まないので軽い。
 * github.com と同じオリジンからの取得なので、ブラウザの GitHub セッションがそのまま使われる。
 */
export async function fetchPullHeadSha(
  owner: string,
  repo: string,
  pullNumber: number,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  try {
    const path = `/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pull/${pullNumber}/commits`;
    const res = await fetchFn(path, { credentials: 'same-origin', headers: { Accept: 'text/html' } });
    if (!res.ok) return null;
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    return embeddedPullInfo(doc, pullNumber).headSha;
  } catch {
    return null;
  }
}
