# プロジェクト地図（放送大学授業ブラウザ拡張）

> このファイルはコードベース全体の「地図」です。作業前にまずここを読めば、
> 全ファイルを grep せずに担当ファイルを特定できます（トークン節約が目的）。
> 実装を変更したら、対応する行の要約も更新してください。

## 全体像

- **種別**: Chrome拡張（Manifest V3）。ビルド工程なし。生の `.js`/`.css` を [src/manifest.json](src/manifest.json) の `content_scripts` に**列挙した順**でロードする。例外は [page-size-patch.js](src/page-size-patch.js) と [player-buffer-patch.js](src/player-buffer-patch.js) の2つで、これらはサイト自身のfetch/XHRやTHEOplayerインスタンスに触れる必要があるため `world: "MAIN"` の専用エントリで読み込む。
- **モジュール共有**: ES Modules や bundler は使わず、各ファイルは末尾で `window.関数名 = 関数名` として公開し、他ファイルは `window.*` 経由で呼ぶ。→ 並列作業向けのファイル分割方針（[AGENTS.md](AGENTS.md)）と対応。
- **ロード順 ＝ 依存順**: `utils/`（基盤）→ `menu/` → `page-video/` → `page-*`（各ページ）→ 最後に [src/content.js](src/content.js)（オーケストレーター）。
- **オーケストレーション**: [content.js](src/content.js) が `detectOujPageType()` で画面種別を判定し、ページごとに必要な機能を起動する。対象サイトはIonic/AngularのSPAなので、URL変化（pushState/popstate/hashchange＋250msポーリング）を監視して再実行する。
- **表示オプション**: 拡張機能が画面に追加するUIは、[utils/display-options.js](src/utils/display-options.js) の定義に基づき機能単位で非表示にできる（メニューの「表示オプション」）。挿入処理側のゲート（`isOujFeatureVisible`）＋挿入済み要素を隠すCSSの2段構え。「表示」に戻す方向はゲートで挿入されなかった要素が対象なので、[menu/menu-display-options.js](src/menu/menu-display-options.js) が `rebuildOujMenus()`＋`oujRerunPageFeatures()` を呼んで再挿入する。
- **状態の保存先**:
  - `localStorage`（[utils/settings.js](src/utils/settings.js)）… お気に入り・履歴・あとで見る・しおり・視聴override・各種設定・学習時間 等。拡張機能のデータはほぼここ。
  - `chrome.storage.sync` … ポップアップの設定（自動ログインON/OFF・テーマ）など少数。
  - `window.*` 共有変数 … 動画ページの一時状態（`nextVideoId`, `videoListInCourse`, `currentVideoIndexInCourse` 等）。
- **重要方針**: 放送大学サーバーへの負荷を最小化する。API取得は [utils/net.js](src/utils/net.js) の `fetchWithCache` でキャッシュし、一覧系は IntersectionObserver＋同時実行制限で「画面内に入った項目だけ」遅延取得する。
- **リリース**: ストア公開の手順は [リリース手順.md](リリース手順.md)（変更点・バージョンの反映箇所、ストア説明の生成、公開後の後始末）。
- **テスト**: 手順とハマりどころは [TESTING.md](TESTING.md)（Nodeのパス／構文チェック／`target_site`を使う実サイト不要の確認／Playwright視覚回帰テストと基準画像の1pxずれの切り分け）。

## 対象サイトのAPI/画面

- カテゴリAPI: `https://v.ouj.ac.jp/v1/tenants/1/categories`（[utils/categories.js](src/utils/categories.js)）。
- 画面種別: `home` / `search-result` / `player`（動画再生）/ `series-select`（科目一覧）/ `video-select`（回の一覧）。判定は [utils/page-type.js](src/utils/page-type.js)。
- `target_site/` は放送大学実サイトの保存HTML/JSON（**参照用資料。拡張機能本体ではない**）。DOM構造やAPIレスポンス形状を確認したいときに読む。直下と `view/` は手動採取の古い資料、`captured/` は [tests/capture/capture-target-site.js](tests/capture/capture-target-site.js) が採取したもの（画面HTML・APIレスポンス・採取日時入りの `manifest.json`）。**1か月を超えたら `npm run capture:if-stale` で取り直す**（詳細は [TESTING.md](TESTING.md) §3.1）。

---

## エントリポイント

