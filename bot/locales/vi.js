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
    title: 'Thả ảnh vào đây, Artist soi giúp nhé',
    lead: 'Tối đa 3 ảnh chụp party mỗi tin, hoặc nhắn:',
    examples: [
      '`check TênMột TênHai`',
      '-# soi các tên này trong list',
      '`roster TênMột`',
      '-# tra roster rồi soi luôn',
    ],
    verdictsName: 'Đọc kết quả',
    verdicts: [
      '⛔ **Blacklist** nên tránh',
      '⚠️ **Watchlist** cần để ý',
      '✅ **Whitelist** tin được',
      '🛡️ **Trusted** đã xác minh',
    ],
    cleanupName: 'Dọn kênh',
    cleanup: '00:00 (giờ VN) mỗi ngày, tin ghim thì giữ.',
    more: 'Xem thêm...',
    footer: 'Mọi lệnh: /la-help',
  },

  listNotifyWelcome: {
    title: 'Thay đổi của các list hiện ở đây',
    lead: 'Server khác thêm, sửa hay gỡ ai trong blacklist, whitelist, watchlist thì ở đây có một thẻ, kèm lý do và ảnh nếu có.',
    cleanupName: 'Dọn kênh',
    cleanup: 'Mỗi 30 phút, tin ghim thì giữ.',
    footer: 'Bật tắt và dọn tay: /la-setup config',
  },

  help: {
    home: {
      title: 'Lệnh của LoaLogs',
      lead: 'Chọn một mục ở menu để xem cách dùng.',
      footer: 'Đổi ngôn ngữ: /la-language-switch',
    },
    menu: {
      placeholder: 'Chọn mục...',
      homeBrief: 'Về trang đầu',
    },
    groups: {
      lookup: 'Tra cứu',
      list: 'List',
      officer: 'Officer',
      owner: 'Chỉ ở server chủ',
    },
    audience: {
      officer: 'Dành cho Officer, Senior',
      manager: 'Cần quyền Manage Server',
      senior: 'Dành cho Senior',
    },
    pages: {
      check: {
        brief: 'soi tên trong ảnh',
        lead: 'Đọc tên trong ảnh chụp party rồi so với các list.',
        lines: [
          'Thả ảnh vào kênh soi, hoặc `/la-check image`',
          'Mỗi tin 3 ảnh, mỗi ảnh đọc 8 tên',
          'Chỉ có tên thì nhắn `check TênMột TênHai`',
          '`/la-check-mode` đổi cách đọc ảnh, mặc định Daily',
        ],
        know: 'Trong kênh soi, tên chưa có trong list nào thì có menu Quick Add để lưu nhanh.',
      },
      roster: {
        brief: 'tra roster và list',
        lead: 'Tra roster một nhân vật rồi so với các list.',
        sample: '/la-roster name:Clauseduk',
        lines: [
          'Trong kênh soi, nhắn `roster TênMột` là đủ',
          '`deep:true` quét thêm alt cùng Stronghold (Officer, Senior)',
        ],
      },
      search: {
        brief: 'tìm tên gần đúng',
        lead: 'Tìm tên gần đúng trên Bible.',
        sample: '/la-search name:Clause min_ilvl:1700',
        lines: [
          'Lọc thêm bằng `min_ilvl`, `max_ilvl`, `class`',
        ],
      },
      evidence: {
        brief: 'xem bằng chứng',
        lead: 'Mở ảnh bằng chứng của một người trong list.',
        sample: '/la-evidence name:Clauseduk',
        lines: [
          '`public:true` đăng cho cả kênh thấy (Officer, Senior)',
        ],
      },
      status: {
        brief: 'server có đang mở không',
        lead: 'Trạng thái các server Lost Ark đang theo dõi.',
      },
      list: {
        brief: 'xem, thêm, sửa, xóa',
        lead: 'Xem và sửa blacklist, whitelist, watchlist.',
        sample: '/la-list add type:black name:Clauseduk reason:... raid:...',
        lines: [
          '`view` xem list · `remove` chỉ cần tên',
          '`edit` sửa lý do, raid, ảnh; thêm alt bằng `additional_names`',
          'Tên đã có trong list: chọn **Ghi vào lịch sử** để thêm lý do mới',
        ],
        know: 'Entry của riêng server được ghi ngay. Entry global của thành viên thường thì chờ duyệt.',
      },
      form: {
        brief: 'thêm, sửa bằng form',
        lead: 'Giống `add` và `edit`, nhưng điền form thay vì gõ tham số.',
        lines: [
          '`add-form` thêm mới · `edit-form name` sửa',
          'Chọn list và raid bằng menu, gắn ảnh ngay trong form',
        ],
      },
      multiadd: {
        brief: 'thêm bằng Excel',
        lead: 'Thêm tối đa 30 người một lần.',
        lines: [
          '1. `action:template` lấy file mẫu',
          '2. Điền `name`, `type`, `reason`, `raid`; thêm `logs`, `image`, `scope` nếu có',
          '3. `action:file` gửi lại, xem trước rồi bấm **Xác nhận**',
          'Dòng lỗi bị bỏ qua, dòng đúng vẫn chạy',
        ],
        know: 'Ảnh phải là link. Thành viên thường thì cả lô chờ Senior duyệt.',
      },
      scope: {
        name: 'Global và server',
        brief: 'ai thấy entry nào',
        lead: 'Chỉ blacklist có hai phạm vi.',
        lines: [
          '🌐 **Global** mọi server có tớ đều thấy',
          '🔒 **Server** chỉ server này thấy',
          'Whitelist, watchlist, trusted luôn là global',
        ],
        know: 'Đổi mặc định của server: /la-setup config action:set-default-scope',
      },
      officer: {
        name: 'Cho officer',
        brief: 'trust, quét alt',
        lead: 'Hai lệnh giữ list cho đúng.',
        lines: [
          '`/la-list trust` thêm, gỡ người đã xác minh; trusted thì không vào list nào được',
          '`/la-list enrich` quét Stronghold để thêm alt, mất 10 đến 15 phút',
        ],
      },
      setup: {
        brief: 'cài đặt server',
        lead: 'Mọi cài đặt nằm trong `action`.',
        lines: [
          '`show` xem cấu hình · `repin` dọn kênh rồi ghim lại bảng',
          '`set-auto-channel` kênh soi ảnh · `set-notify-channel` kênh báo list',
          '`cleanup-on` `cleanup-off` dọn kênh soi mỗi ngày',
          '`notify-cleanup-on` `notify-cleanup-off` dọn kênh báo mỗi 30 phút',
          '`notify-cleanup` dọn kênh báo ngay · `notify-repin` chỉ ghim lại bảng đó',
          '`notify-on` `notify-off` nhận thay đổi từ server khác',
          '`set-language` ngôn ngữ · `set-default-scope` phạm vi mặc định',
        ],
      },
      remote: {
        brief: 'cấu hình từ xa',
        lead: 'Xem và chỉnh các server có bot.',
        lines: [
          '`view` xem · `off` tắt hoặc bật lại báo list · `defaultscope` phạm vi mặc định',
          '`evidencechannel` kênh giữ ảnh bằng chứng, để link khỏi hết hạn',
          '`syncimages` chuyển ảnh cũ vào kênh đó',
          '`leave` rút bot khỏi một server, dữ liệu vẫn giữ (chỉ chủ bot)',
        ],
      },
      syncimages: {
        brief: 'chuyển ảnh cũ vào kho',
        lead: 'Chuyển ảnh còn là link sang kênh kho, để link khỏi hết hạn.',
        lines: [
          'Đặt kho trước bằng `evidencechannel`',
          'Mỗi ảnh thành một tin trong kho, 100 ảnh mất 2 đến 3 phút',
          'Chạy lại lúc nào cũng được, ảnh đã chuyển thì bỏ qua',
        ],
        know: 'Mỗi lượt tối đa 12 phút, chưa xong thì chạy tiếp.',
      },
      autolist: {
        brief: 'tự đề xuất support',
        lead: 'Tự đề xuất whitelist và blacklist cho support theo log.',
        lines: [
          'Bật tắt riêng từng list',
          'Đặt ngưỡng Brand, Atk, Identity',
        ],
        know: 'Thẻ chưa ai trả lời sẽ được gửi lại.',
      },
      stats: {
        brief: 'thống kê, đặt lại trạng thái',
        lead: 'Hai lệnh trông nom bot.',
        lines: [
          '`/la-stats` xem thống kê',
          '`/la-reset` xóa trạng thái server đã lưu; lần kiểm tra sau bắt đầu lại và không báo online',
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
