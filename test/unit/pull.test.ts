import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { parsePullFilesUrl, pullHeadRef } from '../../src/shared/github-url';
import { embeddedPullInfo, fetchPullHeadSha, findPullFiles } from '../../src/content/pull-dom';

const SHA = 'aec34293935f45b8eafbbc34d49ec3de1b82e9f7';
const SHA2 = '9efffba0655d331a079da3d178486ed53e547e42';

describe('parsePullFilesUrl', () => {
  it('旧 UI と新 UI の差分ページを解析する', () => {
    expect(parsePullFilesUrl('https://github.com/o/r/pull/12/files')).toEqual({ owner: 'o', repo: 'r', number: 12, sha: null });
    expect(parsePullFilesUrl('https://github.com/o/r/pull/12/changes?w=1#diff-abc')).toEqual({ owner: 'o', repo: 'r', number: 12, sha: null });
  });
  it('コミット指定・範囲指定では終端の SHA を取る', () => {
    expect(parsePullFilesUrl(`https://github.com/o/r/pull/12/files/${SHA}`)?.sha).toBe(SHA);
    expect(parsePullFilesUrl(`https://github.com/o/r/pull/12/changes/${SHA2}..${SHA}`)?.sha).toBe(SHA);
    expect(parsePullFilesUrl(`https://github.com/o/r/pull/12/commits/${SHA}`)?.sha).toBe(SHA);
  });
  it('差分ではないページは対象外', () => {
    expect(parsePullFilesUrl('https://github.com/o/r/pull/12')).toBeNull();
    expect(parsePullFilesUrl('https://github.com/o/r/pull/12/commits')).toBeNull();
    expect(parsePullFilesUrl('https://github.com/o/r/pull/12/checks')).toBeNull();
    expect(parsePullFilesUrl('https://github.com/o/r/pulls')).toBeNull();
    expect(parsePullFilesUrl('https://example.com/o/r/pull/12/files')).toBeNull();
  });
  it('PR の head ref', () => {
    expect(pullHeadRef(12)).toBe('refs/pull/12/head');
  });
});

// 実際の GitHub の DOM（2026-11 時点）から、判定に使っている部分だけを抜き出したもの。
const classicFile = (path: string, opts: { deleted?: boolean } = {}) => `
<div id="diff-x" class="file js-file js-details-container" data-tagsearch-path="${path}">
  <div class="file-header d-flex js-file-header" data-path="${path}" data-file-type=".html" data-file-deleted="${opts.deleted ? 'true' : 'false'}">
    <div class="file-info">
      <a class="Link--secondary" href="/o/r/blob/main/.github/CODEOWNERS#L8"></a>
      <span class="Truncate"><a title="${path}" class="Link--primary Truncate-text" href="#diff-x">${path}</a></span>
    </div>
    <div class="file-actions">
      <div class="d-flex flex-justify-end">
        <details class="js-file-header-dropdown"><summary></summary>
          <details-menu><a class="dropdown-item" href="/o/r/blob/${SHA}/${path}">View file</a></details-menu>
        </details>
      </div>
    </div>
  </div>
  <div class="js-file-content"><table></table></div>
</div>`;

const reactFile = (shown: string) => `
<div id="diff-y" class="diffTargetable__jbrCub" role="region">
  <div class="diffHeaderWrapper__INiK1j" data-diff-header-wrapper="true">
    <div class="diff-file-header__CV6GPS">
      <div class="d-flex flex-shrink-0"><button></button></div>
      <div class="d-flex px-1"><h3 class="file-name__8GKEHg"><a class="Link--primary" href="#diff-y"><code>‎${shown}‎</code></a></h3><button></button></div>
      <div class="d-flex flex-row"><div class="d-flex flex-justify-end"></div><button aria-label="Not Viewed"></button></div>
    </div>
  </div>
  <div class="border position-relative rounded-bottom-2"><table></table></div>
</div>`;

const embedded = (number: number, deleted: string[] = []) => `<script type="application/json" data-target="react-app.embeddedData">${JSON.stringify({
  payload: {
    pullRequestsChangesRoute: {
      pullRequest: { number, comparison: { headOid: SHA } },
      diffContents: deleted.map((path) => ({ path, status: 'DELETED' })),
    },
  },
})}</script>`;