| ファイル | 役割 | 主な公開IF |
|---|---|---|
| [src/background.js](src/background.js) | service worker。`webNavigation.onCompleted` で content.js 注入を補助 | — |
| [src/content.js](src/content.js) | **オーケストレーター**。ページ種別で分岐し各機能を起動。SPAのURL変化監視／画面更新後のネイティブ風パネル復元 | `main()` / `safeMain()`（内部）、`restoreOujOpenNativePanelIfAny()`（内部）、`oujRerunPageFeatures()`（表示オプションを「表示」に戻したとき、再読み込みなしで挿入処理を走らせ直す口） |

## utils/ — 基盤ユーティリティ（最初にロード）

| ファイル | 役割 | 主な公開IF（window.*） |
|---|---|---|
| [utils/i18n.js](src/utils/i18n.js) + [i18n/messages-*.js](src/i18n/messages-ja.js) | **多言語化**（ja/en/ko/zh_CN/zh_TW）。文字列は `i18n/messages-<言語>.js` が `OUJ_I18N_MESSAGES` に登録（**日本語が基準・フォールバック**。キーは必ずjaに足す）。言語は chrome.storage.sync `language`（`auto`＝ブラウザ言語追従、対応外はja）を localStorage `oujLanguage` にミラーして同期で決定。静的HTMLは `data-i18n`／`data-i18n-title`／`data-i18n-aria-label`、JSは `t(key, {param})`。**新しい画面文言は直書きせず `t()` を使うこと**。`_locales/` は manifest の name/description 専用（chrome.i18n。手動言語切替とは別系統）。**移行状況: 画面に出る文言は全て `t()` 化済み**（残る日本語は、サイトのDOM/文言を判定する文字列・コメント・コンソールログのみ。サイト側の文言判定は翻訳しないこと）。動的に組み立てるUIは、生成時に `t()` を呼ぶ（言語変更は次回表示・再読み込みで反映。メニューは `onChange` で作り直し）。表示オプション定義(`utils/display-options.js`)の label/description は getter で `t()` を返す。お知らせ(`menu/menu-whats-new.js`)は最新版のみ `itemsByLang` で多言語化（過去版は日本語のまま）。キー追加時は5言語すべてに足すこと（`tests/offline/i18n.spec.js` が訳し漏れ・プレースホルダ不一致・未定義キー参照を検出） | `t`, `oujI18n.{applyToDom,getLanguage,getLanguageSetting,setLanguageSetting,onChange,LANGUAGES}` |
| [utils/net.js](src/utils/net.js) | APIキャッシュ・同時実行ゲート。一覧ページのゲートは `createConcurrencyGate(n, { abortOnNavigate: true })` で作り、別ページへ移ったら未着手の取得を捨てる（前のページの取得が遷移後も流れ続け、サイト自身の通信を押しのけてエラーになるのを防ぐ） | `fetchWithCache`, `createConcurrencyGate`, `isOujNavigationAbortError` |
| [utils/dom-wait.js](src/utils/dom-wait.js) | DOM/条件の出現待ち | `waitForElement`, `waitForCondition` |
| [utils/settings.js](src/utils/settings.js) | localStorage設定の読み書き（科目別設定含む） | `getSetting`, `saveSetting`, `getBooleanSetting`, `getPerCourseSetting`, `savePerCourseSetting`, `removeSetting` |
| [utils/display-options.js](src/utils/display-options.js) | **表示オプション**（拡張機能が追加するUIの表示/非表示）。全オプションの定義（id・ラベル・即時非表示用CSSセレクタ）を持ち、localStorage `displayOptions` に保存。未設定は「表示」扱いなので既存ユーザーの見え方は変わらない。**UIを追加する機能を新設したらここに定義を足し、挿入処理の冒頭で `isOujFeatureVisible(id)` を見ること**。グループに `description` を付けると見出しの下に補足が出る（「動画下部の設定パネルの中の項目」グループで使用） | `isOujFeatureVisible`, `setOujFeatureVisible`, `setOujDisplayOptions`, `resetOujDisplayOptions`, `getOujDisplayOptions`, `getOujDisplayOptionList`, `applyOujDisplayOptionStyles`, `OUJ_DISPLAY_OPTION_GROUPS` |
| [utils/notification.js](src/utils/notification.js) | トースト通知 | `showNotification`, `show{Success,Error,Warning,Info}Notification`, `closeNotification` |
| [utils/dialog.js](src/utils/dialog.js) | モーダル確認/入力ダイアログ | `showConfirmDialog`, `showPromptDialog` |
| [utils/text.js](src/utils/text.js) | タイトル/科目名の整形 | `trimTitle`, `trimCourseName` |
| [utils/page-type.js](src/utils/page-type.js) | URLから画面種別を判定 | `detectOujPageType`, `decodeURLComponentSafe` |
| [utils/categories.js](src/utils/categories.js) | カテゴリ/動画データAPIのラッパ | `getCategoriesData`, `getChildIds`, `getCurrentCategoryId`, `getVideoData`, `getVideoListInCategory`, `getVideoProgress`, `getCategoryDataFromContentId`, `getParentCategoryName`, `getCourseGroups`（コース級を親でグループ化）, `getCourseForSubjectId`（科目→所属コースの逆引き）他 |
| [utils/year.js](src/utils/year.js) | 年度データのヘルパー（科目名末尾の（'XX）から年度抽出・年度別に科目をまとめる）。categories.jsに依存。検索ボックスの絞り込み／科目一覧フィルタが利用（以前あったメニューの年度別パネルは廃止） | `createYearListData`, `extractYearFromCategoryName` |
| [utils/favorites-helper.js](src/utils/favorites-helper.js) | お気に入り（**科目単位**） | `getFavorites`, `isFavorite`, `addFavorite`, `removeFavorite`, `toggleFavorite` |
| [utils/watch-later.js](src/utils/watch-later.js) | あとで見る（**動画/回単位**のキュー） | `getWatchLaterList`, `isInWatchLater`, `addToWatchLater`, `removeFromWatchLater`, `toggleWatchLater`, `getNextWatchLaterVideo` |
| [utils/viewingStatus.js](src/utils/viewingStatus.js) | 視聴状況（再生率＋手動override） | `getVideoViewingStatus`, `get/setWatchedOverride`, `getCategoryProgress`, `findFirstUnfinishedVideo` |
| [utils/breadcrumbs.js](src/utils/breadcrumbs.js) | パンくずへお気に入りボタン挿入 | `addFavoriteButtonToBreadCrumbs` |
| [utils/thumbnail-progress.js](src/utils/thumbnail-progress.js) | サムネイルに再生進捗バー（1枚につき1回、画面内に入ったものだけを同時4件までで取得） | `extractContentIdFromThumbnail` |
| [utils/progress-badge.js](src/utils/progress-badge.js) | 視聴進捗バッジの見た目共通化（page-course-select-progress.js／menu-favorites.js等が利用）。科目一覧の1行(サイト純正`.icon-text`)にお気に入り星・進捗バッジ・続きボタンを追加する際の共通レイアウト処理も持つ（幅不足時に3要素がまとまって2行目へ折り返すよう、共有の`.course-row-actions`コンテナと科目名の2行省略を提供。page-course-select.js／page-course-select-progress.jsが共用） | `oujProgressBadgeStyleText`, `fillProgressCountBadge`, `oujStateBadgeStyleText`, `getOujCourseRowActions` |
| [utils/study-time.js](src/utils/study-time.js) | 学習時間トラッキング（日別・科目別に積算） | `startStudyTimeTracking`, `getStudyTimeByDate`, `getStudyTimeTotalsByDate`, `getStudyTimeByCategory` |
| [utils/goToLoginPage.js](src/utils/goToLoginPage.js) | ホームでの自動ログイン遷移 | `handleHomePageAutoLogin`, `tryPushLoginButton` |
| [utils/login-state.js](src/utils/login-state.js) | ログイン状態(ゲスト/CASログイン済み)の変化を監視し、切替時に授業一覧(cachedCategoriesData)＋視聴進捗(videoViewingStatus_*)キャッシュを破棄。状態は `sessionStorage["ClasstreamIsCasLogin_1"]` で判定（`ClasstreamIsGuest_1` はサイト側バグで不可）。タブごとの初回観測は `chrome.storage.local["oujCategoriesLoginState"]`(取得時ログイン状態の永続スタンプ)と突き合わせ、別タブ/別セッションで取得した古いキャッシュの取りこぼしを防ぐ('guest'→'user'方向のみ) | `getOujLoginState`, `clearOujUserScopedCaches`, `syncOujLoginStateAndInvalidate`, `startOujLoginStateWatcher` |
| [utils/dark-mode.js](src/utils/dark-mode.js) | ダークモード制御（`document_start`で別途ロード。ポップアップからも利用） | `isOujDarkModeActive`, `get/cycleOujDarkModeSetting`, `OUJ_DARK_MODE_LABELS` |

