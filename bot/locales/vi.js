import dialogue from './dialogue/vi.js';

const vi = {
  dialogue,

  common: {
    pagination: {
      previous: 'Trước',
      next: 'Tiếp',
    },
    actions: {
      approve: 'Duyệt',
      reject: 'Từ chối',
      edit: 'Sửa',
      approved: 'Đã duyệt',
      rejected: 'Đã từ chối',
      processed: 'Đã xử lý',
      failed: 'Thất bại',
      blocked: 'Bị chặn',
      cancel: 'Hủy',
      discard: 'Bỏ qua',
      keepExisting: 'Giữ entry cũ',
      keptExisting: 'Đã giữ entry cũ',
      viewEvidence: 'Xem evidence',
      openEvidence: 'Mở evidence',
      noteHistory: 'Lịch sử · {count}',
      addToHistory: 'Ghi vào lịch sử',
      addedToHistory: 'Đã ghi vào lịch sử',
      superseded: 'Đã có thẻ mới hơn',
      approveAdd: 'Duyệt · thêm {count}',
      confirmAdd: 'Xác nhận thêm {count}',
      confirmAddCompact: 'Xác nhận · thêm {count}',
      retryRows: 'Thử lại · {count}',
      savePartial: 'Lưu tạm · {count}',
      continueScan: 'Quét tiếp',
      stopScan: 'Dừng quét',
      stopping: 'Đang dừng...',
      jumpToResult: 'Mở kết quả',
      enrichNow: 'Enrich ngay',
    },
  },

  autoCheckWelcome: {
    title: '🎨 Chào các cậu~ Artist ngồi trông channel này nhé',
    description: [
      'Cứ thả tối đa 3 screenshot trong một tin nhắn vào đây, hoặc gõ `check TênMột TênHai` / `check TênMột, TênHai`: tớ sẽ đọc tối đa 8 tên mỗi ảnh rồi đối chiếu với các list của server này nha~',
      'Gõ `roster TênMột` thì tớ tra roster của đúng một nhân vật rồi đối chiếu luôn với các list đó nhé.',
      '',
      'Mới vào kênh? Bên dưới tớ ghi rõ cách mỗi lượt check hoạt động và ý nghĩa các kết quả nhé.',
    ],
    howName: '🔍 Một lượt check diễn ra thế nào',
    howValue: [
      '1. Tớ hiện thẻ trạng thái ngay, thả reaction 🔍, rồi đọc lần lượt tối đa 3 ảnh (8 tên mỗi ảnh, tối đa 24).',
      '2. Từng tên được đối chiếu với blacklist, watchlist, whitelist và trusted.',
      '3. Tên chưa nằm trong list nào mà đủ điều kiện sẽ hiện nút **Quick Add**, để officer bấm một phát là lưu.',
    ],
    listsName: '📚 Bốn loại list',
    listsValue: [
      '⛔ **Blacklist:** người bị đánh dấu, nên cẩn thận.',
      '⚠️ **Watchlist:** đáng để mắt, chưa xác nhận.',
      '✅ **Whitelist:** đã bảo chứng, người quen đáng tin.',
      '🛡️ **Trusted:** người đáng tin đã được xác minh, không thể thêm vào list nào.',
      'Kết quả blacklist và watchlist là lời nhắc cần chú ý; whitelist và trusted giúp cậu yên tâm hơn khi nhận diện.',
    ],
    scopeName: '🌐 List global và server',
    scopeValue: [
      'Mỗi entry **blacklist** có hai phạm vi:',
      '• 🌐 **Global:** dùng chung với mọi server có tớ, nên tên bị đánh dấu ở server khác vẫn hiện ở đây.',
      '• 🔒 **Server:** chỉ hiển thị trong server này.',
      'Whitelist, watchlist và trusted luôn ở phạm vi **toàn cục**: mọi server có tớ đều thấy. Phạm vi mặc định cho entry blacklist mới ở đây chỉnh bằng `/la-setup config action:set-default-scope`.',
    ],
    cleanupName: '🧹 Mỗi ngày tớ dọn channel này một lần',
    cleanupValue: [
      'Đúng **00:00 Asia/Ho_Chi_Minh (17:00 UTC)**, tớ xóa mọi tin nhắn không ghim ở đây cho gọn.',
      'Tin đã ghim thì tớ để yên. Nếu có tin bị dọn, tớ để lại một tin nhắn thường rồi tự xóa sau 5 phút.',
    ],
    cleanupDisabledName: '🛡️ Server này tự giữ tin nhắn',
    cleanupDisabledValue: [
      'Auto-cleanup đang tắt, nên tớ chỉ xử lý lượt check và không xóa các tin nhắn thông thường.',
      'Admin có quyền Manage Server có thể bật bằng `/la-setup config action:cleanup-on`.',
    ],
    quickAddName: '⚡ Quick Add & công cụ officer',
    quickAddValue: [
      '• **Quick Add:** sau một lượt check, officer có dropdown để lưu nhanh tên chưa có trong list nào.',
      '• `/la-evidence name:<character> public:true`: đăng bằng chứng công khai (officer/senior).',
      '• `/la-roster name:<character> deep:true`: quét alt cùng Stronghold (officer/senior).',
    ],
    commandsName: '🧭 Các lệnh hữu ích',
    commandsValue: [
      '`/la-check image:<screenshot>`: kiểm tra ảnh thủ công',
      '`/la-check-mode mode:daily|analysis`: đổi chế độ đọc ảnh của riêng cậu; mặc định Daily',
      '`check <name>`: kiểm tra tên nhân vật ngay trong channel',
      '`roster <name>`: tra roster ngay trong channel; chỉ nhập một tên nhân vật',
      '`/la-roster name:<character>`: xem roster và tiến độ',
      '`/la-search name:<character>`: tìm tên gần đúng trên Bible kèm bộ lọc',
      '`/la-help`: mở hướng dẫn đầy đủ',
    ],
    footer: 'Muốn xem hướng dẫn đầy đủ tất cả lệnh? Gõ /la-help nhé~',
  },

  listNotifyWelcome: {
    title: '🔔 Thông báo list · Artist trông channel này nhé',
    description: [
      'Mỗi khi blacklist, whitelist hoặc watchlist thay đổi, tớ sẽ để một card tại đây để mọi người biết chuyện gì vừa xảy ra.',
      'Bảng này được ghim cố định; các card thay đổi nằm bên dưới và tin đã ghim luôn được bảo vệ khi dọn.',
    ],
    activityName: '📣 Những gì sẽ xuất hiện ở đây',
    activityValue: [
      '• Entry được thêm, sửa, xóa hoặc cập nhật thêm alt tìm được từ roster.',
      '• Card giữ lại lý do, raid, ilvl, CP, danh sách roster đang theo dõi và link evidence khi có.',
      '• Thay đổi từ server nào sẽ không gửi lặp lại về chính server đó.',
    ],
    scopeName: '🌐 Phạm vi thông báo',
    scopeValue: [
      'Khi **thông báo toàn cục** bật, channel này nhận thay đổi phù hợp từ các server khác.',
      'Entry nội bộ được đánh dấu `Nội bộ server`; cậu có thể tắt hoặc bật nhận thông báo bằng `notify-off` / `notify-on` trong `/la-setup config`.',
    ],
    cleanupName: '🧹 Dọn gọn mỗi 30 phút',
    cleanupValue: [
      'Server này đã bật notify cleanup. Mỗi nửa giờ tớ xóa tin không ghim, dựng lại bảng hướng dẫn và để một tin báo nhỏ tự xóa sau 5 phút.',
      'Tin đã ghim không bị đụng tới. Dùng `notify-cleanup-off` nếu muốn giữ lịch sử lâu hơn.',
    ],
    cleanupDisabledName: '🛡️ Lịch sử đang được giữ lại',
    cleanupDisabledValue: [
      'Notify cleanup đang tắt, nên các card sẽ ở nguyên cho tới khi admin dọn thủ công.',
      'Bật bằng `/la-setup config action:notify-cleanup-on` nếu muốn tớ tự dọn gọn mỗi 30 phút.',
    ],
    commandsName: '⚙️ Công cụ quản trị channel',
    commandsValue: [
      '`notify-cleanup`: dọn ngay và dựng lại bảng ghim',
      '`notify-cleanup-on` / `notify-cleanup-off`: bật hoặc tắt lịch dọn 30 phút',
      '`notify-repin`: chỉ làm mới bảng hướng dẫn, không xóa card',
      'Tất cả dùng trong `/la-setup config action:<action>` và cần quyền Manage Server.',
    ],
    footer: 'Artist · bảng hướng dẫn và mọi tin đã ghim luôn được giữ nguyên khi dọn',
  },

  help: {
    overview: {
      title: '📖 Lost Ark Check · Hướng dẫn (VI)',
      footer: 'Đổi ngôn ngữ: /la-language-switch (cố định) · /la-help lang:en (xem 1 lần)',
      intro: 'Tất cả lệnh bot dùng prefix `/la-` để Discord gom gọn vào nhóm `/la` khi gõ.',
      groups: [
        {
          name: '📡 Theo dõi server',
          lines: [
            '`/la-status`: Xem trạng thái các server Lost Ark đang theo dõi',
          ],
        },
        {
          name: '🔍 Roster & Tìm kiếm',
          lines: [
            '`/la-roster name [deep] [deep_limit]`: Tra roster, tiến độ nhân vật và đối chiếu list. `deep:true` quét thêm alt cùng Stronghold (chỉ officer/senior).',
            '`/la-search name [min_ilvl] [max_ilvl] [class]`: Tìm tên gần đúng kèm bộ lọc',
            '`/la-evidence name [public]`: Xem bằng chứng trực tiếp qua gợi ý, không cần mở từng trang list. `public:true` chỉ officer/senior.',
          ],
        },
        {
          name: '📒 Lists',
          lines: [
            '`/la-list add type name reason raid [image] [scope]`: Thêm vào blacklist/whitelist/watchlist. Scope global/server chỉ áp dụng cho blacklist. Nếu nhân vật đã có trong list, **Ghi vào lịch sử** lưu lý do và raid của cậu thành ghi chú mới của entry đó; ghi chú vào entry không phải do cậu thêm trong server này sẽ chờ approver duyệt trước.',
            '`/la-list edit name [reason] [type] [raid] [image] [scope] [additional_names]`: Sửa entry đã có. `additional_names` dùng để thêm alt thủ công khi roster bị ẩn hoặc không có guild.',
            '`/la-list add-form` · `/la-list edit-form name`: Thêm và sửa giống lệnh nhưng bằng form, tiện cho ai không quen gõ tham số: chọn list (kèm scope của blacklist) và raid trong dropdown, đính kèm ảnh. Raid tự đặt của watchlist và `additional_names` vẫn chỉ có ở lệnh.',
            '`/la-list remove name`: Xóa entry khỏi list. Ở remove, edit và edit-form, chỉ cần gõ `name` để tìm ngay trong các list.',
            '`/la-list view type [scope]`: Xem list (type: all/black/white/watch/trusted, scope: all/global/server)',
          ],
        },
        {
          name: '📦 Lists · Trust & Hàng loạt',
          lines: [
            '`/la-list trust action name [reason]`: Quản lý trusted list (thêm/gỡ, chỉ officer)',
            '`/la-list enrich name [deep_limit]`: Quét sâu Stronghold cho entry đã có và thêm alt tìm được (chỉ officer/senior, khoảng 10-15 phút).',
            '`/la-list multiadd action [file]`: Thêm hàng loạt qua file Excel mẫu (xem dropdown để biết chi tiết)',
          ],
        },
        {
          name: '🖼️ Check ảnh và text',
          lines: [
            '`/la-check image`: Trích tên từ ảnh chụp rồi đối chiếu với tất cả list',
            '`/la-check-mode mode:daily|analysis`: Lưu chế độ đọc ảnh của cậu (mặc định Daily). Bỏ mode để xem; `/la-check mode:analysis` chỉ đổi cho một ảnh.',
            '`check abcxyz` trong auto-check channel: Kiểm tra trực tiếp tên nhân vật đã gõ',
            '`roster abcxyz` trong auto-check channel: Tra roster của một tên nhân vật đã gõ',
          ],
        },
        {
          name: '⚙️ Cài đặt server',
          lines: [
            '`/la-setup config action:<action>` chạy mọi bước thiết lập (cần Manage Server):',
            '• `show`: xem toàn bộ cấu hình · `repin`: dọn tin không ghim rồi làm mới bảng Artist',
            '• `set-auto-channel channel:#x`: channel nhận screenshot + `check <tên>` · `set-notify-channel channel:#x`',
            '• `cleanup-on` / `cleanup-off`: dọn hằng ngày cho server này · `notify-on` / `notify-off`: thông báo list xuyên server',
            '• `notify-cleanup` / `notify-repin`: dọn hoặc ghim lại bảng thông báo · `notify-cleanup-on/off`: lịch dọn 30 phút',
            '• `set-language`: ngôn ngữ công khai và tin ghim · `set-default-scope scope:global/server`: scope mặc định cho `/la-list add`',
          ],
        },
        {
          name: '🌐 Cá nhân',
          lines: [
            '`/la-language-switch`: Đổi ngôn ngữ Artist dùng với cậu',
          ],
        },
      ],
      ownerGroup: {
        name: '👑 Chỉ Owner Server',
        lines: [
          '`/la-stats`: Xem thống kê bot',
          '`/la-reset`: Xóa trạng thái server đã lưu; lần kiểm tra kế tiếp bắt đầu lại và không báo online',
          '`/la-remote action [guild] [scope] [channel]`: Senior, bảng điều khiển cấu hình từ xa (view / off / defaultscope / evidencechannel / syncimages / leave)',
          '`/la-remote action:evidencechannel channel:#...`: Đặt channel lưu ảnh bằng chứng (tớ lưu lại ảnh tại đây để link Discord không bị hết hạn)',
          '`/la-remote action:syncimages`: Chuyển ảnh từ link cũ sang kho lưu giữ. Xem chi tiết trong dropdown.',
          '`/la-remote action:leave guild:<server>`: Chủ bot, rút bot khỏi một server sau khi xác nhận; dữ liệu đã lưu vẫn giữ, server chủ được bảo vệ',
          '`/la-autolist`: Officer/Senior, cài đặt tự đề xuất whitelist và blacklist cho support: bật/tắt, ngưỡng Brand / Atk / Identity, độ chênh lệch gần đạt. Thẻ chưa ai trả lời sẽ được gửi lại',
        ],
      },
    },
    dropdown: {
      placeholder: 'Chọn mục để xem chi tiết...',
      overview: {
        label: 'Danh sách lệnh',
        description: 'Quay lại trang tổng quan lệnh',
        emoji: '📋',
      },
      multiadd: {
        label: '/la-list multiadd',
        description: 'Thêm nhiều entry cùng lúc bằng file Excel mẫu',
        emoji: '📦',
      },
      syncimages: {
        label: '/la-remote syncimages',
        description: 'Chuyển ảnh cũ sang kho lưu giữ (chỉ chủ bot)',
        emoji: '🔄',
      },
    },
    sections: {
      multiadd: {
        title: '📦 /la-list multiadd · Thêm hàng loạt qua Excel',
        description: 'Thêm **tối đa 30 entry** cùng lúc vào blacklist/whitelist/watchlist bằng một file Excel, thay vì chạy `/la-list add` từng người một.',
        footer: 'Chi tiết multiadd · dùng dropdown để chuyển mục',
        fields: [
          {
            name: '📋 Cách dùng (4 bước)',
            value: [
              '**1.** `/la-list multiadd action:template` -> Bot gửi file mẫu trống',
              '**2.** Mở bằng Excel, xóa dòng ví dụ màu vàng, điền tối đa 30 dòng',
              '**3.** `/la-list multiadd action:file file:<file của cậu>` -> Bot hiện bản xem trước',
              '**4.** Bấm **Xác nhận** để chạy, hoặc **Hủy** để bỏ',
            ],
          },
          {
            name: '🗂️ Các cột trong file mẫu',
            value: [
              '**Bắt buộc:** `name`, `type`, `reason`, `raid`',
              '**Tùy chọn:** `logs`, `image`, `scope`',
              '• `type` (menu chọn): `black` / `white` / `watch`',
              '• `scope` (menu chọn): `global` / `server` (chỉ áp dụng cho blacklist)',
              '• `logs` và `image` phải là đường dẫn URL (`https://...`)',
            ],
          },
          {
            name: '🛡️ Quyền & quy trình duyệt',
            value: [
              '**Officer / Senior** -> lô chạy ngay sau khi bấm Xác nhận, có thanh tiến độ theo dõi',
              '**Member thường** -> cả lô được gửi cho **Senior qua một tin DM** (không gửi lẻ từng dòng)',
              'Senior bấm Duyệt -> lô tự chạy và tớ báo kết quả ở channel cậu đã gửi lệnh',
              'Senior bấm Từ chối -> tớ báo lại cho người gửi biết',
              'Chỉ người đã tải file lên mới bấm được Xác nhận hoặc Hủy',
            ],
          },
          {
            name: '⚖️ Giới hạn & quy tắc',
            value: [
              '• Tối đa **30 dòng** mỗi file',
              '• Dung lượng <= **1 MB**, chỉ nhận `.xlsx`',
              '• Mỗi ô tối đa **6000** ký tự',
              '• Bản xem trước hết hạn sau **5 phút**',
              '• Dùng chung quy tắc với `/la-list add`: ilvl >= 1700, bỏ qua trusted, kiểm tra trùng',
              '• Dòng lỗi vẫn hiện ở bản xem trước nhưng **không chặn** các dòng hợp lệ',
              '• Tên trùng nhau trong cùng file (không phân biệt hoa thường) sẽ bị từ chối',
            ],
          },
          {
            name: '🧩 Các trường hợp đặc biệt',
            value: [
              '• **Tên đã có trong list** -> `Đã bỏ qua` với lý do trùng sẵn có',
              '• **Tên không tồn tại** (không có roster) -> `Đã bỏ qua` vì không tìm thấy roster',
              '• **Trusted user** -> tự động `Đã bỏ qua` (trùng trực tiếp hoặc alt cùng roster)',
              '• **ilvl < 1700** -> `Đã bỏ qua` do chưa đủ ilvl tối thiểu',
              '• **Lỗi kết nối tạm thời** (mạng hoặc cơ sở dữ liệu) -> `Thất bại` kèm thông báo lỗi',
              '• **Lưu ý:** lỗi ở một dòng **không** làm dừng các dòng khác; cả lô vẫn chạy tới hết',
            ],
          },
          {
            name: '📎 Ảnh bằng chứng',
            value: 'Excel không đọc được ảnh dán trực tiếp trong ô. Cậu gửi screenshot lên Discord trước, chuột phải -> Copy Link, rồi dán URL vào cột `image`.',
          },
        ],
      },
      syncimages: {
        title: '👑 /la-remote action:syncimages · Chuyển ảnh cũ vào kho',
        description: 'Chuyển **các entry cũ** đang lưu ảnh bằng link trực tiếp sang channel kho ảnh, để link Discord không còn bị hết hạn nữa.',
        footer: 'Chỉ chủ bot · chuyển ảnh cũ an toàn',
        fields: [
          {
            name: '📌 Điều kiện trước khi chạy',
            value: [
              '**1.** Đã đặt `/la-remote action:evidencechannel channel:#...`',
              '**2.** Bot có quyền `Send Messages` + `Attach Files` trong channel đó',
              '**3.** Chạy bằng tài khoản Senior (chỉ Senior mới dùng được `/la-remote`)',
            ],
          },
          {
            name: '🔄 Cách xử lý mỗi entry (khoảng 1.2-1.5 giây/entry)',
            value: [
              '**1.** Kiểm tra xem ảnh đang dùng link Discord CDN hay link ngoài (Imgur, v.v.)',
              '**2.** Link Discord -> xin chữ ký link mới trước khi tải về',
              '       Link ngoài -> tải thẳng, không cần làm mới',
              '**3.** Tải ảnh về và đăng lại vào channel kho evidence',
              '**4.** Thay link cũ trên entry bằng tham chiếu tin nhắn trong kho',
              '**5.** Sao lưu vào MongoDB mọi ảnh trong kho chưa có bản dự phòng (tối đa 12 phút mỗi lượt; chạy lại để làm tiếp)',
            ],
          },
          {
            name: '⚠️ Lưu ý trước khi chạy',
            value: [
              '• Channel kho ảnh sẽ nhận **1 tin nhắn mới cho mỗi entry** trong vài phút',
              '• 100 entry -> chạy mất khoảng 2-3 phút và đăng 100 tin vào channel kho',
              '• Nên tắt thông báo channel kho trước, và chạy lúc vắng nếu lô lớn',
              '• Chạy lại nhiều lần vẫn an toàn: các entry đã chuyển xong sẽ tự động bỏ qua',
            ],
          },
          {
            name: '🔢 Ý nghĩa các bộ đếm kết quả',
            value: [
              '**Đã đồng bộ:** đã chuyển vào kho ảnh thành công',
              '**Link đã hỏng:** file gốc đã mất trên nguồn, không khôi phục được',
              '**Đổi trong lúc chạy:** entry vừa bị sửa hoặc chuyển từ nguồn khác trong lúc chạy',
              '**Thất bại:** lỗi tạm thời (mất quyền channel, rate limit, v.v.); thử lại sau được',
              '**Đã chép vào database:** ảnh trong kho đã có bản dự phòng trong MongoDB phòng khi tin nhắn gốc bị xóa',
              '**Để lần chạy sau:** chưa kịp tới lượt trong 12 phút; chạy lại lệnh để làm nốt',
            ],
          },
          {
            name: '🔧 Xử lý khi gặp lỗi',
            value: [
              '• `Thất bại > 0` -> xem Railway log rồi chạy lại sau',
              '• `Link đã hỏng` -> ảnh không khôi phục được nữa; cân nhắc xóa entry và thêm lại với ảnh mới',
              '• `Đổi trong lúc chạy` -> nếu có ảnh thừa đăng trong channel kho, warn log sẽ chỉ rõ vị trí',
              '• Mọi trường hợp đều **không mất dữ liệu**; entry bị bỏ qua vẫn giữ nguyên',
            ],
          },
        ],
      },
    },
  },

  listView: {
    labels: {
      allLists: 'Tất cả list',
      black: 'Blacklist',
      white: 'Whitelist',
      watch: 'Watchlist',
      trusted: 'Trusted users',
    },
    summary: {
      entries: 'entry',
      footer: 'Refresh bằng /la-list view · dùng nút bên dưới để chuyển trang',
    },
    scope: {
      local: 'Local',
      localWithGuild: 'Local: {guildName}',
    },
    meta: {
      alts: 'alt',
      more: '+{count} nữa',
    },
    navigation: {
      evidencePlaceholder: 'Xem evidence của...',
      detailsPlaceholder: 'Xem chi tiết tên trong list...',
      selectNone: 'Bỏ chọn',
      refresh: 'Làm mới',
      expired: 'Hết hạn · chạy lại /la-list view',
      noReason: 'Chưa có lý do',
      noteCount: '{count} ghi chú',
    },
    empty: {
      allTitle: 'Tất cả list đang trống',
      allDescription: 'Chưa có entry nào trong các list.',
      typedTitle: 'List {label} đang trống',
      typedDescription: 'Chưa có entry nào trong {label}.',
    },
    trusted: {
      title: 'Trusted users',
      footer: 'Không thể thêm vào bất kỳ list nào · quản lý bằng /la-list trust action:add',
      emptyTitle: 'Trusted list đang trống',
      emptyDescription: 'Chưa có trusted user nào.',
      emptyTip: 'Dùng /la-list trust action:add để đánh dấu character trusted (chỉ officer)',
    },
    evidence: {
      reason: '📝 Lý do',
      raid: '🗡️ Raid',
      list: '📒 List',
      added: '🕐 Đã thêm',
      evidence: 'Evidence',
      attached: '📎 Evidence',
      caption: 'Ảnh evidence ở ngay dưới · [Tải ảnh gốc]({url})',
      unavailable: 'Link ảnh đã hết hạn hoặc không còn mở được. Cậu tải ảnh mới lên bằng `/la-list edit` nhé.',
      legacyGone: 'Ảnh này trước đây chỉ lưu bằng link Discord ngoài kho lưu ảnh, và Discord đã không còn giữ file gốc. Cậu tải ảnh mới lên bằng `/la-list edit` nhé.',
      logs: '🔗 Logs',
      viewLogs: 'Xem logs',
      itemLevel: '📊 ilvl',
      combatPower: '⚔️ CP',
      addedBy: '👤 Người thêm',
      server: '🌍 Server',
      onlyThisCharacter: '_Mục này hiện chỉ theo dõi riêng nhân vật này._',
      noImage: 'Entry này chưa có ảnh evidence.',
    },
  },

  listForm: {
    addTitle: 'Thêm vào list',
    editTitle: 'Sửa một mục trong list',
    typeLabel: 'List',
    newTypeLabel: 'Chuyển sang list (tùy chọn)',
    typePlaceholder: 'Chọn list',
    newTypePlaceholder: 'Giữ list hiện tại',
    nameLabel: 'Tên nhân vật',
    namePlaceholder: 'vd. Mokoko',
    reasonLabel: 'Lý do',
    newReasonLabel: 'Lý do mới (tùy chọn)',
    reasonPlaceholder: 'Vì sao thêm player này?',
    newReasonPlaceholder: 'Để trống thì giữ lý do hiện tại',
    raidLabel: 'Raid',
    newRaidLabel: 'Raid mới (tùy chọn)',
    raidPlaceholder: 'Chọn raid đã xảy ra chuyện',
    newRaidPlaceholder: 'Giữ raid hiện tại',
    imageLabel: 'Ảnh bằng chứng (tùy chọn)',
    newImageLabel: 'Ảnh bằng chứng mới (tùy chọn)',
    types: {
      black: 'Blacklist',
      blackServer: 'Blacklist · chỉ server này',
      blackGlobal: 'Blacklist · mọi server',
      white: 'Whitelist',
      watch: 'Watchlist',
      blackAddHint: 'Theo scope mặc định của server',
      blackEditHint: 'Entry blacklist giữ scope; list khác theo mặc định của server',
    },
  },

  quickAdd: {
    selectPlaceholder: '⚡ Quick Add vào list · chọn tên',
    noListHit: 'Chưa có trong list nào',
  },

  remove: {
    removeFrom: '{index}. Xóa khỏi {label}',
    removeAll: '{index}. Xóa tất cả',
  },

  languageSwitch: {
    title: '🌐 Đổi ngôn ngữ Artist',
    description: 'Chọn ngôn ngữ cậu muốn tớ dùng khi trò chuyện với cậu nhé.',
    currentLine: 'Hiện tại: **{flag} {label}**',
    placeholder: '🌐 Chọn ngôn ngữ...',
    options: {
      en: 'English (mặc định)',
      vi: 'Tiếng Việt (gần gũi, tự nhiên)',
      jp: '日本語 (giọng Artist lịch sự)',
    },
    successTitle: '🌐 Đã đổi ngôn ngữ',
    successDescription: 'Từ giờ tớ sẽ nói với cậu bằng **{flag} {label}** nha~',
    unchangedTitle: '🌐 Ngôn ngữ không đổi',
    unchangedDescription: 'Cậu vẫn đang dùng **{flag} {label}** mà.',
    footer: '/la-language-switch để đổi lại bất cứ lúc nào',
  },
};

export default vi;
