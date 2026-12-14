// background.js

// 注入するスクリプトの設定
const SCRIPT_TO_INJECT = {
    files: ["content.js"],

};

// 拡張機能の初期化ログ

chrome.webNavigation.onCompleted.addListener(function(details) {
    // onCompletedはページ内のiframe(動画プレイヤー等)の読み込み完了でも発火する。
    // content.jsが必要なのはページ本体だけなので、iframeの分は無視する
    // (以前は iframe の読み込みのたびにページ本体へ再注入を試みていた)
    if (details.frameId !== 0) return;
    // 複数のURLパターンをチェック
    const isSsoPage = details.url.includes("https://sso.ouj.ac.jp");
    const isOujVideoPage = details.url.includes("https://v.ouj.ac.jp/view/ouj/#/navi/");

    if (isSsoPage || isOujVideoPage) {
        // 条件に合致した場合にのみスクリプトを実行
        chrome.scripting.executeScript({
            target: {tabId: details.tabId},
            ...SCRIPT_TO_INJECT // 上で定義したスクリプト設定を展開
        }).catch(() => {
            // 注入までの間にタブが閉じられた・別ページへ移った・エラーページになった等では
            // 注入できない。宣言的content_scripts側で既に動いているため実害は無く、
            // 拡張機能の「エラー」欄に未処理の例外として溜まらないよう握りつぶす
        });
    }
}, {
    // onCompletedリスナーのフィルタを適切に設定
    // これにより、リスナーが発火するURLを事前に絞り込み、無駄なチェックを減らせます。
    url: [
        {hostContains: "sso.ouj.ac.jp"},
        {hostContains: "v.ouj.ac.jp"}
    ]
});