## menu/ — 左メニューと各パネル

| ファイル | 役割 | 主な公開IF（window.*） |
|---|---|---|
| [menu/menu.js](src/menu/menu.js) | メニュー本体。左メニュー挿入・`MENU_CONFIG`・開閉監視 | `insertLeftMenu`, `rebuildOujMenus`（表示オプション変更時に項目を作り直す）, `startMenuOpeningMutationObserver`, `getIconHtml` |
| [menu/menu-native-shell.js](src/menu/menu-native-shell.js) | **各パネル共通のネイティブ風右ペイン基盤**（お気に入り/履歴/おすすめ等が共用）。右上に「↑ 一番上へ」「✕ 閉じる」ボタンを持つ（`renderNativeShellHtml`が出力するsticky帯。クリックはoverlayへの委譲で処理し、再描画でinnerHTMLが書き換わっても効く）。開いているパネルのidをsessionStorageに記録し、画面更新(F5)でオーバーレイが消えても content.js が読み直して同じパネルを自動的に開き直す（SPA内遷移では従来通り自動で閉じ、記録も消える）。再生ページでパネルを開くと動画は自動でPiPへ逃がされ、パネルを閉じるとページ内へ戻す（`window.oujPipStartedByOverlay` で連携。PiP側の処理は [page-video/video-player-actions.js](src/page-video/video-player-actions.js)） | `openNativeOverlay(render, panelId)`, `removeNativeOverlay`, `getOujOpenNativePanelId`, `isOujNativeOverlayOpen`, `renderNativeShellHtml`, `buildNative*Html` 系多数 |
| [menu/menu-favorites.js](src/menu/menu-favorites.js) | お気に入りパネル（手動並び替え・「▶続き」・視聴回数バッジ） | `handleFavoritesPanelOpen`, `createFavoriteListData` |
| [menu/menu-watch-later.js](src/menu/menu-watch-later.js) | あとで見るパネル | `handleWatchLaterPanelOpen` |
| [menu/menu-bookmarks.js](src/menu/menu-bookmarks.js) | しおり一覧パネル（位置＋メモへジャンプ） | `handleBookmarksPanelOpen` |
| [menu/menu-history.js](src/menu/menu-history.js) | 視聴履歴パネル | `handleHistoryPanelOpen` |
| [menu/menu-recommendation.js](src/menu/menu-recommendation.js) | おすすめ**生成アルゴリズム**（履歴/お気に入り/類似度） | `createRecommendListData`, `prefetchRecommendListData`, `oujRecommendCache` |
| [menu/menu-recommendation-panel.js](src/menu/menu-recommendation-panel.js) | おすすめ**表示**（HTML生成） | `handleRecommendPanelOpen` |
| [menu/menu-study-time.js](src/menu/menu-study-time.js) | 学習時間パネル（7/30/90日・ストリーク・科目別内訳） | `handleStudyTimePanelOpen` |
| [menu/menu-whats-new.js](src/menu/menu-whats-new.js) | お知らせ/変更点（NEWバッジ）。**★リリース時は `OUJ_CHANGELOG_ENTRIES` 先頭に追記** | `handleWhatsNewPanelOpen`, `updateWhatsNewBadge` |
| [menu/menu-display-options.js](src/menu/menu-display-options.js) | 表示オプションのパネル（チェックボックス一覧＋プリセット）。定義と保存は [utils/display-options.js](src/utils/display-options.js) | `handleDisplayOptionsPanelOpen` |
| [menu/menu-header-darkmode.js](src/menu/menu-header-darkmode.js) | ヘッダーのテーマ切替ボタン | `insertHeaderDarkModeToggle` |
| [menu/menu-header-collapse.js](src/menu/menu-header-collapse.js) | ヘッダー行の折りたたみ | `insertHeaderCollapseToggle` |
| [menu/menu-header-wakaba.js](src/menu/menu-header-wakaba.js) | ヘッダーのシステムWAKABAリンク | `insertHeaderWakabaLink` |

