import dialogue from './dialogue/en.js';

const en = {
  dialogue,

  common: {
    pagination: {
      previous: 'Previous',
      next: 'Next',
    },
    actions: {
      approve: 'Approve',
      reject: 'Reject',
      edit: 'Edit',
      approved: 'Approved',
      rejected: 'Rejected',
      processed: 'Processed',
      failed: 'Failed',
      blocked: 'Blocked',
      cancel: 'Cancel',
      discard: 'Discard',
      keepExisting: 'Keep Existing',
      keptExisting: 'Kept Existing',
      viewEvidence: 'View evidence',
      openEvidence: 'Open evidence',
      noteHistory: 'History · {count}',
      addToHistory: 'Add to history',
      addedToHistory: 'Added to History',
      superseded: 'Newer card sent',
      approveAdd: 'Approve · Add {count}',
      confirmAdd: 'Confirm Add {count}',
      confirmAddCompact: 'Confirm · Add {count}',
      retryRows: 'Retry · {count}',
      savePartial: 'Save partial · {count}',
      continueScan: 'Continue scan',
      stopScan: 'Stop scan',
      stopping: 'Stopping...',
      jumpToResult: 'Jump to result',
      enrichNow: 'Enrich now',
    },
  },

  commands: {
    status: {
      description: 'Show live server status',
    },
    reset: {
      description: 'Clear the stored server status; the next check starts over without an online alert',
    },
    roster: {
      description: 'Fetch roster for a Lost Ark character with progression tracking',
      options: {
        name: 'Character name to look up',
        deep: 'Run Stronghold alt detection scan (slower, finds hidden alts)',
        deepLimit: 'Max guildmates to scan (default limit, or 0 for all)',
      },
    },
    list: {
      description: 'Manage blacklist/whitelist/watchlist entries',
      subcommands: {
        add: {
          description: 'Add a character to blacklist, whitelist, or watchlist',
          options: {
            type: 'Which list to add to',
            name: 'Character name to add',
            reason: 'Reason for this entry',
            raid: 'Raid it happened in; watchlist accepts custom text',
            image: 'Optional evidence screenshot',
            scope: 'Global (all servers) or Server (this server only), blacklist only',
          },
        },
        edit: {
          description: 'Edit an existing list entry (reason, raid, type, scope)',
          options: {
            name: 'Character name to edit; empty shows the 10 newest entries',
            reason: 'New reason (leave empty to keep current)',
            type: 'Move to a different list',
            raid: 'New raid tag',
            image: 'New evidence screenshot',
            scope: 'Promote local->global or demote global->local, blacklist only',
            additionalNames: 'Comma-separated alts to add manually (officer/owner only)',
          },
        },
        addForm: {
          description: 'Open a form to add a character to a list, no options to type',
        },
        editForm: {
          description: 'Pick the entry by name, then edit it in a form',
          options: {
            name: 'Entry to edit; empty shows the 10 newest entries',
          },
        },
        remove: {
          description: 'Remove a character from blacklist/whitelist/watchlist',
          options: {
            name: 'Character name to remove; empty shows the 10 newest entries',
          },
        },
        view: {
          description: 'View all entries in a list',
          options: {
            type: 'Which list to view',
            scope: 'Filter blacklist by scope (owner server only for all servers)',
          },
        },
        trust: {
          description: 'Manage trusted list; trusted characters cannot be added to any list',
          options: {
            action: 'Add or remove from trusted list',
            name: 'Character name',
            reason: 'Reason for trust (only for add)',
          },
        },
        enrich: {
          description: 'Stronghold deep-scan an existing list entry and append discovered alts',
          options: {
            name: 'Character name with an existing list entry',
            deepLimit: 'Max guildmates to scan (leave empty for default limit)',
          },
        },
        multiadd: {
          description: 'Bulk add via Excel template (officers auto, members via Senior approval)',
          options: {
            action: 'template = download blank template, file = upload filled template',
            file: 'Filled .xlsx file (max 30 rows, required for action:file)',
          },
        },
      },
    },
    search: {
      description: 'Search for a character name with filters and cross-check lists',
      options: {
        name: 'Character name to search',
        minIlvl: 'Minimum item level (default: 1700)',
        maxIlvl: 'Maximum item level',
        class: 'Filter by class',
      },
    },
    evidence: {
      description: 'Show evidence for a listed character directly',
      options: {
        name: 'Character name to search across all lists; empty shows the 10 newest entries',
        public: 'Broadcast publicly in this channel (officer/senior only; defaults private)',
      },
    },
    check: {
      description: 'Check names from screenshot against all lists',
      options: {
        image: 'Raid waiting room screenshot',
        mode: 'Override your mode for this image only (Daily or Analysis)',
      },
    },
    checkMode: {
      description: 'View or change your default screenshot mode (Daily or Analysis)',
      options: { mode: 'Choose a mode for your images; omit to view the current setting' },
    },
    help: {
      description: 'Show all available Lost Ark bot commands',
      options: {
        lang: 'Language (default: your saved preference)',
      },
    },
    languageSwitch: {
      description: 'Switch the language Artist uses for your responses',
    },
    setup: {
      description: 'Configure bot channels for this server',
      subcommands: {
        config: {
          description: 'Configure this server (pick an action)',
          options: {
            action: 'Which setting to view or change',
            channel: 'Target channel for set-auto-channel / set-notify-channel',
            language: 'Language for set-language',
            scope: 'Default blacklist scope for set-default-scope',
          },
        },
      },
    },
    stats: {
      description: 'Show bot usage statistics',
    },
    whitelistSupAuto: {
      description: 'Officer/Senior: set up the support auto-whitelist and auto-blacklist (silent)',
    },
    remote: {
      description: 'Senior: view/control bot config for any server (silent)',
      options: {
        action: 'What to do',
        guild: 'Target server; type to search by name (required for off/defaultscope/leave)',
        scope: 'Scope value (for defaultscope action only)',
        channel: 'Channel to use (required for evidencechannel action)',
      },
    },
  },

  autoCheckWelcome: {
    title: '🎨 Hi everyone~ Artist is keeping an eye on this channel',
    description: [
      'Drop up to 3 screenshots in one message, or type `check NameOne NameTwo` / `check NameOne, NameTwo`: I read up to 8 character names per image and cross-check them against this server\'s lists.',
      'Type `roster NameOne` and I look up that one character\'s roster and cross-check it against the same lists.',
      '',
      'New here? Here is how a check works and how to read the result.',
    ],
    howName: '🔍 What happens on a check',
    howValue: [
      '1. I post a status card immediately, react with 🔍, then read up to 3 images one by one (8 names each, 24 total).',
      '2. Each name is matched against the blacklist, watchlist, whitelist, and trusted records.',
      '3. Unlisted names that look eligible get a **Quick Add** menu, so officers can file them in one click.',
    ],
    listsName: '📚 The four lists',
    listsValue: [
      '⛔ **Blacklist:** flagged players; treat with caution.',
      '⚠️ **Watchlist:** worth keeping an eye on, not confirmed.',
      '✅ **Whitelist:** vouched, reliable players.',
      '🛡️ **Trusted:** verified trusted players who cannot be added to any list.',
      'Blacklist and watchlist hits are warnings to look closely at; whitelist and trusted hits let you know the player is already vouched for.',
    ],
    scopeName: '🌐 Global vs server lists',
    scopeValue: [
      '**Blacklist** entries have two scopes:',
      '• 🌐 **Global:** shared with every server that uses me, so a name flagged elsewhere still shows up here.',
      '• 🔒 **Server:** visible only in this server.',
      'Whitelist, watchlist, and trusted entries are always **global**: every server that uses me sees them. The default scope for new blacklist entries here is set with `/la-setup config action:set-default-scope`.',
    ],
    cleanupName: '🧹 I tidy this channel once a day',
    cleanupValue: [
      'At **00:00 Asia/Ho_Chi_Minh (17:00 UTC)** I delete every non-pinned message here to keep it tidy.',
      'Pinned messages stay. If anything was removed, I leave one plain message that deletes itself after five minutes.',
    ],
    cleanupDisabledName: '🛡️ This server keeps its own messages',
    cleanupDisabledValue: [
      'Auto-cleanup is off here, so I only process check requests and never delete ordinary messages.',
      'A Manage Server admin can turn it on with `/la-setup config action:cleanup-on`.',
    ],
    quickAddName: '⚡ Quick Add & officer tools',
    quickAddValue: [
      '• **Quick Add:** after a check, officers get a dropdown to file any unlisted name into a list.',
      '• `/la-evidence name:<character> public:true`: post evidence publicly (officers/seniors).',
      '• `/la-roster name:<character> deep:true`: Stronghold alt scan (officers/seniors).',
    ],
    commandsName: '🧭 Useful commands',
    commandsValue: [
      '`/la-check image:<screenshot>`: run a check manually',
      '`/la-check-mode mode:daily|analysis`: change your image mode; defaults to Daily',
      '`check <name>`: check a typed character name in this channel',
      '`roster <name>`: inspect a roster; enter exactly one character name',
      '`/la-roster name:<character>`: inspect a roster and progression',
      '`/la-search name:<character>`: search similar names on Bible with filters',
      '`/la-help`: open the full command guide',
    ],
    footer: 'Want the full command guide? Type /la-help~',
  },

  listNotifyWelcome: {
    title: '🔔 List notifications · Artist is watching this channel',
    description: [
      'Whenever the blacklist, whitelist, or watchlist changes, I leave a card here so everyone can see what happened.',
      'This guide stays pinned at the top; change cards appear below it and pinned messages stay safe during cleanup.',
    ],
    activityName: '📣 What appears here',
    activityValue: [
      '• Entries being added, edited, removed, or updated with newly found roster alts.',
      '• Cards show the reason, raid, item level, CP, tracked rosters, and evidence link when available.',
      '• A change is not sent back to the same server where it was made.',
    ],
    scopeName: '🌐 Notification scope',
    scopeValue: [
      'When **global notifications** are on, this channel receives matching changes from other servers.',
      'Server-only entries carry a `Local` tag; use `notify-off` / `notify-on` in `/la-setup config` to pause or resume broadcasts.',
    ],
    cleanupName: '🧹 Tidied every 30 minutes',
    cleanupValue: [
      'This server has notify cleanup on. Every half hour I clear unpinned messages, refresh this guide, and leave a five-minute cleanup notice.',
      'Pinned messages are untouched. Use `notify-cleanup-off` if you want to retain a longer history.',
    ],
    cleanupDisabledName: '🛡️ History is being retained',
    cleanupDisabledValue: [
      'Notify cleanup is off, so change cards remain until an admin runs a manual cleanup.',
      'Turn on `/la-setup config action:notify-cleanup-on` if you want me to tidy this channel every 30 minutes.',
    ],
    commandsName: '⚙️ Channel administration',
    commandsValue: [
      '`notify-cleanup`: clean now and rebuild the pinned guide',
      '`notify-cleanup-on` / `notify-cleanup-off`: enable or disable the 30-minute schedule',
      '`notify-repin`: refresh only the guide without deleting change cards',
      'Use each value with `/la-setup config action:<action>`; Manage Server is required.',
    ],
    footer: 'Artist · this guide and all pinned messages stay safe during cleanup',
  },

  help: {
    overview: {
      title: '📖 Lost Ark Check · Help (EN)',
      footer: 'Switch language: /la-language-switch (persistent) · /la-help lang:vi (one-off)',
      intro: 'All bot commands use the `/la-` prefix so Discord groups them under `/la` autocomplete.',
      groups: [
        {
          name: '📡 Server Monitoring',
          lines: [
            '`/la-status`: Show live server status for all monitored servers',
          ],
        },
        {
          name: '🔍 Roster & Search',
          lines: [
            '`/la-roster name [deep] [deep_limit]`: Fetch roster, progression tracking, and list check. `deep:true` runs Stronghold alt scan (officers/seniors only).',
            '`/la-search name [min_ilvl] [max_ilvl] [class]`: Search similar names with filters',
            '`/la-evidence name [public]`: Look up evidence directly with autocomplete (no need to page through list view). `public:true` is officer/senior only.',
          ],
        },
        {
          name: '📒 Lists',
          lines: [
            '`/la-list add type name reason raid [image] [scope]`: Add to blacklist/whitelist/watchlist. Scope: global/server (blacklist only). If the character is already listed, **Add to history** saves your reason and raid as a new note on that entry; a note on an entry you did not add in this server goes to the approvers first.',
            '`/la-list edit name [reason] [type] [raid] [image] [scope] [additional_names]`: Edit an existing entry. `additional_names` adds alts manually when a roster is hidden or has no guild.',
            '`/la-list add-form` · `/la-list edit-form name`: The same add and edit as a form: pick the list (blacklist scope included) and the raid from dropdowns and attach a screenshot. A custom watchlist raid and `additional_names` stay on the commands.',
            '`/la-list remove name`: Remove an entry from a list. In remove, edit, and edit-form, typing `name` searches existing list entries.',
            '`/la-list view type [scope]`: View entries (type: all/black/white/watch/trusted, scope: all/global/server)',
          ],
        },
        {
          name: '📦 Lists · Trust & Bulk',
          lines: [
            '`/la-list trust action name [reason]`: Manage trusted list (add/remove, officer only)',
            '`/la-list enrich name [deep_limit]`: Deep-scan the guild Stronghold for an existing entry and add discovered alts (officers/seniors only, about 10-15 minutes).',
            '`/la-list multiadd action [file]`: Bulk add via an Excel template (see the dropdown for details)',
          ],
        },
        {
          name: '🖼️ Screenshot & Text Check',
          lines: [
            '`/la-check image`: Check names from screenshot against all lists',
            '`/la-check-mode mode:daily|analysis`: Save your image mode (default Daily). Omit mode to view it; `/la-check mode:analysis` overrides one image.',
            '`check abcxyz` in the configured auto-check channel: Check a typed character name',
            '`roster abcxyz` in the configured auto-check channel: Look up the roster of one typed character name',
          ],
        },
        {
          name: '⚙️ Server Setup',
          lines: [
            '`/la-setup config action:<action>` runs every setup step (Manage Server only):',
            '• `show`: full config · `repin`: clean unpinned messages and refresh the Artist guide',
            '• `set-auto-channel channel:#x`: screenshot and `check <name>` channel · `set-notify-channel channel:#x`',
            '• `cleanup-on` / `cleanup-off`: daily cleanup for this server · `notify-on` / `notify-off`: cross-server list notifications',
            '• `notify-cleanup` / `notify-repin`: clean or repin notifications · `notify-cleanup-on/off`: 30-minute schedule',
            '• `set-language`: public and pinned-guide language · `set-default-scope scope:global/server`: default `/la-list add` scope',
          ],
        },
        {
          name: '🌐 Personal',
          lines: [
            '`/la-language-switch`: Switch the language Artist uses with you',
          ],
        },
      ],
      ownerGroup: {
        name: '👑 Owner Server Only',
        lines: [
          '`/la-stats`: Show bot usage statistics',
          '`/la-reset`: Clear the stored server status; the next check starts over without an online alert',
          '`/la-remote action [guild] [scope] [channel]`: Senior remote config dashboard (view / off / defaultscope / evidencechannel / syncimages / leave)',
          '`/la-remote action:evidencechannel channel:#...`: Set the evidence archive channel (I store screenshots here so links do not expire)',
          '`/la-remote action:syncimages`: Move old direct-link screenshots into the evidence archive. See the dropdown for details.',
          '`/la-remote action:leave guild:<server>`: Bot owner, remove the bot from a server after a confirmation; saved data stays and the owner server is protected',
          '`/la-autolist`: Officer/Senior, set up the support auto-whitelist and auto-blacklist: switches, Brand / Atk / Identity thresholds, near-miss max gap. A card nobody answers is sent again',
        ],
      },
    },
    dropdown: {
      placeholder: 'Pick a section for details...',
      overview: {
        label: 'Command list',
        description: 'Return to the command list',
        emoji: '📋',
      },
      multiadd: {
        label: '/la-list multiadd',
        description: 'Bulk add multiple entries via Excel template',
        emoji: '📦',
      },
      syncimages: {
        label: '/la-remote syncimages',
        description: 'Legacy image migration (owner-only)',
        emoji: '🔄',
      },
    },
    sections: {
      multiadd: {
        title: '📦 /la-list multiadd · Bulk Add via Excel',
        description: 'Add **up to 30 entries** at once to blacklist/whitelist/watchlist via a single Excel file, instead of running `/la-list add` one at a time.',
        footer: 'Multiadd detail · pick the dropdown to switch sections',
        fields: [
          {
            name: '📋 How to use (4 steps)',
            value: [
              '**1.** `/la-list multiadd action:template` -> Bot sends a blank template file',
              '**2.** Open in Excel, delete the yellow example row, fill in up to 30 rows',
              '**3.** `/la-list multiadd action:file file:<your file>` -> Bot shows a preview',
              '**4.** Click **Confirm** to proceed, or **Cancel** to abort',
            ],
          },
          {
            name: '🗂️ Template columns',
            value: [
              '**Required:** `name`, `type`, `reason`, `raid`',
              '**Optional:** `logs`, `image`, `scope`',
              '• `type` (dropdown): `black` / `white` / `watch`',
              '• `scope` (dropdown): `global` / `server` (blacklist only)',
              '• `logs` and `image` must be URLs (`https://...`)',
            ],
          },
          {
            name: '🛡️ Permission & approval flow',
            value: [
              '**Officer / Senior** -> batch starts right after Confirm, with progress updates',
              '**Regular member** -> sent to a **Senior in one DM** (no message spam per row)',
              'Senior clicks Approve -> batch runs and I notify you in the channel you sent it from',
              'Senior clicks Reject -> I notify you that the request was rejected',
              'Only the person who uploaded the file can click Confirm or Cancel',
            ],
          },
          {
            name: '⚖️ Limits & rules',
            value: [
              '• Max **30 rows** per file',
              '• File size <= **1 MB**, `.xlsx` only',
              '• Up to **6000** characters per cell',
              '• Preview expires after **5 minutes**',
              '• Follows `/la-list add` rules: ilvl >= 1700, trusted users skipped, duplicate check',
              '• Invalid rows show up in the preview without blocking valid ones',
              '• Duplicate names within the same file (ignoring case) are rejected',
            ],
          },
          {
            name: '🧩 Edge cases',
            value: [
              '• **Already in a list** -> `Skipped` with reason `"duplicate (already in list)"`',
              '• **Character not found** (no roster) -> `Skipped` with reason `"No roster found for..."`',
              '• **Trusted user** -> automatically `Skipped` (direct match or alt on the same roster)',
              '• **ilvl < 1700** -> `Skipped` with reason `"has item level X (below 1700)"`',
              '• **Temporary error** (network or database) -> `Failed` with the error message',
              '• **Important:** one row failing never stops other rows; the batch finishes all remaining rows',
            ],
          },
          {
            name: '📎 Evidence images',
            value: 'Excel cannot read embedded images directly. Upload the screenshot to Discord first, right-click -> Copy Link, then paste the URL into the `image` column.',
          },
        ],
      },
      syncimages: {
        title: '👑 /la-remote action:syncimages · Archive old evidence images',
        description: 'Moves **older list entries** that still store direct image URLs into the evidence archive channel, so their Discord links stop expiring.',
        footer: 'Owner-only · safe archive transfer',
        fields: [
          {
            name: '📌 Prerequisites',
            value: [
              '**1.** `/la-remote action:evidencechannel channel:#...` already set',
              '**2.** Bot has `Send Messages` + `Attach Files` permission in that channel',
              '**3.** Run from a Senior account (only Senior has `/la-remote` permission)',
            ],
          },
          {
            name: '🔄 How each entry is processed (about 1.2-1.5s each)',
            value: [
              '**1.** Check whether the saved link is a Discord CDN link or an external link (Imgur, etc.)',
              '**2.** Discord link -> request a fresh signed URL before downloading',
              '       External link -> download directly without refreshing',
              '**3.** Download the image and upload it to the evidence archive channel',
              '**4.** Replace the old link on the entry with the archived message link',
              '**5.** Back up any archived images not yet saved in MongoDB (up to 12 minutes per run; run again to continue)',
            ],
          },
          {
            name: '⚠️ What to expect before running',
            value: [
              '• The archive channel will receive **1 new message per entry** within a few minutes',
              '• 100 entries -> about 2-3 minutes to run and 100 messages in the archive channel',
              '• Tip: mute the archive channel first, or run during quiet hours for large batches',
              '• Safe to run multiple times: entries already archived are skipped automatically',
            ],
          },
          {
            name: '🔢 Result counters',
            value: [
              '**Synced:** moved to the archive channel with a lasting reference',
              '**Dead URLs:** original file is gone and cannot be recovered',
              '**Changed during sync:** entry was edited or moved while this run was working',
              '**Failed:** temporary error (channel down, rate limit, etc.); safe to retry later',
              '**Copied to database:** archived image now also has a backup copy in MongoDB if the message is deleted',
              '**Left for next run:** not reached within the 12-minute time limit; run the command again',
            ],
          },
          {
            name: '🔧 Troubleshooting',
            value: [
              '• `Failed > 0` -> check Railway logs and run again later',
              '• `Dead URLs` -> the image can no longer be recovered; consider removing and re-adding with a fresh screenshot',
              '• `Changed during sync` -> if a duplicate image was posted in the archive channel, the warn log shows where',
              '• In all cases: **no data is lost**; skipped entries stay untouched',
            ],
          },
        ],
      },
    },
  },

  listView: {
    labels: {
      allLists: 'All Lists',
      black: 'Blacklist',
      white: 'Whitelist',
      watch: 'Watchlist',
      trusted: 'Trusted Users',
    },
    summary: {
      entries: 'entries',
      footer: 'Refresh with /la-list view · navigate with the buttons below',
    },
    scope: {
      local: 'Local',
      localWithGuild: 'Local: {guildName}',
    },
    meta: {
      alts: 'alts',
      more: '+{count} more',
    },
    navigation: {
      evidencePlaceholder: 'View evidence for...',
      detailsPlaceholder: 'View listed-name details...',
      selectNone: 'Select none',
      refresh: 'Refresh',
      expired: 'Session expired · re-run /la-list view',
      noReason: 'No reason',
      noteCount: '{count} notes',
    },
    empty: {
      allTitle: 'All Lists Empty',
      allDescription: 'No entries in any list yet.',
      typedTitle: '{label} Empty',
      typedDescription: 'No entries in the {label} yet.',
    },
    trusted: {
      title: 'Trusted Users',
      footer: 'Cannot be added to any list · manage via /la-list trust action:add',
      emptyTitle: 'Trusted List Empty',
      emptyDescription: 'No trusted users yet.',
      emptyTip: 'Use /la-list trust action:add to mark a character trusted (officer-only)',
    },
    evidence: {
      reason: '📝 Reason',
      raid: '🗡️ Raid',
      list: '📒 List',
      added: '🕐 Added',
      evidence: 'Evidence',
      attached: '📎 Evidence',
      caption: 'Screenshot attached below · [Download original]({url})',
      unavailable: 'The image link has expired or is unavailable. Upload a new screenshot with `/la-list edit`.',
      legacyGone: 'This screenshot was only saved as a Discord link outside the evidence archive, and Discord no longer keeps the file. Upload a new one with `/la-list edit`.',
      logs: '🔗 Logs',
      viewLogs: 'View Logs',
      itemLevel: '📊 ilvl',
      combatPower: '⚔️ CP',
      addedBy: '👤 Added by',
      server: '🌍 Server',
      onlyThisCharacter: '_Only this character is tracked on this entry._',
      noImage: 'No evidence image for this entry.',
    },
  },

  listForm: {
    addTitle: 'Add to a list',
    editTitle: 'Edit a list entry',
    typeLabel: 'List',
    newTypeLabel: 'Move to list (optional)',
    typePlaceholder: 'Choose a list',
    newTypePlaceholder: 'Keep the current list',
    nameLabel: 'Character name',
    namePlaceholder: 'e.g. Mokoko',
    reasonLabel: 'Reason',
    newReasonLabel: 'New reason (optional)',
    reasonPlaceholder: 'Why add this player?',
    newReasonPlaceholder: 'Leave empty to keep the current reason',
    raidLabel: 'Raid',
    newRaidLabel: 'New raid (optional)',
    raidPlaceholder: 'Pick the raid it happened in',
    newRaidPlaceholder: 'Keep the current raid',
    imageLabel: 'Evidence screenshot (optional)',
    newImageLabel: 'New evidence screenshot (optional)',
    types: {
      black: 'Blacklist',
      blackServer: 'Blacklist · this server only',
      blackGlobal: 'Blacklist · all servers',
      white: 'Whitelist',
      watch: 'Watchlist',
      blackAddHint: "Uses this server's default scope",
      blackEditHint: 'A blacklist entry keeps its scope; others take the server default',
    },
  },

  quickAdd: {
    selectPlaceholder: '⚡ Quick Add to List · select a name',
    noListHit: 'Not on any list',
  },

  remove: {
    removeFrom: '{index}. Remove from {label}',
    removeAll: '{index}. Remove all',
  },

  languageSwitch: {
    title: '🌐 Switch the language Artist uses',
    description: 'Pick the language you want me to use in my replies to you.',
    currentLine: 'Current: **{flag} {label}**',
    placeholder: '🌐 Pick a language...',
    options: {
      en: 'English (default)',
      vi: 'Tiếng Việt (warm and natural)',
      jp: '日本語 (polite Artist voice)',
    },
    successTitle: '🌐 Language updated',
    successDescription: 'I will speak **{flag} {label}** with you from now on.',
    unchangedTitle: '🌐 Language unchanged',
    unchangedDescription: "You're already using **{flag} {label}**.",
    footer: 'Run /la-language-switch any time to switch back',
  },
};

export default en;
