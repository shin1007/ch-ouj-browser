// サムネイルに再生進捗バーを表示する機能

// 拡張機能自身が描画するネイティブ風パネル(履歴/おすすめ/お気に入り/あとで見る)のオーバーレイID。
// menu-native-shell.jsのNATIVE_OVERLAY_IDと同値だが、content_scriptの読み込み順に依存させない
// ため文字列として個別に持つ。このパネル内の.thumb-mainはbuildNativeVideoItemHtml側で既に
// 進捗を描画済みのため、対象から除外する(含めると進捗バーが二重表示される)。
const OUJ_NATIVE_OVERLAY_SELECTOR = '#ouj-native-overlay';

/**
 * サムネイルに進捗バーを追加する
 * @param {HTMLElement} thumbnailElement - サムネイル要素
 * @param {number} progress - 再生進捗率（0-1の値）
 */
function addProgressBarToThumbnail(thumbnailElement, progress) {
  // 既に進捗バーが追加されている場合はスキップ
  if (thumbnailElement.querySelector('.progress-bar')) {
    return;
  }

  // 進捗バーのコンテナを作成
  const progressContainer = document.createElement('div');
  progressContainer.className = 'progress-bar-container';
  progressContainer.style.cssText = `
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    height: 3px;
    background: rgba(0, 0, 0, 0.3);
    z-index: 10;
  `;

  // 進捗バーを作成
  const progressBar = document.createElement('div');
  progressBar.className = 'progress-bar';
  progressBar.style.cssText = `
    height: 100%;
    background: #0091d9;
    width: ${Math.max(0, Math.min(100, progress * 100))}%;
    transition: width 0.3s ease;
  `;

  progressContainer.appendChild(progressBar);
  thumbnailElement.appendChild(progressContainer);
}

/**
 * サムネイル要素からコンテンツIDを抽出する
 * @param {HTMLElement} thumbnailElement - サムネイル要素
 * @returns {string|null} コンテンツID
 */
function extractContentIdFromThumbnail(thumbnailElement) {
  // img.thumb-imgのsrc属性からcontentIdを抽出
  const img = thumbnailElement.querySelector('img.thumb-img');
  if (img && img.src) {
    const match = img.src.match(/\/vod-contents\/(\d+)\//);
    if (match) {
      return match[1];
    }
  }
  // 既存の親要素探索も残す
  let currentElement = thumbnailElement;
  while (currentElement && currentElement !== document.body) {
    if (currentElement.tagName === 'ION-ITEM' && currentElement.getAttribute('data-content-id')) {
      return currentElement.getAttribute('data-content-id');
    }
    const contentIdMatch = currentElement.innerHTML.match(/contentId["\s]*:["\s]*(\d+)/);
    if (contentIdMatch) {
      return contentIdMatch[1];
    }
    currentElement = currentElement.parentElement;
  }
  return null;
}

// サムネイルごとの処理状態(dataset.oujThumbProgress)。
//   'observing' … 画面内に入るのを待っている / 'pending' … 取得中 / 'done' … 描画済み(または進捗0)
// 以前はサムネイルが追加されるたびに「ページ上の全サムネイル」を先頭から順に取得し直しており、
// しかも画面に見えていない(Ionicが裏に残している前のページの)サムネイルまで対象にしていた。
// 遷移を重ねるほど1回の走査が長くなり、走査同士も重なって、拡張の通信がサイト自身の通信
// (画面のデータやサムネイル画像)を押しのけ、サイトがエラーで読み込めなくなる原因になっていた。
// そこで、1枚につき1回だけ、画面内(付近)に入ったものだけを、同時実行数を絞って取得する。
const OUJ_THUMB_PROGRESS_CONCURRENCY = 4;
let oujThumbProgressObserver = null;
let oujThumbProgressGate = null;
let oujThumbProgressGateGeneration = -1;
let oujThumbPageGeneration = 0;
let oujThumbScanScheduled = false;
window.addEventListener('ouj:locationchange', () => { oujThumbPageGeneration++; });

// ページごとのゲート。別ページへ移ったら前のページの待ち行列は捨てる(utils/net.jsのabortOnNavigate)
function getThumbnailProgressGate() {
  if (!oujThumbProgressGate || oujThumbProgressGateGeneration !== oujThumbPageGeneration) {
    oujThumbProgressGate = window.createConcurrencyGate(OUJ_THUMB_PROGRESS_CONCURRENCY, { abortOnNavigate: true });
    oujThumbProgressGateGeneration = oujThumbPageGeneration;
  }
  return oujThumbProgressGate;
}

function getThumbnailProgressObserver() {
  if (oujThumbProgressObserver) return oujThumbProgressObserver;
  oujThumbProgressObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const thumbnail = entry.target;
      oujThumbProgressObserver.unobserve(thumbnail);
      loadThumbnailProgress(thumbnail);
    });
  }, { root: null, rootMargin: '200px 0px', threshold: 0 });
  return oujThumbProgressObserver;
}