const dom = (html: string) => new JSDOM(`<!DOCTYPE html><body>${html}</body>`).window.document;

describe('findPullFiles', () => {
  it('旧 UI: HTML ファイルだけを拾い、View file リンクから SHA を読む', () => {
    const doc = dom(classicFile('docs/index.html') + classicFile('src/app.js') + classicFile('old.html', { deleted: true }));
    const files = findPullFiles(doc, 12);
    expect(files.map((f) => f.path)).toEqual(['docs/index.html']);
    const f = files[0]!;
    expect(f.ui).toBe('classic');
    expect(f.sha).toBe(SHA);
    expect(f.header.classList.contains('file-header')).toBe(true);
    expect(f.entry.classList.contains('file')).toBe(true);
    expect(f.actions.parentElement?.classList.contains('file-actions')).toBe(true);
  });
  it('新 UI: パスの前後の制御文字を除き、右側のボタン置き場を返す', () => {
    const doc = dom(reactFile('docs/index.html') + reactFile('README.md'));
    const files = findPullFiles(doc, 12);
    expect(files.map((f) => f.path)).toEqual(['docs/index.html']);
    const f = files[0]!;
    expect(f.ui).toBe('react');
    expect(f.sha).toBeNull();
    expect(f.header.hasAttribute('data-diff-header-wrapper')).toBe(true);
    expect(f.entry.getAttribute('role')).toBe('region');
    expect(f.actions.querySelector('button[aria-label="Not Viewed"]')).not.toBeNull();
  });
  it('新 UI: リネームは新しいパス、削除されたファイルは除外', () => {
    const doc = dom(embedded(12, ['gone.html']) + reactFile('a/old.html → a/new.html') + reactFile('gone.html'));
    expect(findPullFiles(doc, 12).map((f) => f.path)).toEqual(['a/new.html']);
  });
});

describe('embeddedPullInfo', () => {
  it('同じ PR の埋め込みデータから head の SHA を読む', () => {
    expect(embeddedPullInfo(dom(embedded(12)), 12).headSha).toBe(SHA);
  });
  it('画面内遷移で changes route がなくても、layout route の head を読む', () => {
    const layoutOnly = (number: number) => `<script type="application/json" data-target="react-app.embeddedData">${JSON.stringify({
      payload: { pullRequestsLayoutRoute: { pullRequest: { number, headSha: SHA2 } } },
    })}</script>`;
    expect(embeddedPullInfo(dom(layoutOnly(12)), 12).headSha).toBe(SHA2);
    expect(embeddedPullInfo(dom(layoutOnly(99)), 12).headSha).toBeNull();
  });
  it('別の PR のデータや壊れた JSON は使わない', () => {
    expect(embeddedPullInfo(dom(embedded(99)), 12).headSha).toBeNull();
    expect(embeddedPullInfo(dom('<script type="application/json" data-target="react-app.embeddedData">{oops</script>'), 12).headSha).toBeNull();
    expect(embeddedPullInfo(dom(''), 12)).toEqual({ headSha: null, deleted: new Set() });
  });
});

describe('fetchPullHeadSha', () => {
  const page = (number: number) => `<html><body><script type="application/json" data-target="react-app.embeddedData">${JSON.stringify({
    payload: { pullRequestsLayoutRoute: { pullRequest: { number, headSha: SHA } } },
  })}</script></body></html>`;
  const stub = (status: number, body: string) => {
    const calls: string[] = [];
    const fn = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(body, { status });
    }) as typeof fetch;
    return { fn, calls };
  };
  it('PR の commits ページを取り直して head の SHA を読む', async () => {
    const { fn, calls } = stub(200, page(12));
    expect(await fetchPullHeadSha('o', 'r', 12, fn)).toBe(SHA);
    expect(calls).toEqual(['/o/r/pull/12/commits']);
  });
  it('取れない・別の PR のデータなら null', async () => {
    expect(await fetchPullHeadSha('o', 'r', 12, stub(404, '').fn)).toBeNull();
    expect(await fetchPullHeadSha('o', 'r', 12, stub(200, page(99)).fn)).toBeNull();
    expect(await fetchPullHeadSha('o', 'r', 12, (async () => { throw new Error('offline'); }) as typeof fetch)).toBeNull();
  });
});