## page-video/ — 動画再生ページ（player）

| ファイル | 役割 | 主な公開IF（window.*） |
|---|---|---|
| [page-video/video-player-core.js](src/page-video/video-player-core.js) | **再生ページ初期化の中心**。次動画の決定と共有状態管理 | `initializeVideoPlayer`, `fetchNextVideoId`, `fetchNextVideoFrom{SameCourse,Favorites}`, `getCurrent/NextVideoId`, 共有: `nextVideoId`/`videoListInCourse`/`currentVideoIndexInCourse` |
| [page-video/video-playback-management.js](src/page-video/video-playback-management.js) | 再生管理・再生位置保存(playlog)・速度・次へスキップ | `StartPlaybackManagement`, `setPlaybackSpeed`, `skipToNextVideo` |
| [page-video/video-player-actions.js](src/page-video/video-player-actions.js) | タイトル横ボタン（PiP/しおり/あとで見る）・しおりデータ・pendingSeek。PiPの出入り監視も持つ（ページ遷移時は閉じる／PiPを閉じたらパネルを閉じて動画を画面内へ戻す） | `addPlayerActionButtons`, `pipOrPauseCurrentVideoIfPlaying`, `getBookmarks`, `removeBookmark`, `formatBookmarkTime`, `applyPendingSeekIfAny`, `setPendingSeek` |
| [page-video/video-settings.js](src/page-video/video-settings.js) | 動画下部の設定パネル（トークン方式で二重挿入を防ぐ）。**パネル内は `settingsSection(表示オプションid, コンテナid, 中身)` で組む1ブロック単位**で、表示オプション（グループ「動画下部の設定パネルの中の項目」）から1つずつ隠せる。**ブロックを足すときは display-options.js に定義を足し、[tests/offline/video-settings-sections.spec.js](tests/offline/video-settings-sections.spec.js) の対応表にも追記すること**。区切り線は`<hr>`ではなく`.ouj-settings-section`同士の境界線（隠したときに線だけ残らないようにするため）。「先読み（バッファ）する長さ」は値を保存するだけで、適用はMAIN worldの [player-buffer-patch.js](src/player-buffer-patch.js) が行う | `addVideoSettingsPanel` |
| [page-video/video-prev-next.js](src/page-video/video-prev-next.js) | 前後の回へのリンク | `insertPrevNextLinks` |
| [page-video/video-episode-list.js](src/page-video/video-episode-list.js) | 同一科目の回一覧ジャンプメニュー | `insertEpisodeListMenu` |
| [page-video/video-radio-detection.js](src/page-video/video-radio-detection.js) | ラジオ判定・字幕有無判定（videoWidth/Heightで判定） | `checkIfRadioProgram`, `isRadioProgram`, `isCaptionAvailable`, `getVideoSrcInfo`, `showRadioProgramUI` |
| [page-video/video-ending.js](src/page-video/video-ending.js) | 動画終了監視・次へのカウントダウン表示 | `startVideoEndMonitoring`, `startNextVideoCountdown`, `isNextVideoCountdown{Active,Cancelled}` |
| [page-video/video-media-session.js](src/page-video/video-media-session.js) | Media Session API（メディアキー/ロック画面操作） | `startMediaSession` |
| [page-video/video-ab-repeat.js](src/page-video/video-ab-repeat.js) | A-B区間リピート（語学練習用、保存しない） | `insertAbRepeatControls`, `clearABRepeat` |
| [page-video/video-sleep-timer.js](src/page-video/video-sleep-timer.js) | スリープタイマー（分指定/この回の終わりまで） | `armSleepTimer`, `armSleepTimerEndOfEpisode`, `clearSleepTimer`, `getSleepTimerRemainingMinutes` 他 |
| [page-video/video-wake-lock.js](src/page-video/video-wake-lock.js) | 画面ロック防止（Screen Wake Lock） | `startWakeLockManagement`, `releaseVideoWakeLock` |
| [page-video/video-volume-normalization.js](src/page-video/video-volume-normalization.js) | 音量正規化（Web Audio コンプレッサ） | `startVolumeNormalizationManagement`, `applyVolumeNormalizationSetting` |
| [page-video/video-show-subtitle.js](src/page-video/video-show-subtitle.js) | 字幕のオンオフ | `toggleCaptionTv`, `showCaptionAccordingToSetting` |
| [page-video/video-subtitle-size.js](src/page-video/video-subtitle-size.js) ＋ [.css](src/page-video/video-subtitle-size.css) | 字幕を動画外に出して動画縮小を防ぐ | `applyCaptionShrinkFix` |

