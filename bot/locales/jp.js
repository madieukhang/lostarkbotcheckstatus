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
      approved: '承認済み',
      rejected: '却下済み',
      processed: '処理済み',
      failed: '失敗',
      blocked: 'ブロック',
      cancel: 'キャンセル',
      discard: '破棄',
      keepExisting: '既存を維持',
      keptExisting: '既存を維持済み',
      viewEvidence: 'evidence を見る',
      openEvidence: 'evidence を開く',
      noteHistory: '履歴 · {count}',
      addToHistory: '履歴に追加',
      addedToHistory: '履歴に追加済み',
      approveAdd: '承認 · {count} 件追加',
      confirmAdd: '{count} 件追加を確定',
      confirmAddCompact: '確定 · {count} 件追加',
      savePartial: '途中保存 · {count}',
      continueScan: 'scan 続行',
      stopScan: 'scan 停止',
      stopping: '停止中...',
      jumpToResult: '結果へ移動',
      enrichNow: '今すぐ enrich',
    },
  },

  autoCheckWelcome: {
    title: '🎨 皆さん、こんにちは～ この channel は Artist が見ておりますわ',
    description: [
      '1回の送信に最大3枚のスクリーンショットを貼るか、`check NameOne NameTwo` / `check NameOne, NameTwo` と入力してくださいませ - 画像1枚につき最大8名のキャラクター名を読み取り、このサーバーのリストと照合いたしますわ。',
      '`roster NameOne` と入力してくだされば、1名のロスターを表示して同じリストと照合いたしますの。',
      '',
      '初めての方は、下の項目でチェックの流れと結果の見方をご確認くださいませ。',
    ],
    howName: '🔍 チェックの流れ',
    howValue: [
      '1. すぐに状況カードと 🔍 リアクションを出し、最大3枚の画像を順番に読み取りますわ（1枚8名、合計24名まで）。',
      '2. それぞれの名前を Blacklist、Watchlist、Whitelist、Trusted と照合いたしますの。',
      '3. リスト未登録で対象になる名前には **Quick Add** が表示され、Officer がすぐ登録できますわ。',
    ],
    listsName: '📚 4つのリスト',
    listsValue: [
      '⛔ **Blacklist** - 要注意のプレイヤーですわ。',
      '⚠️ **Watchlist** - 未確定ですが気にかけておきたい方ですの。',
      '✅ **Whitelist** - 信頼できる既知の方ですわ。',
      '🛡️ **Trusted** - 確認済みの信頼リストで、どのリストにも追加できませんの。',
      'Blacklist と Watchlist はご注意の合図、Whitelist と Trusted は安心の目印として表示されますわ。',
    ],
    scopeName: '🌐 全体とサーバー別のリスト',
    scopeValue: [
      '**Blacklist** の登録には2つの範囲がありますわ:',
      '• 🌐 **Global** - わたくしを使う全サーバーで共有され、他サーバーでの登録もここに表示されますの。',
      '• 🔒 **Server** - このサーバー内だけで見えますわ。',
      'Whitelist、Watchlist、Trusted は常に **全体共有** ですの。新規 Blacklist の既定範囲は `/la-setup config action:set-default-scope` で設定できますわ。',
    ],
    cleanupName: '🧹 このチャンネルは毎日わたくしが片付けますわ',
    cleanupValue: [
      '毎日 **00:00 Asia/Ho_Chi_Minh (日本時間 02:00)** に、ピン留め以外のメッセージをわたくしが削除いたしますの。',
      'ピン留めはそのまま残りますわ。削除した時は通常の案内を1件だけ残し、5分後に自動で消しますの。',
    ],
    cleanupDisabledName: '🛡️ このサーバーのメッセージはそのまま残しますわ',
    cleanupDisabledValue: [
      '自動お掃除は無効ですの。チェック依頼だけを処理し、普段のメッセージは削除いたしませんわ。',
      'サーバー管理権限のある管理者様は `/la-setup config action:cleanup-on` で有効にできますの。',
    ],
    quickAddName: '⚡ Quick Add と Officer 用ツール',
    quickAddValue: [
      '• **Quick Add** - チェック後、Officer はドロップダウンから未登録の名前をリストへ追加できますわ。',
      '• `/la-evidence name:<character> public:true` - 証拠を公開投稿しますの (Officer / Senior)。',
      '• `/la-roster name:<character> deep:true` - Stronghold で同アカウントの別キャラを探しますわ (Officer / Senior)。',
    ],
    commandsName: '🧭 便利なコマンド',
    commandsValue: [
      '`/la-check image:<screenshot>` - 手動で画像をチェック',
      '`/la-check-mode mode:daily|analysis` - ご自身の画像モードを変更（既定は Daily）',
      '`check <name>` - このチャンネルでキャラクター名を直接チェック',
      '`roster <name>` - このチャンネルでロスターを表示（キャラクター名は1つだけ）',
      '`/la-roster name:<character>` - ロスターと進行度を確認',
      '`/la-search name:<character>` - Bible で近い名前と条件検索',
      '`/la-help` - 全コマンドのご案内を開く',
    ],
    footer: 'すべてのコマンド案内を見る時は /la-help をどうぞ～',
  },

  listNotifyWelcome: {
    title: '🔔 List 通知 · この channel は Artist が見ておりますわ',
    description: [
      'Blacklist、Whitelist、Watchlist が変わるたび、何が起きたか分かるカードをここへお届けいたしますの。',
      'この案内が固定の目印ですわ。変更カードはその下に並び、整理中もピン留めメッセージはすべて守られますの。',
    ],
    activityName: '📣 ここへ届く内容',
    activityValue: [
      '• 項目の追加、編集、削除、または見つかった別キャラの追記。',
      '• 理由、レイド、ilvl、戦闘力、追跡中キャラクター、証拠画像リンクがある時は一緒に表示しますわ。',
      '• 変更を行った元のサーバーへ同じ通知を送り戻すことはありませんの。',
    ],
    scopeName: '🌐 通知の範囲',
    scopeValue: [
      '**全体通知** がオンの時は、他サーバーからの該当する変更も届きますわ。',
      'このサーバーだけの項目には `サーバー内` タグが付きますの。`/la-setup config` の `notify-off` / `notify-on` で受信を切り替えられますわ。',
    ],
    cleanupName: '🧹 30分ごとに整理しますわ',
    cleanupValue: [
      'このサーバーは通知の自動お掃除がオンですの。30分ごとにピン留め以外のメッセージを片付け、この案内を出し直して5分だけお知らせを残しますわ。',
      'ピン留めには触れませんの。履歴を長く残したい時は `notify-cleanup-off` をお使いくださいませ。',
    ],
    cleanupDisabledName: '🛡️ 履歴をそのまま残しますわ',
    cleanupDisabledValue: [
      '自動お掃除はオフですので、管理者様が手動で片付けるまで変更カードはそのまま残りますの。',
      '30分ごとにわたくしへ整理させたい時は `/la-setup config action:notify-cleanup-on` をオンにしてくださいませ。',
    ],
    commandsName: '⚙️ チャンネル管理',
    commandsValue: [
      '`notify-cleanup` - 今すぐ片付けてピン留め案内を出し直す',
      '`notify-cleanup-on` / `notify-cleanup-off` - 30分ごとのお掃除をオンまたはオフにする',
      '`notify-repin` - カードを消さずに案内だけ更新する',
      '各操作は `/la-setup config action:<action>` で使い、サーバー管理権限が必要ですの。',
    ],
    footer: 'Artist · この案内とすべてのピン留めはお掃除中も守られますの',
  },

  help: {
    overview: {
      title: '📖 Lost Ark Check - Help (JP)',
      footer: '言語変更: /la-language-switch (保存) - /la-help lang:en (一度だけ)',
      intro: 'すべての bot コマンドは `/la-` prefix を使うので、Discord の autocomplete では `/la` の下にまとまります。',
      groups: [
        {
          name: '📡 サーバー監視',
          lines: [
            '`/la-status` - 監視中の Lost Ark サーバー状態を見る',
          ],
        },
        {
          name: '🔍 Roster & 検索',
          lines: [
            '`/la-roster name [deep] [deep_limit]` - roster + progression + list check。`deep:true` は Stronghold alt scan (officer/senior のみ)。',
            '`/la-search name [min_ilvl] [max_ilvl] [class]` - filter 付きで似た名前を検索',
            '`/la-evidence name [public]` - ページ送りなしで候補から直接証拠を表示しますわ。`public:true` は Officer / Senior 限定ですの。',
          ],
        },
        {
          name: '📒 リスト管理',
          lines: [
            '`/la-list add type name reason raid [image] [scope]` - Blacklist / Whitelist / Watchlist に追加しますわ。Scope の global / server は Blacklist 専用ですの。すでに登録済みの場合は、**履歴に追加** で理由とレイドを新しいメモとして残せますわ（他の方が登録した項目へのメモは承認が必要ですの）。',
            '`/la-list edit name [reason] [type] [raid] [image] [scope] [additional_names]` - 既存項目を編集しますわ。`additional_names` は非公開ロスターやギルド未所属時に手動で別キャラを追加する用ですの。',
            '`/la-list add-form` · `/la-list edit-form name` - 入力欄を打たずにフォームで追加と編集ができますわ。リスト（Blacklist の範囲込み）とレイドをドロップダウンから選び、画像も添えられますの。Watchlist の自由なレイド名と `additional_names` はコマンド専用ですわ。',
            '`/la-list remove name` - リストから項目を削除しますわ。Remove・Edit・Edit-form では `name` を打つと候補を探せますの',
            '`/la-list view type [scope]` - リストを表示しますわ (type: all/black/white/watch/trusted, scope: all/global/server)',
          ],
        },
        {
          name: '📦 リスト · Trust と一括追加',
          lines: [
            '`/la-list trust action name [reason]` - Trusted リスト管理（追加・削除、Officer のみ）',
            '`/la-list enrich name [deep_limit]` - 既存項目の Stronghold を詳しく調べ、見つかった別キャラを追加しますわ（Officer / Senior のみ、約10-15分）。',
            '`/la-list multiadd action [file]` - Excel テンプレートでまとめて追加しますわ（詳しくはドロップダウンへ）',
          ],
        },
        {
          name: '🖼️ Screenshot & Text Check',
          lines: [
            '`/la-check image` - スクリーンショットから名前を抽出し、すべての list と照合',
            '`/la-check-mode mode:daily|analysis` - 自分のモードを保存（既定は Daily）。省略で確認、`/la-check mode:analysis` は1枚だけ変更。',
            '設定済み auto-check channel の `check abcxyz` - 入力した character 名を直接照合',
            '設定済み auto-check channel の `roster abcxyz` - 入力した character 名1つの roster を確認',
          ],
        },
        {
          name: '⚙️ サーバー設定',
          lines: [
            '`/la-setup config action:<action>` で全 setup を実行 (Manage Server 必要):',
            '• `show` - 全 config を表示 · `repin` - pin 以外を整理して Artist guide を更新',
            '• `set-auto-channel channel:#x` - screenshot + `check <name>` 用 channel · `set-notify-channel channel:#x`',
            '• `cleanup-on` / `cleanup-off` - この server の毎日 cleanup · `notify-on` / `notify-off` - server 間 list 通知',
            '• `notify-cleanup` / `notify-repin` - 通知を掃除または再 pin · `notify-cleanup-on/off` - 30分 schedule',
            '• `set-language` - public + pin の言語 · `set-default-scope scope:global/server` - /la-list add の既定 scope',
          ],
        },
        {
          name: '🌐 個人設定',
          lines: [
            '`/la-language-switch` - Artist の表示言語を切り替え',
          ],
        },
      ],
      ownerGroup: {
        name: '👑 Owner Server のみ',
        lines: [
          '`/la-stats` - bot 統計を見る',
          '`/la-reset` - 保存済みのサーバー状態を消去 (次回のチェックは最初からやり直し、オンライン通知は出しません)',
          '`/la-remote action [guild] [scope] [channel]` - Senior: remote config dashboard (view / off / defaultscope / evidencechannel / syncimages / leave)',
          '`/la-remote action:evidencechannel channel:#...` - 証拠画像の保管チャンネルを設定（リンク切れを防ぐためここに画像を保存しますの）',
          '`/la-remote action:syncimages` - 古い直接リンクの画像を証拠保管庫へ移しますの。詳細はドロップダウンへ。',
          '`/la-remote action:leave guild:<server>` - Bot owner: 確認のあとサーバーから bot を退出。保存データは残り、owner サーバーは保護',
          '`/la-whitelist-sup-auto` - Officer/Senior: サポート自動ホワイトリスト提案のオン/オフと Brand / Atk / Identity のしきい値',
        ],
      },
    },
    dropdown: {
      placeholder: '詳細を見たい項目を選んでくださいませ...',
      overview: {
        label: 'コマンド一覧',
        description: 'コマンド一覧へ戻る',
        emoji: '📋',
      },
      multiadd: {
        label: '/la-list multiadd',
        description: 'Excel テンプレートで複数項目をまとめて追加',
        emoji: '📦',
      },
      syncimages: {
        label: '/la-remote syncimages',
        description: '古い画像を保管庫へ移行（オーナー専用）',
        emoji: '🔄',
      },
    },
    sections: {
      multiadd: {
        title: '📦 /la-list multiadd - Excel でまとめて追加',
        description: '1つの Excel ファイルで Blacklist / Whitelist / Watchlist に **最大30件** を一度に追加できますわ。`/la-list add` を1件ずつ打つ手間が省けますの。',
        footer: '一括追加の詳細 - ドロップダウンで項目を切り替えられますわ',
        fields: [
          {
            name: '📋 使い方（4ステップ）',
            value: [
              '**1.** `/la-list multiadd action:template` -> 空のテンプレートファイルが届きますわ',
              '**2.** Excel で開き、黄色い例行を消してから最大30行を入力してくださいませ',
              '**3.** `/la-list multiadd action:file file:<ファイル>` -> プレビューが表示されますわ',
              '**4.** **Confirm** で実行、**Cancel** で中止できますの',
            ],
          },
          {
            name: '🗂️ テンプレートの列',
            value: [
              '**必須:** `name`, `type`, `reason`, `raid`',
              '**任意:** `logs`, `image`, `scope`',
              '- `type` (プルダウン): `black` / `white` / `watch`',
              '- `scope` (プルダウン): `global` / `server` - Blacklist のみ',
              '- `logs` と `image` は URL (`https://...`) でご入力くださいませ',
            ],
          },
          {
            name: '🛡️ 権限と承認の流れ',
            value: [
              '**Officer / Senior** -> Confirm 後すぐに処理が始まり、進捗も更新されますわ',
              '**一般メンバー** -> **Senior 宛てに1通の DM** でまとめて届きますわ（1行ずつ連投はいたしませんの）',
              'Senior が承認 -> 一括追加を実行し、送信元チャンネルへお知らせしますわ',
              'Senior が却下 -> 送信元チャンネルへ却下をお知らせしますの',
              'Confirm / Cancel を押せるのはファイルを送ったご本人だけですわ',
            ],
          },
          {
            name: '⚖️ 制限とルール',
            value: [
              '- 1ファイル最大 **30行** まで',
              '- ファイル容量 <= **1 MB**、`.xlsx` 形式のみ',
              '- 各セル **6000** 文字まで',
              '- プレビューは **5分** で期限切れになりますわ',
              '- `/la-list add` と同じルール（ilvl >= 1700、Trusted 除外、重複チェック）が適用されますの',
              '- 不備のある行もプレビューに表示されますが、正しい行の妨げにはなりませんわ',
              '- 同じファイル内の重複名（大文字・小文字区別なし）は除外されますの',
            ],
          },
          {
            name: '🧩 例外ケースの扱い',
            value: [
              '- **すでに登録済みの名前** -> 重複のため `Skipped` になりますわ',
              '- **存在しない名前**（ロスターなし）-> 見つからないため `Skipped` になりますの',
              '- **Trusted ユーザー** -> 自動で `Skipped` になりますわ（本人・同ロスター別キャラとも）',
              '- **ilvl < 1700** -> 最低基準未満のため `Skipped` になりますの',
              '- **一時的な通信エラー**（回線やデータベース）-> エラー内容付きで `Failed` になりますわ',
              '- **大切:** 1行が失敗しても他の行は止まらず、最後まで処理を進めますの',
            ],
          },
          {
            name: '📎 証拠スクリーンショット',
            value: 'Excel はシート内に埋め込んだ画像を直接読めませんの。先にスクリーンショットを Discord へ貼り、右クリック -> リンクをコピーしてから URL を `image` 列に貼ってくださいませ。',
          },
        ],
      },
      syncimages: {
        title: '👑 /la-remote action:syncimages - 古い画像を保管庫へ移行',
        description: '直接リンクのまま保存されている **古いリスト項目** の証拠画像を保管チャンネルへ移し、Discord リンクの期限切れを防ぎますわ。',
        footer: 'オーナー専用 - 安全な画像移行',
        fields: [
          {
            name: '📌 実行前の条件',
            value: [
              '**1.** `/la-remote action:evidencechannel channel:#...` が設定済みであること',
              '**2.** Bot がそのチャンネルでメッセージ送信とファイル添付の権限を持っていること',
              '**3.** Senior アカウントで実行すること（`/la-remote` は Senior 専用ですわ）',
            ],
          },
          {
            name: '🔄 1件ごとの処理の流れ（約1.2-1.5秒）',
            value: [
              '**1.** 保存されているリンクが Discord CDN か外部サイト（Imgur 等）かを判定しますの',
              '**2.** Discord リンク -> ダウンロード前に有効な署名付きリンクを再取得',
              '       外部リンク -> 更新なしでそのままダウンロード',
              '**3.** 画像を取得して証拠保管チャンネルへ投稿しますわ',
              '**4.** 項目の古いリンクを、保管チャンネルのメッセージ参照へ差し替えますの',
              '**5.** まだデータベースに控えのない保管画像を MongoDB へ複製しますわ（1回最大12分、続きは再実行してくださいませ）',
            ],
          },
          {
            name: '⚠️ 実行前のご注意',
            value: [
              '- 数分の間に、証拠保管チャンネルへ **1件につき1メッセージ** が投稿されますの',
              '- 100件の場合、所要時間は約2-3分で100件のメッセージが並びますわ',
              '- 件数が多い時は保管チャンネルの通知をミュートし、人の少ない時間帯がおすすめですの',
              '- 何度再実行しても安全ですわ。すでに移行済みの項目は自動でスキップしますの',
            ],
          },
          {
            name: '🔢 結果カウンターの見方',
            value: [
              '**同期済み** - 保管チャンネルへの移行と参照の差し替えが完了',
              '**無効 URL** - 元のファイルが消えていて復元できませんでしたの',
              '**同期中に変更** - 実行中に別の場所から編集または移行されたためスキップ',
              '**失敗** - 一時的な通信や権限エラー（あとから再試行できますわ）',
              '**データベースへ複製** - 保管メッセージが消えても戻せるよう MongoDB にも控えを保存済み',
              '**次回に残り** - 12分以内に順番が回らなかった分ですの（もう一度実行してくださいませ）',
            ],
          },
          {
            name: '🔧 トラブル時の対処',
            value: [
              '- `失敗 > 0` -> Railway のログをご確認のうえ、あとでもう一度お試しくださいませ',
              '- `無効 URL` -> 元画像を復元できませんので、項目を削除して新しい画像で登録し直すのが確実ですわ',
              '- `同期中に変更` -> 保管チャンネルに重複投稿が残った場合は警告ログに場所が出ますの',
              '- どの状態でも **データは失われませんわ**。スキップされた項目はそのまま残りますの',
            ],
          },
        ],
      },
    },
  },

  listView: {
    labels: {
      allLists: 'すべての list',
      black: 'Blacklist',
      white: 'Whitelist',
      watch: 'Watchlist',
      trusted: 'Trusted users',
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
      allTitle: 'すべての list は空です',
      allDescription: 'まだどの list にも entry がありません。',
      typedTitle: '{label} は空です',
      typedDescription: '{label} にはまだ entry がありません。',
    },
    trusted: {
      title: 'Trusted users',
      footer: 'どの list にも追加できません · 管理は /la-list trust action:add で',
      emptyTitle: 'Trusted list は空です',
      emptyDescription: 'trusted user はまだいません。',
      emptyTip: '/la-list trust action:add で character を trusted にできます (officer only)',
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
    placeholder: '🌐 言語を選んでください...',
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