async function loadThumbnailProgress(thumbnail) {
  const contentId = extractContentIdFromThumbnail(thumbnail);
  if (!contentId) {
    // 画像のsrcがまだ入っていない等。次にサムネイルが追加されたときの走査で拾い直す
    delete thumbnail.dataset.oujThumbProgress;
    return;
  }
  thumbnail.dataset.oujThumbProgress = 'pending';
  try {
    // 待っている間に一覧から外れたものは取りに行かない
    const progress = await getThumbnailProgressGate().run(
      () => (thumbnail.isConnected ? window.getVideoProgress(contentId) : Promise.resolve(0))
    );
    thumbnail.dataset.oujThumbProgress = 'done';
    // 進捗が0より大きい場合のみ進捗バーを表示
    if (progress > 0) addProgressBarToThumbnail(thumbnail, progress);
  } catch (error) {
    if (window.isOujNavigationAbortError && window.isOujNavigationAbortError(error)) {
      // ページを離れたので取りやめただけ。同じDOMへ戻ってきたら改めて取得できるよう監視に戻す
      thumbnail.dataset.oujThumbProgress = 'observing';
      if (thumbnail.isConnected) getThumbnailProgressObserver().observe(thumbnail);
      return;
    }
    thumbnail.dataset.oujThumbProgress = 'done';
    console.error('showThumbnailProgress: エラーが発生しました:', error);
  }
}

/**
 * まだ扱っていないサムネイルを、画面内に入ったら進捗を取得するよう登録する
 */
function showThumbnailProgress() {
  const observer = getThumbnailProgressObserver();
  document.querySelectorAll('.thumb-main').forEach((thumbnail) => {
    if (thumbnail.dataset.oujThumbProgress) return;
    // 拡張機能自身のネイティブ風パネル内のサムネイルは進捗描画済みのため対象外
    if (thumbnail.closest(OUJ_NATIVE_OVERLAY_SELECTOR)) return;
    thumbnail.dataset.oujThumbProgress = 'observing';
    observer.observe(thumbnail);
  });
}

// DOM変化のたびに走査が重ならないよう、まとめて1回にする
function scheduleThumbnailProgressScan() {
  if (oujThumbScanScheduled) return;
  oujThumbScanScheduled = true;
  setTimeout(() => {
    oujThumbScanScheduled = false;
    showThumbnailProgress();
  }, 100); // 少し遅延させてDOMの構築を待つ
}

/**
 * サムネイルの進捗バーを更新する
 */
async function updateThumbnailProgress() {
  const progressBars = document.querySelectorAll('.progress-bar');
  
  for (const progressBar of progressBars) {
    const container = progressBar.closest('.progress-bar-container');
    const thumbnail = container?.parentElement;
    
    if (thumbnail) {
      const contentId = extractContentIdFromThumbnail(thumbnail);
      if (contentId) {
        const progress = await window.getVideoProgress(contentId);
        progressBar.style.width = `${Math.max(0, Math.min(100, progress * 100))}%`;
      }
    }
  }
}

/**
 * ページ読み込み時にサムネイル進捗を表示する
 */
function initializeThumbnailProgress() {
  // 表示オプション(utils/display-options.js)で非表示にしている場合は、
  // 進捗の取得や監視ごと行わない
  if (typeof window.isOujFeatureVisible === 'function' && !window.isOujFeatureVisible('thumbnail-progress')) return;

  // 初期表示
  showThumbnailProgress();
  
  // 定期的に更新（30分ごと）
  setInterval(updateThumbnailProgress, 30 * 60 * 1000);
  
  // DOM変更を監視して新しいサムネイルが追加されたときに進捗を表示
  const observer = new MutationObserver((mutations) => {
    let shouldUpdate = false;
    
    mutations.forEach((mutation) => {
      if (mutation.type === 'childList') {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.classList?.contains('thumb-main') || node.querySelector?.('.thumb-main')) {
              shouldUpdate = true;
            }
          }
        });
      }
    });
    
    if (shouldUpdate) {
      scheduleThumbnailProgressScan();
    }
  });
  
  observer.observe(document.body, {
    childList: true,
    subtree: true
  });
}

window.extractContentIdFromThumbnail = extractContentIdFromThumbnail;

// ページ読み込み時に初期化
// サムネイル一覧(.thumb-main)は動画配信サービス(v.ouj.ac.jp)のAngular画面にのみ存在し、
// WAKABA/通信指導/試験システム等の他サブドメインには存在しないため、対象をv.ouj.ac.jpに絞る。
// (単に'ouj.ac.jp'を含むかだけのチェックだと他サイトでも動作してしまう不具合があったため、
// その保護は保ったまま、対象サブドメインもv.ouj.ac.jpのみに絞り込む)
if (!window.location.href.includes('v.ouj.ac.jp')) {
// v.ouj.ac.jp以外では動作しない
} else if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeThumbnailProgress);
} else {
  initializeThumbnailProgress();
} 