## page-*.js — その他の各ページ

| ファイル | 役割 | 主な公開IF（window.*） |
|---|---|---|
| [page-login.js](src/page-login.js) | ログインページの自動処理 | `waitForPasswordAndLogin`, `clearCachedCategoriesData` |
| [page-home-continue.js](src/page-home-continue.js) | ホームの「続きから見る」パネル | `insertHomeContinuePanel` |
| [page-course-select.js](src/page-course-select.js) | 科目一覧(series-select)のお気に入りボタン | `waitThenAddFavBtnToCategoryList` |
| [page-course-select-progress.js](src/page-course-select-progress.js) | 科目一覧の視聴進捗バッジ・「▶続き」（遅延計算） | `waitThenAddProgressBadgesToCategoryList` |
| [page-course-select-filters.js](src/page-course-select-filters.js) | 科目一覧(series-select)の絞り込み（媒体/字幕は行の表示テキストから即判定、未完了/視聴途中は`getCategoryProgress`で必要時のみ遅延判定、年度は科目名末尾の（'YY）から即判定）。検索と同じ設定キーを共有。検索ボックスパネルから`window.__oujPendingCourseYear`で年度初期値を受け取る | `initializeCourseListFilters`, `refreshCourseListFilterUI` |
| [page-video-select.js](src/page-video-select.js) | 回の一覧(video-select)へ「あとで見る」トグル | `addWatchLaterButtonsToVideoList` |
| [page-search-result-filters.js](src/page-search-result-filters.js) | 検索結果の絞り込み/並び替え。年度・コース(科目の親カテゴリ、`utils/categories.js`の`getCourseForSubjectId`)の複数選択に対応。回一覧(video-select)でも`context`引数で流用（視聴状況フィルタ＋並び替えのみ／媒体・字幕・年度・コース・最近の検索は出さない） | `initializeSearchResultFilters(context)`, `refreshSearchResultFilterUI`, `updateSearchResultItemVisibility`, `buildOujFilterChip`, `OUJ_SEARCH_*_KEY`, `queryOujSearchResultList`, `ensureOujItemClassified`（項目1件の遅延分類の共通入口。二重リクエスト防止）。分類時に`dataset.oujCategoryId`（動画の科目categoryId。サイト内リンク組み立て用）も入れる。「最近の検索」の履歴はデコード済みキーワードのみ保存し、再検索は`runOujSearchByKeyword`（ヘッダーの`#searchText`へ値を入れてサイト純正の検索ボタンを押す＝同じ語でも再検索でき、URLのエンコード段数に起因する文字化けも起きない）、現在のキーワード取得は`getOujCurrentSearchKeyword` |
| [page-search-result-compact.js](src/page-search-result-compact.js) | 検索結果の**コンパクト表示**（絞り込みバーの「表示: コンパクト表示」チップでON/OFF、localStorage `searchCompactView`）。サムネイルとあらすじをCSSで隠し、同じ科目の回を1行にまとめて「第01回」等のチップで並べる。**科目の判定は項目のパンくず`.content-category`末尾の科目コード（追加通信なし）**。同じ科目が複数コースに登録されていると科目コードは`1519549`/`1519549a`/`1519549b`のように枝分かれし同じ回が重複して並ぶので、英字を落とした数字をキーにまとめ、同一タイトルの回はチップ1つに集約する。**この科目コードはサイトのcategoryIdではない**（`vod?ca=`に渡すと空の一覧になる）ので、リンクには分類時にvod-contentから拾った`dataset.oujCategoryId`を使う。チップ・科目名は`<a href>`で、通常クリックはサイト純正のリンクボタンに委譲（SPA遷移・`se=`の文脈を保つ）、Ctrl/⌘/中クリックはブラウザ標準の新しいタブに任せる。まとめて隠した回はIntersectionObserverが発火しないため、まとめ行が画面内に入った時に`ensureOujItemClassified`でその科目の回をまとめて分類する。項目の表示可否は`dataset.oujCompactState`で`updateSearchResultItemVisibility`に伝え、絞り込みの判定より優先させる | `isOujCompactViewEnabled`, `applyOujCompactGrouping`, `scheduleOujCompactRegroup`, `buildOujCompactViewRow` |
| [page-search-result-autoload.js](src/page-search-result-autoload.js) | 検索結果の**自動読み込み**（絞り込みバーの「自動読み込み」チップでON/OFF、localStorage `searchAutoLoadMore`、既定OFF）。サイトの続き読み込み（1ページ30件のion-infinite-scroll）を、下までスクロールする操作の代わりに拡張が発火させる。**発火方法は実測で決定**: Ionicはscrollイベントの「次のフレーム」でスクロール位置を読むため、下端へ移動→scrollイベント→**2フレーム保持**→元の位置へ戻す（同じタスク内で戻す方式・高さを縮める方式・infinite要素を膨らませる方式はいずれも発火しないことを実サイトで確認）。バックグラウンドタブでrAFが来ない場合に下端で固まらないようタイマーの保険付き。負荷対策として既定OFF＋一度に300件までで停止し「さらに読み込む」を出す。総件数はサイト自身と同じ`vod-contents/count?q=…&qt=4`から取得して「330 / 817件」と表示し、残りがあるのに増えないときは`stalled`として手動再開に委ねる（「すべて読み込み済み」と誤って言わない） | `isOujAutoLoadEnabled`, `startOujAutoLoad`, `buildOujAutoLoadControls` |
| [page-size-patch.js](src/page-size-patch.js) | **本拡張で唯一 MAIN world（サイト自身のJSと同じ世界）で動くファイル**。manifest.jsonの専用エントリ（`world: "MAIN"`, `document_start`）で読み込む。「自動読み込み」がONのときだけ、検索一覧API（`vod-contents?q=…`）の`limit=30`を`limit=100`に書き換える（fetchとXMLHttpRequest.openをラップ）。実測でサイトは100件でも正しく描画し、続きも offset=100→200→300 と正しく続く（重複なし）。1リクエストの所要時間は件数によらずほぼ同じなので取得回数が約1/3になる。MAIN worldではchrome.*が使えないため、ON/OFFはページと共有のlocalStorage（`searchAutoLoadMore`）を直接読む。OFFのユーザーには従来どおり30件しか取りに行かせない（サーバー負荷を増やさないため）。総件数API・カテゴリ一覧は対象外 | （公開IFなし。副作用のみ） |
| [player-buffer-patch.js](src/player-buffer-patch.js) | **MAIN worldで動く2つ目のファイル**（manifest.jsonの `world: "MAIN"`, `document_start` エントリ）。サイトの再生プレイヤーTHEOplayer 7の先読み量（`player.abr.targetBuffer`、サイト既定20秒）を、設定パネルで選んだ秒数に差し替える。`window.THEOplayer.players` を2秒ごとに見て適用（SPAでプレイヤーが作り直されても、再生中に設定を変えても効かせるため）。設定はlocalStorage `videoTargetBufferSeconds`（0＝サイト標準のまま／既定）。実際に貯まる量は THEOplayer 内部の `min(targetBuffer, maxBufferLength)` とブラウザのMSEバッファ上限で頭打ちになる | （公開IFなし。副作用のみ） |
| [search-box-filter-panel.js](src/search-box-filter-panel.js) | 検索ボックスのクイック絞り込みパネル（全ページ共通）。「最近の検索」／「年度・コースで探す（コースを選ぶとそのコースへ遷移、年度も選べば遷移先を年度絞り込み）」／絞り込みプリセット | `initSearchBoxFilterPanel` |
| [search-box-all-subjects-panel.js](src/search-box-all-subjects-panel.js) | 上記パネルでキーワード欄が空のまま絞り込みプリセットのチップを操作した瞬間に開く/更新するネイティブ風パネル。カテゴリAPIのsummary/name欄だけで媒体・字幕・年度を全科目分即時判定（追加通信なし）、視聴状況のみ画面内に入った科目だけ遅延取得 | `handleAllSubjectsFilterPanelOpen` |

