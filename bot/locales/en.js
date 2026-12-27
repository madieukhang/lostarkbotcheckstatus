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
    title: 'Drop a screenshot, Artist checks it for you',
    lead: 'Up to 3 party screenshots per message, or type:',
    examples: [
      '`check NameOne NameTwo`',
      '-# look these names up in the lists',
      '`roster NameOne`',
      '-# read the roster, then check it too',
    ],
    verdictsName: 'Reading the result',
    verdicts: [
      '⛔ **Blacklist** stay away',
      '⚠️ **Watchlist** keep an eye on them',
      '✅ **Whitelist** good to go',
      '🛡️ **Trusted** verified',
    ],
    cleanupName: 'Cleanup',
    cleanup: 'Every day at 00:00 (Vietnam time). Pinned messages stay.',
    more: 'See more...',
    footer: 'All commands: /la-help',
  },

  listNotifyWelcome: {
    title: 'List changes show up here',
    lead: 'When another server adds, edits or removes someone on the blacklist, whitelist or watchlist, a card lands here with the reason and the screenshot, if there is one.',
    cleanupName: 'Cleanup',
    cleanup: 'Every 30 minutes. Pinned messages stay.',
    footer: 'Switches and manual cleanup: /la-setup config',
  },

  help: {
    home: {
      title: 'LoaLogs commands',
      lead: 'Pick a topic in the menu to see how it works.',
      footer: 'Switch language: /la-language-switch',
    },
    menu: {
      placeholder: 'Pick a topic...',
      homeBrief: 'Back to the first page',
    },
    groups: {
      lookup: 'Look up',
      list: 'Lists',
      officer: 'Officers',
      owner: 'Owner server only',
    },
    audience: {
      officer: 'For Officers and Seniors',
      manager: 'Needs Manage Server',
      senior: 'For Seniors',
    },
    pages: {
      check: {
        brief: 'check the names in a screenshot',
        lead: 'Reads the names in a party screenshot and compares them with the lists.',
        lines: [
          'Drop it in the check channel, or `/la-check image`',
          '3 images per message, 8 names per image',
          'Only have names? Type `check NameOne NameTwo`',
          '`/la-check-mode` changes how images are read, Daily by default',
        ],
        know: 'In the check channel, names on no list yet come with a Quick Add menu.',
      },
      roster: {
        brief: 'roster and list check',
        lead: 'Reads one character\'s roster and compares it with the lists.',
        sample: '/la-roster name:Clauseduk',
        lines: [
          'In the check channel, `roster NameOne` is enough',
          '`deep:true` also scans the Stronghold for alts (Officers, Seniors)',
        ],
      },
      search: {
        brief: 'find similar names',
        lead: 'Finds similar names on Bible.',
        sample: '/la-search name:Clause min_ilvl:1700',
        lines: [
          'Narrow it down with `min_ilvl`, `max_ilvl`, `class`',
        ],
      },
      evidence: {
        brief: 'open the evidence',
        lead: 'Opens the evidence screenshot of someone on a list.',
        sample: '/la-evidence name:Clauseduk',
        lines: [
          '`public:true` posts it for the whole channel (Officers, Seniors)',
        ],
      },
      status: {
        brief: 'are the servers up?',
        lead: 'The state of the Lost Ark servers being watched.',
      },
      list: {
        brief: 'view, add, edit, remove',
        lead: 'View and change the blacklist, whitelist and watchlist.',
        sample: '/la-list add type:black name:Clauseduk reason:... raid:...',
        lines: [
          '`view` shows a list · `remove` only needs the name',
          '`edit` changes reason, raid, image; `additional_names` adds alts',
          'Already on a list? **Add to history** saves your reason there',
        ],
        know: 'Server-only entries are saved at once. Global ones from regular members wait for approval.',
      },
      form: {
        brief: 'add or edit with a form',
        lead: 'The same as `add` and `edit`, with a form instead of options.',
        lines: [
          '`add-form` adds · `edit-form name` edits',
          'Pick list and raid from menus and attach the image right there',
        ],
      },
      multiadd: {
        brief: 'add from Excel',
        lead: 'Adds up to 30 people at once.',
        lines: [
          '1. `action:template` gives you the file',
          '2. Fill in `name`, `type`, `reason`, `raid`; `logs`, `image`, `scope` if you have them',
          '3. `action:file` sends it back; check the preview, then **Confirm**',
          'Bad rows are skipped, good rows still go in',
        ],
        know: 'Images must be links. A regular member\'s batch waits for a Senior.',
      },
      scope: {
        name: 'Global and server',
        brief: 'who sees which entry',
        lead: 'Only the blacklist has two scopes.',
        lines: [
          '🌐 **Global** every server with me sees it',
          '🔒 **Server** only this server sees it',
          'Whitelist, watchlist and trusted are always global',
        ],
        know: 'Change this server\'s default: /la-setup config action:set-default-scope',
      },
      officer: {
        name: 'For officers',
        brief: 'trust, find alts',
        lead: 'Two commands that keep the lists right.',
        lines: [
          '`/la-list trust` adds or removes verified people; a trusted name cannot go on any list',
          '`/la-list enrich` scans the Stronghold for alts, 10 to 15 minutes',
        ],
      },
      setup: {
        brief: 'server settings',
        lead: 'Every setting is an `action`.',
        lines: [
          '`show` shows the settings · `repin` cleans the channel and pins the board again',
          '`set-auto-channel` check channel · `set-notify-channel` list news channel',
          '`cleanup-on` `cleanup-off` daily cleanup of the check channel',
          '`notify-cleanup-on` `notify-cleanup-off` cleanup of the news channel every 30 minutes',
          '`notify-cleanup` cleans the news channel now · `notify-repin` only pins its board again',
          '`notify-on` `notify-off` changes made in other servers',
          '`set-language` language · `set-default-scope` default scope',
        ],
      },
      remote: {
        brief: 'settings from afar',
        lead: 'See and change the servers that have the bot.',
        lines: [
          '`view` shows them · `off` turns list news off, or back on · `defaultscope` default scope',
          '`evidencechannel` keeps screenshots, so links never expire',
          '`syncimages` moves old screenshots there',
          '`leave` takes the bot out of a server, its data stays (bot owner only)',
        ],
      },
      syncimages: {
        brief: 'move old images to the archive',
        lead: 'Moves images that are still links into the archive channel, before the links expire.',
        lines: [
          'Set the archive first with `evidencechannel`',
          'Each image becomes one message there, 100 take 2 to 3 minutes',
          'Safe to run again, moved images are skipped',
        ],
        know: 'A run lasts 12 minutes at most. Run it again for the rest.',
      },
      autolist: {
        brief: 'support suggestions',
        lead: 'Suggests supports for the whitelist and the blacklist from their logs.',
        lines: [
          'One switch for each list',
          'Set the Brand, Atk and Identity thresholds',
        ],
        know: 'A card nobody answers is sent again.',
      },
      stats: {
        brief: 'numbers, status reset',
        lead: 'Two commands that look after the bot.',
        lines: [
          '`/la-stats` shows the numbers',
          '`/la-reset` clears the stored server status; the next check starts over without an online alert',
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
