import dialogue from './dialogue/jp.js';

const jp = {
  dialogue,

  common: {
    pagination: {
      previous: '前へ',
      next: '次へ',
    },
    actions: {
      approve: '承認',
      reject: '却下',
      edit: '編集',
      approved: '承認済み',
      rejected: '却下済み',
      processed: '処理済み',
      failed: '失敗',
      blocked: 'ブロック',
      cancel: 'キャンセル',
      discard: '破棄',
      keepExisting: '既存を維持',
      keptExisting: '既存を維持済み',
      viewEvidence: '証拠を見る',
      openEvidence: '証拠を開く',
      noteHistory: '履歴 · {count}',
      addToHistory: '履歴に追加',
      addedToHistory: '履歴に追加済み',
      superseded: '新しいカードを送信済み',
      approveAdd: '承認 · {count} 件追加',
      confirmAdd: '{count} 件追加を確定',
      confirmAddCompact: '確定 · {count} 件追加',
      retryRows: '再試行 · {count} 件',
      savePartial: '途中保存 · {count}',
      continueScan: 'スキャン続行',
      stopScan: 'スキャン停止',
      stopping: '停止中...',
      jumpToResult: '結果へ移動',
      enrichNow: '今すぐ Enrich',
    },
  },

  autoCheckWelcome: {
    title: '画像をこちらへどうぞ、Artist がお調べしますわ',
    lead: '1回に3枚まで。名前だけなら、こう入力してくださいませ:',
    examples: [
      '`check NameOne NameTwo`',
      '-# リストと照合しますわ',
      '`roster NameOne`',
      '-# ロスターを読んで照合しますの',
    ],
    verdictsName: '結果の見方',
    verdicts: [
      '⛔ **Blacklist** 避けましょう',
      '⚠️ **Watchlist** 気にかけて',
      '✅ **Whitelist** 信頼できます',
      '🛡️ **Trusted** 確認済み',
    ],
    cleanupName: 'お掃除',
    cleanup: '毎日 日本時間 02:00。ピン留めは残しますわ。',
    more: 'もっと見る...',
    footer: '全コマンド: /la-help',
  },

  listNotifyWelcome: {
    title: 'リストの変更はこちらに届きますわ',
    lead: '他のサーバーで Blacklist、Whitelist、Watchlist に追加、編集、削除があると、理由と画像を添えたカードをお届けしますの。',
    cleanupName: 'お掃除',
    cleanup: '30分ごと。ピン留めは残しますわ。',
    footer: '切り替えと手動のお掃除: /la-setup config',
  },

  help: {
    home: {
      title: 'LoaLogs のコマンド',
      lead: 'メニューから選ぶと、使い方をご案内しますわ。',
      footer: '言語変更: /la-language-switch',
    },
    menu: {
      placeholder: '項目を選ぶ...',
      homeBrief: '最初のページへ戻る',
    },
    groups: {
      lookup: '調べる',
      list: 'リスト',
      officer: 'Officer',
      owner: 'オーナーサーバー限定',
    },
    audience: {
      officer: 'Officer、Senior 用',
      manager: 'サーバー管理権限が必要',
      senior: 'Senior 用',
    },
    pages: {
      check: {
        brief: '画像の名前を照合',
        lead: 'パーティー画像の名前を読み取り、リストと照合しますわ。',
        lines: [
          'チェック用チャンネルに貼るか、`/la-check image`',
          '1回3枚、1枚8名まで',
          '名前だけなら `check NameOne NameTwo`',
          '`/la-check-mode` で読み取り方を変更（既定は Daily）',
        ],
        know: 'チェック用チャンネルでは、どのリストにもない名前に Quick Add メニューが付きますの。',
      },
      roster: {
        brief: 'ロスターとリスト照合',
        lead: '1名のロスターを読み、リストと照合しますわ。',
        sample: '/la-roster name:Clauseduk',
        lines: [
          'チェック用チャンネルなら `roster NameOne` だけで大丈夫',
          '`deep:true` で Stronghold の別キャラも探しますの（Officer、Senior）',
        ],
      },
      search: {
        brief: '似た名前を検索',
        lead: 'Bible で似た名前を探しますわ。',
        sample: '/la-search name:Clause min_ilvl:1700',
        lines: [
          '`min_ilvl`、`max_ilvl`、`class` で絞り込めますの',
        ],
      },
      evidence: {
        brief: '証拠画像を見る',
        lead: 'リストにいる方の証拠画像を開きますわ。',
        sample: '/la-evidence name:Clauseduk',
        lines: [
          '`public:true` でチャンネル全体に公開（Officer、Senior）',
        ],
      },
      status: {
        brief: 'サーバーの稼働状況',
        lead: '見守っている Lost Ark サーバーの状況ですわ。',
      },
      list: {
        brief: '表示、追加、編集、削除',
        lead: 'Blacklist、Whitelist、Watchlist を見たり直したりしますわ。',
        sample: '/la-list add type:black name:Clauseduk reason:... raid:...',
        lines: [
          '`view` で表示 · `remove` は名前だけ',
          '`edit` で理由、レイド、画像を変更。`additional_names` で別キャラを追加',
          '登録済みの名前は **履歴に追加** で理由を残せますの',
        ],
        know: 'サーバー限定の登録はすぐ保存。一般メンバーの Global 登録は承認待ちですわ。',
      },
      form: {
        brief: 'フォームで追加、編集',
        lead: '`add` と `edit` と同じことを、フォームでできますわ。',
        lines: [
          '`add-form` で追加 · `edit-form name` で編集',
          'リストとレイドはメニューから選び、画像もその場で添付できますの',
        ],
      },
      multiadd: {
        brief: 'Excel で追加',
        lead: '一度に30名まで追加できますわ。',
        lines: [
          '1. `action:template` でファイルを受け取る',
          '2. `name`、`type`、`reason`、`raid` を記入。`logs`、`image`、`scope` は任意',
          '3. `action:file` で送り、確認して **確定**',
          '不備のある行は飛ばし、正しい行だけ進みますの',
        ],
        know: '画像はリンクで。一般メンバーの分は Senior の承認待ちですわ。',
      },
      scope: {
        name: 'Global とサーバー',
        brief: '誰に見えるか',
        lead: '範囲が2つあるのは Blacklist だけですわ。',
        lines: [
          '🌐 **Global** わたくしのいる全サーバーに表示',
          '🔒 **Server** このサーバーだけに表示',
          'Whitelist、Watchlist、Trusted は常に Global',
        ],
        know: 'このサーバーの既定を変更: /la-setup config action:set-default-scope',
      },
      officer: {
        name: 'Officer 用',
        brief: 'Trust、別キャラ探し',
        lead: 'リストを正しく保つ2つのコマンドですわ。',
        lines: [
          '`/la-list trust` で確認済みの方を追加、削除。Trusted はどのリストにも入りませんの',
          '`/la-list enrich` で Stronghold の別キャラを追加（10分から15分）',
        ],
      },
      setup: {
        brief: 'サーバー設定',
        lead: '設定はすべて `action` で行いますわ。',
        lines: [
          '`show` 設定を表示 · `repin` お掃除して案内を再ピン留め',
          '`set-auto-channel` 画像チェック用 · `set-notify-channel` リスト通知用',
          '`cleanup-on` `cleanup-off` チェック用を毎日お掃除',
          '`notify-cleanup-on` `notify-cleanup-off` 通知用を30分ごとにお掃除',
          '`notify-cleanup` 通知用を今すぐお掃除 · `notify-repin` 案内だけ再ピン留め',
          '`notify-on` `notify-off` 他サーバーの変更を受け取る',
          '`set-language` 言語 · `set-default-scope` 既定の範囲',
        ],
      },
      remote: {
        brief: '遠隔設定',
        lead: 'Bot のいるサーバーを見たり直したりしますわ。',
        lines: [
          '`view` で表示 · `off` でリスト通知をオフ、もう一度でオン · `defaultscope` 既定の範囲',
          '`evidencechannel` 証拠画像の保管先。リンク切れを防ぎますの',
          '`syncimages` で古い画像を保管先へ移動',
          '`leave` でサーバーから退出。データは残りますわ（Bot オーナー限定）',
        ],
      },
      syncimages: {
        brief: '古い画像を保管庫へ',
        lead: 'リンクのままの画像を、切れる前に保管チャンネルへ移しますわ。',
        lines: [
          '先に `evidencechannel` で保管先を設定',
          '画像1枚が1通になり、100枚で2分から3分',
          '何度実行しても大丈夫、済んだ画像は飛ばしますの',
        ],
        know: '1回は最大12分。残りはもう一度どうぞ。',
      },
      autolist: {
        brief: 'サポートの自動提案',
        lead: 'ログをもとに、サポートの Whitelist と Blacklist を提案しますわ。',
        lines: [
          'リストごとにオン、オフ',
          'Brand、Atk、Identity のしきい値を設定',
        ],
        know: '返事のないカードはもう一度送りますの。',
      },
      stats: {
        brief: '統計、状況の消去',
        lead: 'Bot を見守る2つのコマンドですわ。',
        lines: [
          '`/la-stats` で統計を表示',
          '`/la-reset` で保存したサーバー状況を消去。次の確認は最初からで、オンライン通知は出しませんの',
        ],
      },
    },
  },

  listView: {
    labels: {
      allLists: 'すべてのリスト',
      black: 'Blacklist',
      white: 'Whitelist',
      watch: 'Watchlist',
      trusted: 'Trusted ユーザー',
    },
    summary: {
      entries: '件',
      footer: '/la-list view で更新 · 下のボタンでページ移動',
    },
    scope: {
      local: 'サーバー内',
      localWithGuild: 'サーバー内: {guildName}',
    },
    meta: {
      alts: '別キャラ',
      more: '+{count}名',
    },
    navigation: {
      evidencePlaceholder: '証拠画像を見る...',
      detailsPlaceholder: '登録名の詳細を見る...',
      selectNone: '選択を解除',
      refresh: '更新',
      expired: '期限切れ · /la-list view を再実行',
      noReason: '理由なし',
      noteCount: 'メモ {count}件',
    },
    empty: {
      allTitle: 'すべてのリストは空ですわ',
      allDescription: 'まだどのリストにも項目がありませんの。',
      typedTitle: '{label} は空ですわ',
      typedDescription: '{label} にはまだ項目がありませんの。',
    },
    trusted: {
      title: 'Trusted ユーザー',
      footer: 'どのリストにも追加できません · 管理は /la-list trust action:add で',
      emptyTitle: 'Trusted リストは空ですわ',
      emptyDescription: 'Trusted ユーザーはまだ登録されておりませんの。',
      emptyTip: '/la-list trust action:add でキャラクターを Trusted に登録できます（Officer 限定）',
    },
    evidence: {
      reason: '📝 理由',
      raid: '🗡️ レイド',
      list: '📒 リスト',
      added: '🕐 追加日時',
      evidence: '証拠',
      attached: '📎 証拠画像',
      caption: 'スクリーンショットは下にありますわ · [元画像をダウンロード]({url})',
      unavailable: '画像リンクの期限が切れたか、表示できなくなっておりますの。`/la-list edit` で新しい画像を付け直してくださいませ。',
      legacyGone: 'この画像は証拠保管庫のない頃の Discord リンクだけで保存されており、Discord 側の元ファイルも残っておりませんの。`/la-list edit` で画像を付け直してくださいませ。',
      logs: '🔗 ログ',
      viewLogs: 'ログを見る',
      itemLevel: '📊 ilvl',
      combatPower: '⚔️ CP',
      addedBy: '👤 追加者',
      server: '🌍 サーバー',
      onlyThisCharacter: '_この項目では現在このキャラクターだけを追跡しておりますわ。_',
      noImage: 'この項目には証拠画像がありませんの。',
    },
  },

  listForm: {
    addTitle: 'リストに追加',
    editTitle: 'リストの項目を編集',
    typeLabel: 'リスト',
    newTypeLabel: '移動先のリスト (任意)',
    typePlaceholder: 'リストを選択',
    newTypePlaceholder: '今のリストのまま',
    nameLabel: 'キャラクター名',
    namePlaceholder: '例: Mokoko',
    reasonLabel: '理由',
    newReasonLabel: '新しい理由 (任意)',
    reasonPlaceholder: 'このプレイヤーを追加する理由',
    newReasonPlaceholder: '空欄なら今の理由のまま',
    raidLabel: 'レイド',
    newRaidLabel: '新しいレイド (任意)',
    raidPlaceholder: '出来事のあったレイドを選択',
    newRaidPlaceholder: '今のレイドのまま',
    imageLabel: '証拠スクリーンショット (任意)',
    newImageLabel: '新しい証拠スクリーンショット (任意)',
    types: {
      black: 'Blacklist',
      blackServer: 'Blacklist · このサーバーのみ',
      blackGlobal: 'Blacklist · 全サーバー',
      white: 'Whitelist',
      watch: 'Watchlist',
      blackAddHint: 'サーバーの既定範囲を使用',
      blackEditHint: 'Blacklist の項目は今の範囲を保ち、他はサーバー既定になりますわ',
    },
  },

  quickAdd: {
    selectPlaceholder: '⚡ クイック追加 · 名前を選択',
    noListHit: 'どのリストにもいません',
  },

  remove: {
    removeFrom: '{index}. {label} から削除',
    removeAll: '{index}. すべて削除',
  },

  languageSwitch: {
    title: '🌐 Artist の言語を変更',
    description: 'わたくしに使ってほしい言語を選んでくださいませ。これからのお返事はその言語でお届けしますわ。',
    currentLine: '現在: **{flag} {label}**',
    placeholder: '🌐 言語を選んでくださいませ...',
    options: {
      en: 'English (既定)',
      vi: 'Tiếng Việt (やわらかな口調)',
      jp: '日本語 (丁寧な Artist 口調)',
    },
    successTitle: '🌐 言語を変更しました',
    successDescription: 'これからわたくしは **{flag} {label}** でお話しますわ。',
    unchangedTitle: '🌐 言語は変わっていません',
    unchangedDescription: 'もう **{flag} {label}** を使っていますわ。',
    footer: 'いつでも /la-language-switch で変更できます',
  },
};

export default jp;