## popup/ — ポップアップ兼オプションページ

- [popup/popup.html](src/popup/popup.html) / [popup.css](src/popup/popup.css) / [popup.js](src/popup/popup.js) … 放送大学ページを開くボタン、自動ログインON/OFF、テーマ切替、表示言語の選択（`language-select`。文言は `data-i18n`）。
- [popup/licenses.js](src/popup/licenses.js) … ライセンス表示。

## CSS（content_scriptで注入）

- [utils/dark-mode.css](src/utils/dark-mode.css) … `html.ouj-dark-mode` のinvertフィルタ（`document_start`）。
- [thumbnail-progress.css](src/thumbnail-progress.css) … サムネイル進捗バー。
- [page-video/video-subtitle-size.css](src/page-video/video-subtitle-size.css) … 字幕レイアウト。

## tests/ — Playwright視覚回帰テスト

- 設定: [playwright.config.js](playwright.config.js)。`workers:1`（実サイト負荷回避）。desktop/mobileの2ビューポート。
- `popup.spec.js` はログイン不要の専用プロジェクト。`subtitle-layout.spec.js` はDRM検証用にEdge(`drm-*`)で分離。`player-buffer.spec.js` も実動画の読み込みを見るためEdge(`drm-buffer`、1プロジェクト＝ログイン1回)。
- [tests/offline/](tests/offline/) は**ログイン0回**のプロジェクト（`offline` / `npm run test:offline`）。採取済みHTML(`target_site/captured/`)をfile://で開き、対象のsrcファイルだけを読み込んでDOMを検証する。設定パネルまわりを触ったらまずこれ。
- 共通: [tests/visual/fixtures.js](tests/visual/fixtures.js)（ログイン処理）, [helpers.js](tests/visual/helpers.js), [auth.js](tests/visual/auth.js)。
- 実行: `npm run test:visual` / `test:visual:update`（スナップショット更新）/ `test:drm`。認証情報は `.env`（[.env.example](.env.example) 参照）。

## content.js のページ別起動フロー（要約）

```
sso（ログイン画面） → waitForPasswordAndLogin → 成功ならhomeへ
v.* 共通           → applyOujDisplayOptionStyles(表示オプションの非表示CSSを入れ直す)
                    ／ startOujLoginStateWatcher(ログイン/ログアウト検知で授業一覧キャッシュ破棄)
                    ／ insertLeftMenu / ヘッダー2ボタン / メニュー監視 / initSearchBoxFilterPanel
                    ＋ SPA遷移対策: 前ページのフィルターバー(search-result-filter-bar / course-list-filter-bar)を除去
  home            → insertHomeContinuePanel + handleHomePageAutoLogin
  search-result   → initializeSearchResultFilters
  player          → addFavoriteButtonToBreadCrumbs + initializeVideoPlayer
  series-select   → waitThenAddFavBtnToCategoryList + waitThenAddProgressBadgesToCategoryList + initializeCourseListFilters
  video-select    → addFavoriteButtonToBreadCrumbs + addWatchLaterButtonsToVideoList + initializeSearchResultFilters('video-select')
```

## バージョン運用メモ

- `manifest.json` の `version` はストア公開直前にのみ上げる。README変更点の記載とは別タイミング。
- リリース時は [menu/menu-whats-new.js](src/menu/menu-whats-new.js) の `OUJ_CHANGELOG_ENTRIES` 先頭にも追記する。
- **リリース作業の全手順は [リリース手順.md](リリース手順.md)**（変更点の書き場所2か所・バージョン反映2か所・テスト・`npm run store:release`・zip作成・公開後の後始末）。リリースのときは必ずこれをチェックリストとして使う。
- `store/assets/locales/ja/description.txt` は `投稿用.md` からの**生成物**なので直接編集しない（直すのは `投稿用.md` かジェネレータ側）。ずれていないかは `npm run store:check`／`npm run test:offline` で分かる。

## tools/ — 運用スクリプト

| ファイル | 役割 |
|---|---|
| [tools/build-store-description.js](tools/build-store-description.js) | `投稿用.md` → `store/assets/locales/ja/description.txt`（Chromeウェブストアの「詳細な説明」用プレーンテキスト）の生成。Markdown記法を落とし、文中リンクはURLを行末へ、見出しは`■`/`◆`に変換。「変更点（次回リリース予定）」と自分自身のストアページへのリンクは載せない。`--check`で生成物が最新か確認、`--release [version]`でバージョン番号を投稿用.mdに書き込んでから生成。検証は [tests/offline/store-description.spec.js](tests/offline/store-description.spec.js) |

## 自動テスト
.envがあるので、それを利用してログイン・テストを行えます。
playwright, selenium, cypressどれを使っても構いません。