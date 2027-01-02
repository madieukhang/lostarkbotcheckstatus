# Changelog

- On `/la-list enrich` result cards, Continue, Confirm and Cancel now claim the session synchronously before any language or database read, so a second click acknowledges quietly instead of writing after Cancel or overwriting a running scan.
- An unreadable 200 page from `lostark.bible` (no characters, no profile header, no not-found marker) now reports Bible as unavailable instead of "no roster found", so `/la-roster` says so and approving a card keeps the pending approval and its auto-list resend schedule.
- Server watch: the Part 2 handover runs from 17 January 00:00 PT (08:00 UTC) until the first reopening from 20 January 00:00 PT (at the latest 27 January 07:00 UTC), so a pre-opening online flicker, a late opening, or a retried close notice still names Part 2 while an outage after reopening reports as weekly or unscheduled. The `aria-label` fallback requires a standalone server-status phrase, and `STATUS_URL` overrides the status page URL.
- `/la-roster` and `/la-check` omit the Combat Power badge when a character has no positive number to show.
- Japanese server-status footers use Japanese source wording, and `README.md` matches the current scope tags, model list and environment variables.

- `/la-check` with typed names answers with the same compact card as names typed in the check channel. The old header and footer are gone; they called a name "clear" when it was merely on no list.
- A removal that was refused no longer shows who removed the entry and when; a removal with several successes and at least one refusal renders as a mixed warning instead of green success. In the picker, red marks "Remove all" alone, and each list button carries its list icon.
- `/la-remote action:syncimages` says "Incomplete" when an image failed, changed meanwhile or was left for the next run, and warns when an original is gone.
- English texts say "1 entry" and "2 entries": a locale string can hold `{count|entry|entries}`.
- Vietnamese texts use one word for each thing: `char`, `kênh`, `global`; the two channels are `kênh soi` and `kênh báo` everywhere, as on the help pages.
- A blacklist entry of one server has one tag on every card, `Server only` in English and `Nội bộ server` in Vietnamese; some cards used to say `Local`.
- The result of a deep scan that stopped gives the reason once, not in two sentences.
- The message after a deep scan says the scan has ended, which is also true of one that was stopped.

- Server watch: the closure of 18 to 20 January 2027 (change of publisher, Part 2) gets one "closed for Part 2" notice with the expected day of return, not an alert about unscheduled maintenance.

- `/la-list multiadd` is gone, with its Excel template, its bulk approval cards and broadcasts, its `/la-help` page and the `exceljs` package (85 packages fewer in the image). People are added one at a time with `/la-list add` or its form. A bulk request that was still waiting expires by itself within 24 hours.
- Internal: `GET /internal/server-status` is gone. Only the Chaos Gate reminder of RaidManage read it, and that reminder was removed.

- The boards the bot pins and `/la-help` are much shorter. The check board says what to send, how to read the result and when the channel is cleaned; everything else is in its menu, which answers only the person who picks, in their language. The list-notify board is three lines and says that it shows changes made in other servers.
- `/la-help` opens on one line per command, and every command has a short page of its own (fifteen, the last four in the owner server only) in place of one long card. Commands, boards and pages have their own icons, uploaded at startup from `assets/help-icons/`.
- A board already pinned stays as it is until it is posted again: the list news board by its half-hourly cleanup where that is on, else with `/la-setup config action:notify-repin`; the check board with `action:repin`, which also deletes unpinned messages, or `action:set-language`. The bot now recognises its own board by the stored message as well as by the title, so a new text no longer reads as a first setup.

- Internal: the auto-list evaluator reads raw damage rows only. RaidManage no longer sends uptimes as fractions; a page left open from before that gets its logs refused instead of judged on the old formula.

- Auto-blacklist cards have six openings and seven default reasons to pick from, in all three languages, like the whitelist ones.

- `/la-autolist` replaces `/la-whitelist-sup-auto` and has a second page: an auto-blacklist for supports whose buffs stay low in every gate of a clear (at least two of Brand 90, Atk 90, Identity 50). It is off by default, has its own settings, and nothing is added without an approval: the card offers Blacklist, Watchlist or Skip, names the low buffs, and shows the support's deaths when the log records them.

- Auto-whitelist cards nobody answers within 24 hours are sent again on days 1 and 2, then every 7 days, until an approver decides or the logs are 30 days old. A card sent again says which one it is, and the previous one loses its buttons.

- Approval cards: the live roster read before the approver DM keeps to 8 seconds in total. A hidden roster takes up to four requests, and each one used to restart the limit, which could hold a card, or an auto-whitelist batch, for much longer.

- `cloud/`: vite 8.3.4 to 8.4.6 in the lockfile (GHSA-p4f5-76q4-ffq7). It is test tooling and is not part of the Worker bundle.

- `/la-whitelist-sup-auto`: panel buttons, forms and the near-miss dropdown acknowledge the click before any database read, and the edit form loads its language and saved values together.

- Auto-whitelist submitter: a card that reached the approvers is always reported as proposed, even when the state clean-up after it fails, so RaidManage counts it against its budget; the list, pending-card and cooldown checks of a support now run together.

- Raid choices: `Act4 Hard` is no longer offered for new entries (list forms, `/la-list` autocomplete, multiadd workbook); existing entries and older workbooks keep it. The workbook's first example row now uses `Belgardin Hard`.

- Roster CP snapshot refresh: extract header `combatPower` / `maxCombatPower` for hidden-roster characters (reusing already-parsed `/roster` HTML header meta without a redundant profile fetch), persist all visible-roster siblings and reuse prefetched sibling stats during `/la-check` and auto-check enrichment and stale refreshes (including hidden-roster header CP/server upgrades), and save fetched roster snapshots on duplicate "Add to history" approvals and boot-time trusted roster backfills.

- Approval delivery & auto-whitelist hardening: single-add, list-edit, and auto-whitelist approval flows now persist `PendingApproval` in MongoDB before sending approver DMs (cleaning up the placeholder if delivery fails and patching DM message refs once delivered), eliminating both the click race during peer DM delivery and orphan-DM failures; `evaluateCandidates` now isolates per-candidate errors so a single failure reports `status: 'error'` without hiding already-delivered proposals or aborting remaining candidates in the batch.

- Code maintenance & hardening: made OCR look-alike name recovery bidirectional (`l/1` <-> `i`, `0` <-> `o`) with visual-collision rejection; guarded `relatedClasses`, `Class.js`, `emoji-bootstrap.js`, and `formatNoteDate` against prototype-chain keys and invalid dates; validated direct evidence link button URLs (<= 512 chars, HTTP/HTTPS) before calling `ButtonBuilder.setURL()`; isolated global vs owner-guild command registration failures; fixed `loa-worker.js` to drain an in-flight scrape job before disconnecting MongoDB; cleared `processingAction` on pre-write approval render failure; updated peer approver DMs on overwrite missing-entry paths; localized invalid-raid list names (including watchlist); clamped malformed note-history page numbers; kept `AbortSignal` roster lookups out of shared in-flight deduping; normalized Unicode names in multi-add duplicate detection; cleared consumed pending-note expiry timers and unref'd the server monitor interval.

- Dependencies: updated `mongoose` to `9.13.6`, `jsdom` to `31.3.0`, `mongodb-memory-server` (dev) to `12.0.0` (clearing all 3 critical dev `mongodb` audit advisories by aligning on `mongodb@7.9.1`), added an `exceljs.unzipper` `^0.12.5` override (clearing both high Zip Slip advisories, verified with `WorkbookReader`), and bumped `cloud/` dev tooling (`@cloudflare/vitest-plugin` `1.11.3`, `msw` `3.0.11`, `wrangler` `4.173.1`).

- Support auto-whitelist: removed automatic background buff-photo capture (its `/la-whitelist-sup-auto` toggle button and internal `/proposals/<id>/evidence` upload endpoint); approvers can still attach evidence manually through the Edit button.

- Auto-whitelist and near-miss approval cards from public logs now append the log's Vietnam calendar date in parentheses after the gate links in the Requester field (for example `(ngày 14/12)` / `(Dec 14)` / `（12月14日）`).

- Near-miss approval cards: removed the separate shortfall field below the buff table, moved the weighted shortfall into parentheses on the short gate row (for example `(hụt trọng số 0.76)` / `(weighted short 0.76)`), labelled the `📏` (`(yêu cầu chính)` / `(primary threshold)`) and `🔀` (`(nhánh phụ)` / `(alt branch)`) threshold rows in parentheses, and dropped the redundant list-choice tail from the near-miss intro lines.

- Support auto-whitelist and near-miss approval cards: removed the redundant `List` field on pending cards (decided near-miss approvals still show which list was saved), and gave near-miss default reasons 7 playful Artist-voice variants across `en`, `vi`, and `jp` while keeping the missed-metric details.

- `/la-whitelist-sup-auto`: the near-miss options now name the allowed gap in points (off, up to 1.0 pt gap, up to 1.5 pt gap) instead of Tight and Loose.

- Support auto-whitelist near misses: a support who comes close now reaches the approvers too. A near-miss level on `/la-whitelist-sup-auto` (Off, Tight 1.0 by default, Loose 1.5) sets how far each gate's weighted buff score (Brand 25%, Atk 42.5%, Identity 32.5%) may fall short. The yellow near-miss card shows the thresholds and what each gate missed and offers Whitelist, Watchlist or Skip; Skip holds back only that support's near-miss cards for 7 days. Up to 5 near-miss cards go out a day.

- Bard auto-whitelist cards warn the approver when a gate's Z2 trails Z1 by more than 10 points.

- Public-log auto-whitelist proposals can now come from clears up to 30 days old, at most 2 a month from before this week. A missing or invalid proposal cap from RaidManage is now refused or read as 0 instead of no limit.

- `/la-roster` and list add: a name lostark.bible does not know now shows the blue search card (🔍 No roster found), like `/la-search` with no match, instead of a red error card, so a typo no longer looks like a broken bot; the close-name suggestions and the spelling hint stay as they were

- List Notify cards (added, edited, noted, removed, new alts): the time field now shows the relative time alone (`52 minutes ago`) instead of a date plus the relative time, as the bot's other cards do.

- `/la-setup` action suggestions now show in the admin's language (vi, jp) instead of always English; typing an action value in English still matches.

- `/la-setup config action:show`: the link to the pinned welcome message is now labelled in the viewer language instead of always "Jump to message".

- English `/la-help`: the "Lists" overview group no longer loses the end of its last line (it was 1032 characters against the 1024-character field limit); a test now holds every group in every language under the limit.

- `/la-list remove` picker: another member clicking it now gets a private "not your session" notice instead of "This interaction failed", the pick is acknowledged before the delete runs, and the result card shows the server of the entry that was actually removed.

- `/la-check` with a non-image attachment now says the file is not an image, like `/la-list add`, instead of an image-reader failure that suggested retrying in a minute.

- `/la-roster` (and the `roster <name>` text check) with a name lostark.bible does not know now shows the "no roster found" card with its suggestions instead of a red "Roster fetch failed: HTTP 404" card.

- `/la-reset` now answers privately, like `/la-stats`: the senior-only refusal and the reset confirmation no longer post to the channel.

- Support auto-whitelist and cards: unedited auto-whitelist approvals now keep their Reason field on Notify broadcasts with an auto-added title, the default reason picks from 7 playful Artist-voice variants without repeating the raid name or gate list, and Notify / decided approval cards show the exact Discord calendar date alongside the relative time.

- Database: `/la-list` and `/la-evidence` autocomplete now queries an indexed lowercase `nameKey` field (backfilled automatically on startup and kept in sync on creates, moves, and renames) using a bounded prefix index scan instead of case-insensitive regex.

- Database: `/la-list view` now paginates directly in MongoDB (8 entries per page, cached per page in session) and loads `roster_snapshots` only for the characters visible on the current page via `$in`.

- Stronghold lookups through the local worker reuse one heartbeat read for 3 seconds instead of reading it before every page fetch.

- `/la-list` and `/la-evidence` name suggestions fetch only the name, scope and add time of each entry instead of the whole entry on every keystroke.

- Database: `/la-check` accent-correction lookups and evidence archive lookups (by archive message and by image hash) now use indexes instead of scanning whole collections. The indexes build on the next start.

- Support auto-whitelist: the default reason is written in the owner server's language (vi, en or jp, the one Notify uses), so a proposal approved without editing saves it in that language.

- Support auto-whitelist: the default reason names each gate once, even when two syncs stored the same gate.

- Support auto-whitelist proposals: the default reason is now one short line (raid, gates, log source), shown under the buff table on the approval card and prefilled in the Edit form, so approvers see what Approve saves and can tweak it in place.

- Support auto-whitelist: a gate reported by two syncs at the same moment no longer shows twice on the proposal card, and the first write for a new support retries once if another sync created it first.

- Server monitor and `/la-status`: maintenance now shows a 🔧 wrench and the weekly maintenance close a 🛠️, instead of 🟡 and 🗓️.

- `/la-list multiadd`: the Excel download now gives up after 15 seconds and refuses a body over 1 MB, and a parse failure without details still shows its notice.

- Internal bridge: `GET /internal/server-status` (Bearer `INTERNAL_API_SECRET`) returns the monitor's Thaemine status with `down` and `stale`, so RaidManage can hold its world-event reminders while the server is down.

- Server monitor: the weekly maintenance now gets its own `@here` notice when Thaemine closes for it (🗓️ "closed for weekly maintenance"), separate from the unscheduled maintenance and crash notices; it is posted once, from the second down read.

- List approvals: an approver edit or an auto-whitelist buff photo that lands while another approver decides no longer turns the decided DM back into Approve and Reject buttons.

- `/la-roster`: a guild hit stored with a decomposed accented name shows its item level again, and scan candidate counts compare names the same way the scans do; failed downloads free their connection and idle sessions no longer hold the process open.

- Roster snapshots: a lookup that could not read a character's class or item level no longer blanks the values an earlier lookup stored.

- Alt scan: a database hiccup during Confirm keeps the found alts so Confirm can be clicked again, and a scan whose first progress card fails is no longer left registered.

- List writes: a saved note, a sent edit request and a confirmed enrichment are no longer reported as failed when only the card update afterwards fails; the note and enrichment notices still go out, and an enrichment notice no longer drops when the read-back fails.

- `/la-list multiadd`: Retry after a Bible outage reuses the screenshots the first attempt archived instead of uploading them to the evidence channel again.

- List approvals: "View evidence" on an approver DM finds the screenshot the same way every other evidence view does, so a removed archive message falls back to the stored copy and an old Discord link is re-signed.

- `/la-list edit`: an officer's direct edit of a server-scoped blacklist entry now posts the edit notice to the owner server, as the approval path already did; an owner editing their own entry still posts nothing.

- List approvals: the approver Edit button stays closed while a request waits on the duplicate keep or add-to-history choice, so it can no longer turn that card back into a pending approval.

- List edit approvals: each approver DM shows the edit approval title in that approver's own language, the same title the card keeps when redrawn.

- List approvals: when an approved edit closes with a notice (entry gone or changed, move blocked, scope race, Trusted block), every approver DM shows it instead of the others staying on "Processing".

- Auto-whitelist bridge: an oversized request now gets its 413 answer instead of a reset connection, and an unknown internal path answers 404 instead of 405.

- Auto-whitelist: gates two syncs report at the same time are both kept, a gate of another raid recorded while the approver DM goes out is no longer wiped, and a sync only clears its own proposal lease.

- List approvals: when Bible fails for a moment during Approve, the request stays open and the approver card offers Retry instead of closing it as returned.

- Evidence sweep: a screenshot held only by a pending request stays pending, so it is removed once that request is rejected or expires instead of being kept forever.

- `/la-evidence public:true` no longer names the reporter, even when an officer posts it.

- `/la-whitelist-sup-auto`: the three switch states (proposals, 📸 buff photo, 🔀 alt branch) share one line at the top of the panel.

- `/la-whitelist-sup-auto`: the shared alt branch shows as a 🔀 row under the class rows and a 🔀 status line; a 🔀 button opens its four-field form (Brand, Atk, Identity, Identity Z2) and a second 🔀 button switches it on or off. The reset note names the alt branch defaults (90 / 90 / 80 / 80).

- `/la-whitelist-sup-auto`: the buff photo status line shows only the 📸 icon and its state, without the "Buff photo" label.

- Support auto-whitelist gate links & opt-in buff screenshots: store per-gate `logsUrl` on `PendingApproval.autoGates` so public auto-whitelist approval cards link to every cleared gate (such as `G1 · G2`), add an OFF-by-default `Buff photo` toggle on `/la-whitelist-sup-auto` (`captureEvidence`), and expose an authenticated `POST /internal/whitelist-sup-auto/proposals/:requestId/evidence` PNG upload route that archives the stitched G1+G2 `Party Buffs` image and redraws approver DMs without overwriting approver edits or racing active decisions.

- `/la-roster`: the Blacklist, Whitelist, Watchlist and Trusted status lines now show the character's class icon before the name, read from the roster on the card.

- List approval DMs: added an Edit button on single approval cards (including member add/edit requests and support auto-whitelist proposals) so assigned approvers can update the reason and attach or replace an evidence screenshot before approving, syncing every approver DM in place with an `Edited by` audit cue and preserving the Artist buff table alongside a separate `Additional note` field on both the approval card and the approved Notify broadcast.

- `/la-list multiadd` & list add hardening: keep `PendingApproval` alive with a Retry button when `lostark.bible` fails mid-batch (and queue retryable rows with DM fallback on 15-minute token expiry for direct Officer confirms), claim preview confirm/cancel synchronously before the first `await` to block double-click races, widen list duplicate lookup to `[name, ...roster.allCharacters]` and classify Mongo `E11000` races as skipped duplicates, keep delivered bulk `PendingApproval` documents intact if saving DM references fails, skip unnecessary 200 ms rehost delays on image-less rows, and move `raid` to Required columns on the template embed.

- `/la-check` snapshot refresh: keep the 7-day cadence for complete snapshots while allowing thin snapshots missing CP or server (such as offline search-direct records) to upgrade after 24 hours when the scrape worker is online, within the existing 3-name per-check cap.

- List approval card snapshots: always perform one bounded live roster read before sending approval DMs so Item level, CP, and Server reflect current `lostark.bible` data (updating the stored `RosterSnapshot`), falling back to any saved snapshot if the read fails or times out.

- `/la-list remove`: Senior approvers (`SENIOR_APPROVER_IDS`) can now remove any entry across Blacklist, Whitelist, and Watchlist regardless of who added it; non-Senior officers and regular members keep the existing ownership rules.

- List approval card: the hero line no longer repeats the scope the Scope field already shows, and a second inline row adds the character's Item level, CP and Server from its roster snapshot (left out when the bot has no snapshot).

- Support auto-whitelist submitter: log one concise per-batch summary with each support's raid, gate, outcome, and exact tenths on `below_threshold` (without Discord or guild IDs).

- Wording pass on the en, vi and jp bot text: list separators use a colon instead of a spaced hyphen, borrowed English words read in the target language (Japanese list terms, Vietnamese "cập nhật"), and help labels match across languages

- Locale wording polish across English, Vietnamese, and Japanese: replaced lingering English-in-Japanese patches across help, setup, list, scan, enrich, search, and approval notices with consistent polite Artist Japanese; aligned Vietnamese and Japanese `/la-help` multiadd and syncimages labels with actual button and counter text; standardized Vietnamese spelling (`xóa`, `hủy`, `tùy`, `khóa`); and removed spaced-hyphen separators across all three packs while keeping key parity and placeholder contracts intact.

- Support auto-whitelist approval card & Notify: expanded Artist's hero lines to six dash-free variants across English, Vietnamese, and Japanese, renamed the buff table field to "Chỉ số buff mà Artist thấy" / "Buffs Artist saw" / "Artist が見たバフ", polished the requester and footer copy, and updated approved Artist Notify broadcasts to use an Artist headline and the shared per-gate buff table.

- Support auto-whitelist approval card: a proposal now reads as Artist's, with one of several Artist lines in place of "a member of ...", the 3-DPS buff averages as a table with one row per gate under the same icons as the `/la-whitelist-sup-auto` panel (Bard adds Z2), Artist and the source log as the requester, and no Request ID. Proposals keep their gate averages (`autoGates`) so a decided card redraws the table; older proposals show their reason text. The panel and the card share one table renderer

- Support auto-whitelist raids: Act 4 Hard no longer counts, and Belgardin Normal now does (as `Belgardin Nor`, both gates). The panel summary in English, Vietnamese and Japanese and the README say so.

- Support auto-whitelist bridge: with `INTERNAL_API_SECRET` set, the bridge failed at startup ("sendListAddApprovalToApprovers is required") because the startup code never passed the approval DM sender to the proposal submitter. It now passes the same sender `/la-list add` uses, and a test starts the bridge with its real wiring and calls `/health`.

- `/la-whitelist-sup-auto` panel: the Refresh, Reset and Cancel buttons acknowledge the click before reading the settings, so a slow database no longer makes them fail with "This interaction failed". The emoji bootstrap header now describes both icon folders.

- `/la-whitelist-sup-auto` panel: a Refresh button redraws the panel from the shared settings, so a change another officer saved shows without running the command again; it writes nothing. The header icons gain one thin space after each icon, which stops them drifting left of their columns.

- `/la-whitelist-sup-auto` Bard Identity Z2: Bard's Serenade of Courage (Z1) and Major Chord (Z2) are judged apart, each as effective 3-bar uptime (1/3 of 1-bar + 2/3 of 2-bar + 3-bar), against Bard's Identity threshold and a new Identity Z2 threshold (default 60); a Bard log without the bar breakdown is not proposed. The panel shows Z2 as a fourth header column with its own icon (Major Chord's game art, `assets/support-icons/identity_z2.png`), filled on Bard's row only, and drops the "edited" marker since every value is on screen; Bard's form gains a fourth input, the notes explain Z1 and Z2, the reset note names the Z2 default, the panel title and summary say "all thresholds" in place of "all 3", and proposal cards show Bard's 1/2/3-bar split.

- `/la-whitelist-sup-auto` wording: tightened and naturalized the panel, notices, modal, help line, and command copy in English, Vietnamese, and Japanese while preserving the buff order, build list, and no-rounding note.

- `/la-whitelist-sup-auto` panel icons and table: the switch, reset and cancel buttons and the field titles carry an icon. The thresholds read as a table: a header line with one game icon per buff column (Brand, Atk, Identity, shared by every support class), then one row per class with the class icon and three percentages; a column pads its values only when one of them is wider, so the default table has no gaps. Each support build in the notes shows its own build icon. Icons are uploaded from `assets/support-icons/` (`brand`, `atk`, `identity`, `build_<class>`); a missing file falls back to a plain emoji or the class icon.

- Support auto-whitelist proposals: with `INTERNAL_API_SECRET` set, the bot opens an internal HTTP bridge that receives support buff figures from RaidManage's Local Reader. A support whose 3-DPS party average meets the Brand / Atk / Identity thresholds on every gate of one Hard or Nightmare clear becomes a normal approval card naming the reporting member; a rejection holds that support back for 14 days, and each reporter is capped per day. Only the support build of each class counts. Off by default, and the bridge does not start without the secret.

- New owner-server command `/la-whitelist-sup-auto`: a private panel where officers and seniors switch support auto-whitelist proposals on or off and edit the Brand / Atk / Identity thresholds of each support class (whole numbers 0-100, default 90 / 90 / 60, off by default), with a confirmed reset. The panel names the support build of each class that counts, and ignores a button or form id that is not its own. It only holds the settings; no log source feeds proposals yet.

- Roster lookups (`/la-list add`, `/la-roster`, and list enrichment) now recover the queried character's class icon, item level, and combat power from the page's `header` payload when `lostark.bible` renders a visible roster that omits the queried character itself, and HTML meta parsing reads `header.ilvl`.
- Internal (cloud): updated Worker devDependencies (@cloudflare/vitest-plugin 1.10.3, wrangler 4.171.0, msw 3.0.9) to fix ws advisory (GHSA-37g9-w4hg-h9qr).
- Internal: updated ws to 8.23.1 (fixes GHSA-37g9-w4hg-h9qr) and mongoose to 9.13.2 (no runtime or config changes).
- Internal (cloud): updated Worker devDependencies (@cloudflare/vitest-plugin 1.10.1, wrangler 4.169.1, msw 3.0.8).
- Internal: updated mongoose to 9.13.1 (no runtime or config changes).
- Internal: updated mongoose to 9.13.0, jsdom to 31.0.1, and mongodb-memory-server to 11.4.0 (no runtime or config changes).
- Internal (cloud): updated Worker devDependencies (@cloudflare/vitest-plugin 1.9.1, wrangler 4.167.0, vitest 4.1.12, msw 3.0.7) to clear 7 npm audit advisories.

- Check and `/la-search` cards show how many notes a listed entry has once it has more than one: `2 📝` after the item level and CP, and `Name · 2 notes` in the check card's details menu. The bulk lookup still loads no note text; it reads only the length of the history.
- The Quick Add menu ends with **Select none**, like the details menu. Closing the add form used to leave the name picked, and picking the same name again sent nothing, so the form could not be reopened. The menu now lists at most 24 names so Select none fits under Discord's 25-option cap.

- New raid choice `Other` for a raid outside the list, last in every raid picker (`/la-list add` and `edit`, the add and edit forms, Quick-Add and the multiadd workbook) and open to all three lists, unlike a custom watchlist label.

- Internal: every best-effort roster snapshot save (the check batch, related names, `/la-roster`) goes through `saveRosterSnapshotsBestEffort`, and `higherItemLevel` holds the one rule for which item level to show. The stale-name refresh logs a failed worker lookup before it falls back to the name search.

- `/la-check` and auto-check look a name up again when its stored stats are more than a week old (at most three names per check, the oldest first, by exact name only), so characters that keep showing up in checks get their current item level on the result and on list cards.

- `/la-search` shows the higher of the item level Bible's search returns and the stored one; before, any stored value replaced the live search result, so a character who had progressed since the last lookup showed the old level. `/la-list enrich` and `/la-roster` on a hidden roster now save the stats they fetched, like the other lookups, so list cards pick them up.

- `/la-list trust action:add` (a new trust or a refresh) now saves the roster it fetched from lostark.bible, so `/la-list view` and the other list cards show the item level and combat score of that lookup instead of an older one. Before, the trust flow kept only the alt names.

- README reorganized: one short line per command in separate tables (everyone, lists, auto-check channel, setup, owner server), the list rules gathered under "How lists work", the OCR modes under "Screenshot checks", and the tuning variables folded away. Corrected: the Node versions, the twelve models (the old diagram showed a roster cache that does not exist), the per-list unique indexes and nine undocumented variables.

- A display name a member chose shows as text wherever another person reads it: the approval cards and DMs (single and bulk, approved or rejected), the duplicate card's "Added by", the note card and the note History, and the evidence archive post. A name written as `[text](link)` no longer shows as a link. Image download errors in the multiadd summary, which is also posted in the requesting channel, no longer include the status text or content type the image host sent; those stay in the log.

- Two more cuts end on a whole character: the `Custom · ...` suggestion for a long watchlist raid label typed with an emoji, and a `/la-check` card whose eight reported names carry long reasons past Discord's 4096-character limit. Both could end on half an emoji. The cut lives in `bot/utils/textCut.js`, which imports nothing, so the raid catalog uses it without loading discord.js.

- Internal: jsdom loads when the bot first parses a page (a lostark.bible roster or the server status page), not at startup; `bot/services/roster/dom.js` is the only module that loads it. Most test files no longer load it, and one `/la-list trust` test no longer waits 10 seconds for a database read, so the test suite ran in 66 s instead of 101 s back to back. Also drops an unused argument to the trust handlers.

- Text cut to fit no longer ends on half an emoji. A long reason, note or raid label was cut by raw length, which could split an emoji and leave a broken character at the end: on `/la-list view` pages, `/la-roster` status lines, approval and broadcast rows, the multiadd preview, note cards, and the `/la-search` details menu. Every such cut now ends on a whole character.

- `/la-remote action:leave` refuses a server Discord reports as unavailable: during an outage its channels are not cached, so the bot could not tell whether it is protected. Try again once Discord is back.

- A download that only starts with `BM` is no longer taken for a bitmap: a BMP must also carry a known header size, so plain text labelled as an image is refused like other non-images. The Bible worker follows a redirect only while it stays on `https://lostark.bible` and fails a job whose redirect leads anywhere else. A ScraperAPI key refusal reads at most 64 KiB of its error body for the log line.

- Stored text shows as typed everywhere it appears, not only on the cards fixed before: `/la-check` report lines, the `/la-roster` hidden-roster rows, `/la-list view` pages and its evidence detail, note cards, duplicate comparisons, the edit change summary, the senior bulk-approval DM, the bulk broadcast and the multiadd preview. A reason written as `[Verify your account](https://...)` no longer shows as a link there, and a custom watchlist raid can no longer close its code span. The note **History** no longer fails on a reason full of brackets.
- The duplicate card of `/la-list add` names who added the entry only for officers and seniors, as `/la-check`, `/la-list view` and `/la-search` already did; a reported member could learn the reporter by trying to add their own name.
- A member's `/la-list multiadd action:file` upload waits 30 seconds after the last one, since each confirmed file sends every senior a bulk approval DM; `action:template` is not limited. A form id that names a JavaScript object property no longer makes the cooldown check throw.

- Small safety fixes. `/la-list view type:all scope:all` shows the whitelist and watchlist too (it showed only the blacklist). Two quick clicks on an enrich **Confirm** now save and announce the new alts once. A broadcast's **View evidence** button opens only messages of the evidence archive, so a forged button cannot show an attachment from another channel the bot can read. Only Discord's own hosts and their subdomains are sent to Discord to re-sign an old image link (`notdiscordapp.com` was accepted). The Bible worker fetches only `https://lostark.bible` and fails any other job.

- The reporter stays private. When `/la-list remove` refuses because someone else added the entry, the card no longer names them, and the note **History** names each note's writer only for officers and seniors; a member who was reported can no longer learn who reported them from either.

- `/la-list edit` follows the approver roles. A global entry is checked in every server, so its owner now needs an approver to add `additional_names` to it, move it to another list or change its scope; a reason, raid or image change on an own entry still applies at once, and an owner's server entry is unchanged. A member approver's auto-approval covers only their own adds, so editing someone else's entry now goes to the officers and seniors like any other member's edit.

- Evidence images have a daily allowance: a member who is not an officer or senior can attach up to 10 images in 24 hours across `/la-list add`, `/la-list edit`, the forms and multiadd, and a request that would go over it is refused before anything is archived. Each image is posted to the evidence channel and copied to the database before any approval, so one member could fill both without limit. A download that claims to be an image is now archived only when its bytes really are one.

- Evidence images a member attached to a request that was never approved no longer stay forever. An image a member's add, edit or multiadd archived is kept as soon as an entry or a waiting approval points at it; one that nothing points at two days later is removed from the database and the evidence channel. A sweep checks every six hours. Images stored before this change are never touched.

- Text one member stores now shows as typed in every server: a reason written as `[Verify your account](https://...)` shows its brackets instead of a clickable link on broadcasts, edit and note cards, `/la-check` and `/la-roster` cards, approval DMs, duplicate cards, removals and note history (bold and plain links still work). A custom watchlist raid or a server name can no longer close the code span it sits in, a server name in approval DMs is shown as text, and a multiadd `logs` cell must be one plain `https://` link of at most 512 characters; a stored logs link that is not one is not shown.

- A reason is at most 1000 characters in `/la-list add`, `/la-list edit`, both forms and multiadd. A 6000-character reason made `/la-roster` fail for every roster that held the entry, in every server that sees it; a reason stored before this change is cut to 200 characters on the `/la-roster` status line, with the full text one button away.

- Commands that spend shared or paid work have a short cooldown per member: 15 seconds for `/la-check` (Gemini OCR), 5 seconds for `/la-roster` and `/la-search`, and 10 seconds for list adds and edits, shared between the commands and their forms. A member in an auto-check channel can keep at most 3 screenshot checks waiting, so one poster can no longer fill the shared queue of 8 for every server. Officers and seniors are not limited, and a refused request gets a private notice saying when to try again.

- Answers from lostark.bible, ScraperAPI or the worker are read up to 8 MiB, the page data decoder handles shared nodes in linear time (a crafted 500-byte answer had run the bot out of memory), the stronghold parser no longer slows down quadratically on a malformed page, and a roster card whose text is not a character name is skipped instead of being stored as an alt.

- New `/la-remote action:leave`: the bot owner can take LoaLogs out of a server that no longer uses it. The `guild` option now suggests server names for every action, each shown as 🏠 and the name (👑 for the owner server) while the ID stays on the confirmation card (a typed ID still works); after picking one, a private card shows the server, its member count and when the bot joined, with Leave and Cancel buttons that last 60 seconds. Only the owner of the Discord application may leave, the owner server and servers holding a channel set in the environment are refused, and nothing saved about the server is deleted, so inviting the bot back restores its settings. A server Discord reports as unavailable is shown by its ID, a server name shows on the cards as typed (its markdown is not rendered), and a suggestion cut at 100 characters never ends in half an emoji, here and in the list name suggestions.

- Every new list entry names its raid: `raid` is required in `/la-list add`, the add form, Quick-Add and multiadd (a row without one is refused), for blacklist, whitelist and watchlist alike, so each entry says which raid it came from. Editing is unchanged, and entries saved without a raid stay as they are.

- Name search in `/la-list edit`, `/la-list remove` and `/la-list edit-form`: typing `name` suggests the entries this server may see (the same search `/la-evidence` uses), each shown as list icon and name; with nothing typed they are the 10 newest entries, which the option's description says, and edit-form first asks for the `name` with the same suggestions, then opens the form with it filled in (a form's own text box cannot suggest). `/la-evidence` suggestions read the same way; the reason no longer shows there. Removing stays a command, since a form has no search.

- New `/la-list add-form` and `/la-list edit-form`: the same add and edit as a form, for members who do not know how to fill command options. The list comes from a dropdown that also carries the blacklist scope (server default, this server only, all servers), the raid from a dropdown of the selectable raids, and a screenshot can be attached; the submit runs the same checks and approval flow as the commands. In edit-form an empty field keeps the entry's value. Quick Add now opens this add form with the name filled and blacklist chosen: its typed list and raid become the same dropdowns, it gains the scope choice and the screenshot field, and it keeps its private answer. A custom watchlist raid and `additional_names` stay on the commands.

- Serca raids are spelled right: the raid list said `Secra`, so `/la-list add` and `/la-list edit` refused a typed `Serca Hard` as an unknown raid, and new entries were saved as `Secra`. Suggestions and the multiadd template now offer `Serca Nor/Hard/NM`; the old spelling is still accepted (typed, or in an older multiadd file) and is saved as `Serca`.

- Messages with a file post again on Node 24. Since the `jsdom` 31 update, every upload (new evidence images, saved copies posted back) failed with `UND_ERR_INVALID_ARG`: jsdom's newer `undici` took over the HTTP dispatcher discord.js falls back to, and it rejects the form data discord.js builds. The Discord client now sends through an agent of discord.js's own `undici` (`bot/app/discord-rest-agent.js`).

- When the bot cannot post a saved evidence image back to the evidence channel, the log now says why: `OWNER_GUILD_ID` is not set, the owner server has no evidence channel, or the saved copy has no image data. Before, the image just stayed hidden with nothing in the log.

- List-check typo recovery tries its three strategies (visual substitution, prefix transposition, prefix indel) from one ordered list; the order and the results are unchanged, and a test now pins which one wins when two would match.

- `/la-roster`: a character whose item level could not be read no longer shows a `(NaN)` or a large negative change beside its row; the change is left out.

- Updated `jsdom` to 31.0.0 (it needs Node 22.22.2+, 24.15.0+ or 26+, so `engines` says so). The roster parser's quiet handling of unparsable page stylesheets follows jsdom's new `css-parsing` error type, so lookups do not fill the log with parse warnings.

- The Docker image runs Node 24 LTS (`node:24-bookworm-slim`) instead of Node 20, which reached end of life on 2026-04-30 and no longer gets security fixes.

- Updated `mongoose` to 9.12.1 (patch release).

- `/la-remote action:syncimages`: the summary counts only the archived images checked in that run (it also counted the ones left for the next run), and the command's choice label names both passes. The new label appears when the bot next starts, since it registers its commands at boot.

- Updated `discord.js` to 14.28.1, `mongoose` to 9.12.0 and `mongodb-memory-server` to 11.3.0.

- Security update: `undici` 6.29.1 (used by discord.js), `follow-redirects` 1.16.3 and `brace-expansion` 5.0.12 close the advisories `npm audit` reported.

- A listed player who renames a character stays caught. When `/la-check` or an image check matches a name only through an alt on the same lostark.bible roster, the bot adds that name to the entry's tracked characters, so the next check of it is a direct hit. Before, the first check caught it through the alt, but later checks skipped the roster read (its snapshot was saved by then) and showed the renamed character as not listed. Trusted entries are not changed this way, and a trusted character's name is never added to a list entry.

- Every evidence image the bot archives is also saved in the database. If its message in the evidence channel is deleted, opening the evidence shows the image anyway: the bot posts the saved copy to the evidence channel again and keeps using it.
- An entry added straight to the database can carry its screenshot; the bot posts it to the evidence channel the first time someone opens it.
- `/la-remote action:syncimages` now also copies images already in the evidence channel into the database, and shows two new counts: **Copied to database** and **Left for next run** (it stops starting new copies after 12 minutes; run it again to finish).

- Saving a list note and claiming an approval button no longer log a Mongoose warning that the `new` option is deprecated; those writes now ask for the updated document with `returnDocument: 'after'`, which behaves the same.

- The "Already in Blacklist / Whitelist / Watchlist" card from `/la-list add` no longer shows a **🌐 Scope** field.
- Unused strings are removed: the old approval-failed card copy and four lines of the enrich success card that no card reads since its redesign.
- The Japanese `/la-search` "📋 Filter 前" count now reads "characters" for more than one character, like the Japanese `/la-roster` title.
- The notice tests now catch a misspelt notice kind and a shorthand `severity` in a simple notice, and an unused enrich tip string is removed.

- Every simple notice (refusals, empty results, waits, failures, progress and confirmations) follows one card design: the title starts with its kind (🔒 blocked, ⌛ expired, ✏️ fix the input, 🔍 nothing found, 🚦 busy or limited, ❌ failed, ⏳ working, ✅ done, ⚠️ done in part), one short sentence follows, and the next step sits under the card as a 💡 tip with the time. Red now means only that something broke: empty results are blue and expired ones grey.
- Failure cards show the error in a **🧾 Details** field, including an unexpected error after any button or menu click.
- `/la-setup` results get a short title instead of turning a whole sentence into the title, so a channel mention shows as a link instead of raw text. A cleanup toggle or guide refresh that could not refresh the pinned guide shows ⚠️ and lists the missing permissions.
- The multiadd progress card shows the same progress bar as the scan card.
- A requested name with stray spaces or decomposed accents still gets its class icon on approval cards, and a failed roster snapshot read is logged instead of passing silently.
- `/la-list add`, `/la-list edit` and the multiadd file no longer offer `Horizon Lv1` and `Horizon Lv2`; `Horizon Lv3` stays. Entries already saved with Lv1 or Lv2 keep showing them, and older multiadd files using them still import.
- The **📎 Evidence** heading above an inline screenshot (sent-for-approval card, approver DM, `/la-list view` and check detail cards) now reads "Screenshot attached below · Download original" instead of a blank line, like the add confirmation.
- The sent-for-approval card of `/la-list add` and Quick Add, and the approver DMs, now show the class icon for a character the bot has never looked up: the submit reads its roster once (up to 8 seconds) and saves it for later cards. If the read fails or runs long, the request still goes out, without the icon.
- `/la-list add` and `/la-list edit` no longer take a `logs` link. Logs links already saved on entries still show, an edit or list move keeps them, and the multiadd file keeps its `logs` column.
- The server watch now notices a downtime on any day, not only in the weekly Wednesday maintenance window: outside that window it checks Thaemine every 2 minutes. When Thaemine goes down outside the weekly schedule, the notification channel gets one `@here` post right away, worded as unscheduled maintenance when the status page shows the maintenance wrench and as "down" when it shows none (no maintenance announced, possibly a crash); the usual back-online post follows. The weekly maintenance works as before, with only the back-online post. A server showing the wrench is now read as maintenance even when the page labels it offline, so `/la-status` keeps the two apart.
- More cards show the character's class icon in front of its linked name: the approver's duplicate card (both characters), the Trusted block card, the `/la-list trust` add, refresh and remove cards, and the below-minimum item level refusal. The hidden-roster name suggestions of `/la-roster` show the class icon instead of the class name, like the `/la-list add` suggestions.
- Approval DMs for `/la-list add` and `/la-list edit` show the character's class icon in front of its name, and the name links to its roster page, both while the request waits and after it is decided. The requester's sent-for-approval card from `/la-list add` and Quick Add shows the icon too. The class comes from the character's saved roster snapshot; a character the bot has never looked up shows without an icon until an approved add fetches its roster.
- A member's note on another member's server entry now goes to the approvers, like `/la-list edit` of that entry. Before, any member of the server could save a note on it at once, and a note replaces the entry's screenshot and logs link and adds roster names to its tracked alts. A note on an entry you added yourself in this server still saves at once.
- `/la-list add`, `/la-list edit` and multiadd offer the new raid Belgardin as `Belgardin Nor`, `Belgardin Hard` and `Belgardin NM`. Unlike the older Normal raids, `Belgardin Nor` stays offered while the raid is new.
- Two people checking the same name at the same moment now share one roster lookup. Before, the second lookup queued behind the first in the scrape worker, could time out there and fell back to a slower route, so the person whose lookup queued second waited longer and got a card without CP or alts.
- An error card no longer fails to appear when the error text is longer than Discord allows; alert text past Discord's embed limits is cut to them. Before, a check that failed with a long error stayed on its progress card ("Reading 1 name against the lists…") with no answer. An error card Discord refuses to show is now logged instead of dropped silently.
- A roster read from lostark.bible now includes every character on it, not only those with a card on the page. Bible renders a card only for characters it updated recently, so an alt not refreshed for a few weeks dropped out: list cards showed it without its class icon, item level and CP, a list add or refresh did not track it, and `/la-roster` neither listed it nor checked it against the lists. Such characters are read from the page's roster data and placed by item level. If Bible changes that data's shape, the bot logs a warning and reads the cards alone.
- The hidden-roster card's **Deep scan** field says the scan ran instead of "Done", since it also shows for a stopped, paused or capped scan; the result card below it gives the outcome.
- `/la-roster deep:true`, and a deep lookup of a hidden roster, no longer reports the deep scan as done, or says nothing, when it could not run; it now says why: the character has no guild, the guild member list could not be read, the character's details are missing, or the scan could not run this time. A lostark.bible outage on a hidden roster shows the Bible-unavailable notice instead of the spelling suggestions, and the hidden-roster card shows **Members** as Unknown, not 0, when the guild member list could not be read.
- When a saved list change (add, Quick Add, edit or remove) cannot show its confirmation card, a short notice says the change was saved, or that the request is waiting for approval, instead of leaving the request looking failed.
- Scan stop reasons on the result card and the completion DM follow the user's language instead of showing English.
- Scan result, progress and completion-DM rows show the class name of an alt known only by its class id, instead of the raw id.
- `roster NameOne` (or `roster: NameOne`) in the configured auto-check channel shows that one character's roster checked against the lists, like `/la-roster` without a deep scan. It posts a working card first, reacts ⚠️ when the lookup fails or lostark.bible has no profile for the name, and is listed in `/la-help`, the welcome pin and the README.
- List approval buttons (add, edit, bulk and duplicate decisions) answer the click before waiting on the database, and the decision claims the request in one database step without reading it first.
- `/la-list edit` in a server answers at once, then reads the language, the server settings and the entry together.
- `/la-list view`, trusted included, shows its first card sooner: the language loads with the list, and the list no longer carries each entry's note history (opening an entry still shows all of it).
- `/la-setup action` suggestions reuse the server's saved setup between keystrokes, refreshed within 60 seconds and at once after a setup change.
- Opening evidence kept as a Discord link no longer hangs when Discord does not answer the link refresh or file check; after 15 seconds the card falls back to the stored link.
- The `/la-roster` deep-scan progress card lists alts like the result card: numbered, and a name containing `]` no longer breaks its link.
- A failed read of a stored language is logged instead of falling back to English silently.
- Character names shaped like a markdown link show as plain text in approval DMs, `/la-list multiadd` previews, bulk summaries and broadcasts, and approval and decision card titles, and multiadd rejects such rows as invalid names.
- When Discord fails to show the confirmation card after a saved `/la-list edit`, `/la-list add`, Quick Add or `/la-list remove`, or after an add request goes to the approvers, the action is no longer reported as failed, and the edit and remove broadcasts still go out.
- `/la-list remove` on an entry that was deleted in the meantime says there is nothing to remove and sends no broadcast.
- Screenshot reads (`/la-check` with an image, auto-check) try the next Gemini model when one returns an empty or blocked reply, and report a failed read when every model does, instead of saying the screenshot held no names. A reply that lists no names still means no names.
- A roster lookup that joins a lostark.bible profile request already in flight now gets that request's outage or HTTP failure instead of treating the character as unknown, and the alt scan's rate-limit retry count includes the shared request's retries.

- The server monitor keeps checking after a restart while a recovery alert is still owed under another container's claim, so an online notice that the stopped container never sent goes out once its claim expires, instead of waiting for the next maintenance window. `/la-status` still shows such a server as online.
- Refreshing a trusted character with `/la-list trust action:add` keeps its saved alts when lostark.bible does not list the roster (the site is down, or the roster is hidden or not found), instead of shrinking the entry to the main alone. A new reason is still saved, and the reply's title reads **Roster kept** instead of **Refreshed**, with a note that the roster was not refreshed.
- Evidence downloads (multiadd rows, `/la-list add`, image sync) refuse a URL whose host or any redirect target resolves to a loopback, private, link-local or other non-public address, including IPv6 forms that carry an IPv4 address, and archive only image bodies; a file served without a specific type is kept when its first bytes are an image. A member-typed multiadd URL that names or resolves to an internal address is no longer fetched, and a non-image response is never posted to the evidence channel; the row keeps its link as before. The check resolves the host before the download, so a DNS server that answers differently on the download's own lookup is not covered. The refusal reads the same for an unknown host and an internal one, and `/la-remote syncimages` counts a refused link as dead at once instead of retrying it.
- A member's server-scoped `/la-list add` that finds a global, unscoped or other-server blacklist entry now goes to the approvers instead of offering **Add to history**, so a member can no longer replace a global entry's reason without approval. A card opened on the member's own server entry refuses the note if that entry has become global since. The `/la-list add` help line and the README describe this approval step.
- The `/la-check` and auto-check details dropdown includes **Select none**, allowing the same character to be selected again.
- Owning a blacklist entry no longer bypasses approval when promoting it from server to global scope or moving another list entry into global blacklist. Alts submitted with the edit remain pending until approval.

- The `/la-list add` duplicate warning now renders both the submitted character and the roster-matched character with their class icon and clickable Lost Ark Bible link. It reuses the roster stat map already loaded for duplicate detection, so the richer card adds no network request.
- The evidence card opened from `/la-list view` no longer repeats **List**. The parent view already establishes Blacklist, Whitelist, Watchlist, or Trusted before the user opens a character, while the shared evidence renderer keeps the field for independent surfaces that still need that context.

Format loosely follows [Keep a Changelog](https://keepachangelog.com/). Dates use the local calendar of each release.

This changelog focuses on user-visible changes, important backend fixes, and structural milestones. Deep implementation notes belong in commit messages or internal review docs.

## Unreleased

### Added
- **Note history on list entries**: a duplicate `/la-list add` (and Quick Add) offers **Add to history**, which saves the typed reason and raid as the entry's latest note instead of only saying it is already listed. On that card each reason shows its own raid beneath it, so the stored raid and the new one read as a pair. The roster fetched for the add is merged into the tracked alts and a new screenshot replaces the evidence.
- **History button**: cards that show a reason (check details, list view, edit result, broadcasts, duplicate cards) count the notes and open the history once an entry has two; it lists every note oldest first with its date, raid and writer, ten per page, only for the clicker.
- Other servers get a `Blacklist · New note · Name` card. `/la-list edit` still overwrites the latest note, and stops without writing if a note lands while the edit is being saved.

### Changed
- The CP field on `/la-check` detail cards and `/la-list view` evidence cards reads `N CP`, like the add, edit and broadcast cards.
- `/la-status` no longer shows a count row (such as **🟢 Online · 1**) above the servers. The headline already gives the count and the bot monitors only Thaemine, so the card lists the servers right after it.
- **Evidence kept as a Discord link opens inside Discord**: entries whose screenshot never went into the evidence archive get the same **View evidence** button as archived ones instead of a link out to the browser. A click asks Discord for a fresh link and shows the image only to the clicker; when Discord no longer has the file, the reply says the screenshot was only a Discord link from outside the archive (which started on 11 Apr 2026). `/la-check` and `/la-list view` say the same in place of "Image link expired". Removal cards and decided approval DMs keep the plain link, since there is no entry left to look up.
- **Duplicate approvals add a note instead of overwriting**: when a member's add matches a listed entry, the approver's **Overwrite** button is now **Add to history**. The request becomes the entry's latest note (the entry keeps its name and earlier notes), the requester is told their report went into the history, and the approver's DM records "Added to history".
- The notice a requester gets when their list add or edit is decided reads like the `/la-list add` card: `Blacklist · Approved · Name`, one line saying what happened, then the list, raid and scope the request asked for. It no longer says "an officer" decided, since approvers are seniors. The report's reason stays off this public card.
- An approver's DM keeps the whole request after they decide. It used to collapse into one line such as "Approved by …"; now every field stays, the title and colour show the outcome, and a **Decision** field names who decided and when. The request card itself says "A member of … asked to add …" instead of "An officer …", and its evidence button reads **View evidence**.
- A member who sends a Quick Add or a `/la-list add` for approval gets the same card: `📨 Blacklist · Sent for approval · Name`, a line saying I sent it to the approvers and will post their decision in the channel, then the request's fields. Quick Add used to answer with one sentence, and `/la-list add` showed the approver's own card with its Approve/Reject footer.
- A decided approver DM keeps a **View evidence** button beside the outcome; it opens the image from the evidence archive, so it works after the request is gone. A request sent for approval shows in blurple until an approver decides it. The decision notice in the requester's channel shows the character's class icon when a roster snapshot has it.
- Cards announcing a list change to other servers are titled like the `/la-list` cards, `Blacklist · Added · Name` (also Removed, Updated and New alts), with a plain one-line headline. An update marks what changed in place, as the `/la-list edit` card does: the old reason or raid struck through above the new one and new alts marked 🆕, instead of a Changes field that repeated both reasons. Its time field shows when the edit happened, not when the entry was added, and CP carries its unit on every row.
- An approved edit's announcement shows the new evidence and logs the approval saved; it used to keep the old evidence button.
- `/la-setup` answers a new auto-check or notification channel with a short title, the channel on the first line, and three fields: the pinned guide, whether cleanup is on, and the command that turns it on or off. The footer says what cleanup does or does not delete.
- Wording pass in en, vi and jp. The check card opens with "Here is what I found in your screenshot check" / "for the names you sent", its quick-time footers no longer praise a screenshot on a text check, and a flagged hit explains itself as "same roster as X, listed under Y" and "read as X, matched to Y" instead of "roster alt → entry" and "OCR → lostark.bible". Quick Add says "Not on any list" and its modal label lists white too. The `check` footer says a link or mention stops the whole check, an image-reader failure no longer blames the screenshot, the duplicate card warns that `/la-list edit` replaces the stored reason, and the English cleanup notices no longer say "overnight" to readers for whom the sweep runs at midday.
- `/la-stats` and `/la-reset` answer only senior approvers, like `/la-remote`. Registering a command only in the owner server is no longer treated as a permission.
- `/la-list edit` on someone else's server-scoped blacklist entry goes through approval; only the entry owner and approvers apply such edits directly.
- `/la-list remove` lists every entry that matches the name, one button each, so a global entry is no longer hidden behind a server entry of the same name; server entries from another guild show that guild's id. Officers and seniors can remove legacy entries that predate ownership tracking.

### Fixed
- `/la-list add` and the trusted roster backfill read a lostark.bible 404 as "no roster" again, and a failed profile read behind a hidden roster as Bible being unavailable instead of "no roster".
- `/la-roster` says the list check failed, not that lostark.bible failed, when a list lookup errors after the roster loaded.
- `/la-list edit image:` refuses a file Discord reports as something other than an image, as `/la-list add` does, and rehosts the image only after the edit passes its checks, so an edit its checks refuse leaves no copy in the evidence channel.
- `/la-check` detail cards escape brackets in the entry name, as the tracked alts list does, so a stored name cannot close its roster link early.
- A `/la-list remove` picker left unanswered for 30 seconds says it expired and drops its buttons, instead of "Removal failed" with a raw error and buttons that no longer work.
- `/la-roster deep` no longer DMs "scan finished" after a first pass that stopped at the candidate limit with a **Continue** button.
- `/la-setup` answers action text such as `constructor` as an unknown action instead of never replying, and `action:set-language` refuses a language it does not support instead of saving English with a success reply.
- A typed name keeps a grave accent next to an `i` (`Nhìu` used to become `Nhü`); only names read from a screenshot get the lobby-font `ü` repair.
- `/la-roster` shows the fetch-failed warning when the blacklist or whitelist lookup errors, instead of a card that reads as "not listed".
- `/la-list add` says lostark.bible did not answer when the roster request fails (403, 429, timeout), instead of "no roster found" with name suggestions.
- The boot backfill of trusted entries skips an entry when lostark.bible fails, so a later boot retries it, instead of saving it for good as a primary-only link.
- `/la-list edit additional_names` refuses any name that is not a character name (2-20 letters or digits, starting with a letter) and lists the refused names, shortened when very long. Such a name used to be saved as an alt without a roster lookup, and a name like `X](https://…)` could put its own link on list cards.
- Tracked alts and the `/la-check` alt preview escape brackets in stored names, so a name already saved can no longer close its roster link early and add a link of its own.
- Quick Add checks the raid like `/la-list add`: a standard raid typed in any case is stored with its standard spelling, and a custom label outside the watchlist is refused.
- The server status monitor stops reading the status page after 2 MiB (the page is about 94 KB) and uses Node's built-in `fetch`; the `node-fetch` dependency is gone.
- A burst of screenshots no longer queues past Discord's interaction window: once 24 reads (`LISTCHECK_OCR_MAX_QUEUE`) are waiting for the image reader, a new screenshot gets "The image reader is busy" right away and is not kept, so it can be sent again.
- `/la-check mode:analysis` with no Analysis model enabled answers "Analysis is unavailable", as `/la-check-mode` does, instead of a generic image-reader failure.
- `/la-status`, `/la-stats` and `/la-reset` reconnect to MongoDB before reading it, so a dropped connection no longer leaves them waiting out the buffering timeout.
- Stronghold scans through the local worker stop piling up requests that wait for queue admission: past the worker's backlog limit they fail at once with the overloaded message, and a waiting request that times out or is cancelled leaves the line immediately instead of after the request ahead of it.
- An old Discord evidence link whose file is gone no longer leaves an empty **Evidence** heading on `/la-check` and `/la-list view`. Discord re-signs such links without an error, so the bot now asks for the file itself and shows the "only a Discord link" explanation when it is missing.
- **Note history under concurrent writes**: an edit landing just before an entry's first note is kept as the original note instead of being dropped from the history; several reports saved on one entry at the same moment all land instead of one reading as "original entry is gone"; an approver's Retry after a half-finished Add to history finds the note it already saved instead of saving the report twice; and an Add to history click that fails before saving leaves the card usable instead of answering that it expired.
- The pinned auto-check guide said whitelist, watchlist and trusted entries are server-only. They are global: every server that uses the bot sees them.
- Notices whose first line names a channel, member or time, such as a notification channel cleanup result, no longer show the raw `<#…>` text in their title; that line stays in the body, where Discord renders it.
- Screenshot OCR runs one job at a time across `/la-check` and auto-check. Checks of different images used to download, encode and send to Gemini in parallel, and nine 12 MiB screenshots at once pushed the process past 512 MiB. A queued job waits before downloading anything, and the OCR timing log now reports the wait as `queue=`.
- A click on the `/la-search` details menu, the `/la-list view` controls or the `/la-remote` pages that Discord had already expired no longer shuts the bot down. Their collectors log the failed acknowledgement instead of leaving an unhandled rejection, which the process treats as fatal.
- `/la-list multiadd` refuses a workbook that unpacks to more than 8 MiB before ExcelJS loads it, and a row whose field runs past 6000 characters, the most `/la-list add` accepts. The 1 MiB upload cap bounded only the compressed file: an 18 KB workbook carried a 16 MiB reason.
- Evidence rehosting and screenshot OCR stop downloading as soon as an image passes their 24 MB and 20 MB limits, instead of reading the whole body into memory first, and rehost downloads give up after 30 seconds. Multiadd rows can point at any image host, so neither the size nor the speed of a response was guaranteed.
- Rehosted evidence images always get a newly signed Discord URL. The refresh read the message from discord.js's cache when it was there, which could hand back a URL whose signature had already expired.
- Whitelist, Watchlist and Trusted index roster aliases with the case-insensitive collation their lookups use, so an alias check reads one index key instead of scanning the collection. The new index is named `allCharacters_ci`; Whitelist and Watchlist keep their old uncollated `allCharacters_1` until it is dropped by hand.
- When `/la-roster` finds a hidden roster, its name suggestions include characters at exactly item level 1700, the floor every other LoaLogs check uses. They used to require more than 1700.
- A cross-server broadcast that fails after a `/la-list edit`, an approved edit or a duplicate overwrite is logged as `[list] Broadcast failed`, as adds and removals already were. Those three paths used to drop the error silently.
- A member's bulk-add Confirm answers Discord at once with the processing card, as the officer path already did. The approval request used to be built first (image rehosts, a pause per row, approver DMs), so a batch of about ten rows missed Discord's 3-second window, the click failed, and the request whose DMs had already gone out was deleted.
- Turning on auto-check cleanup no longer empties the channel within 15 minutes. When the channel already held LoaLogs' pinned guide, the next scheduler tick deleted every unpinned message right away, although both the confirmation and the guide say cleanup runs at 00:00 Asia/Ho_Chi_Minh. Opting in now counts as today's run, so the first cleanup happens at the next 00:00.
- `/la-setup config` answers an `action` it does not know instead of leaving the reply stuck on "thinking". The option only suggests actions, so any typed text reached the command.
- The cross-server card for a `/la-list edit` applied without approval shows the entry as saved: added alts appear in its roster and new evidence replaces the old image. It used to show the pre-edit roster and evidence while its change lines said both had changed. Edits that went through approval were already correct.
- Stronghold alt detection sends the hidden-roster item level lookup through the local worker when the scan does, like its other Bible requests. The lookup used to go out directly from Railway, whose IP Cloudflare blocks, so a hidden roster's item level came back empty.
- Screenshot checks try the next Gemini model when a reply finishes normally but holds malformed JSON, such as a trailing comma, as they already did for a reply without a JSON array or one cut off at the token limit. The check used to stop at the first model; "Gemini returned invalid JSON." now shows only when every model's reply was malformed.
- Quick Add rejects a typed list type other than `black`, `white` or `watch` with an error. Unknown values used to fall back to blacklist, so a typo such as `watchlist` filed the name for the blacklist.
- Bulk-add skip reasons strip status icons without splitting other emoji. No current skip message contains emoji, so this closes a latent defect rather than a visible one.
- Concurrent MongoDB callers share one connection attempt, and reconnects no longer accumulate event listeners.
- Continue-scan claims its session before Discord acknowledgement, preventing duplicate passes even for officers with parallel-scan access. Failed setup releases the session for retry.
- Approval requests now remain stored while a renewable lease protects the chosen decision. Interrupted or transiently failed work can be retried from the same button; stale attempts cannot finalize a newer attempt or reverse a decision that may already have written data.
- Cross-list edits create the destination and remove the source in one MongoDB transaction. A failed step rolls back both changes, and retained entry IDs let pending approvals recognize a move already committed before an interruption.
- An approved list move keeps a newly submitted image URL when rehosting falls back to that URL, instead of silently reusing the old evidence image.
- Trusted protection now checks the complete proposed roster for manual alt edits, pending edit approvals, duplicate overwrites, and enrichment confirmation.
- Approval decisions are claimed atomically, so simultaneous Approve/Reject clicks cannot both execute. A failed Discord acknowledgement leaves the request available for retry.
- Old check and list-view evidence menus recheck current guild visibility before opening a report. List-view evidence uses stable record IDs across refreshes and acknowledges before loading attachments.
- Search and list-view evidence menus include **Select none**, allowing the same result to be selected again while preserving the parent card.
- Visible `/la-roster` results now check watchlist entries, including roster aliases, and show the shared warning card even when no evidence image is attached. Cards follow blacklist, watchlist, then whitelist priority; trusted status remains visible.
- `/la-search` offers report details for blacklist, watchlist and whitelist hits without requiring an image. Details reuse the check card, reload the current entry with blacklist scope checks, and preserve the recorded primary character when the searched name is an alt.

### Changed (internal)
- `loalogs-api` answers 503 when Discord returns a guild page that is not a list of guilds, instead of throwing.
- Railway skips the deploy when a push only touches `cloud/` or root Markdown files (`watchPatterns` in `railway.toml`), and the Docker image leaves `cloud/` out, so web API changes never restart the bot.
- New `cloud/` folder: `loalogs-api`, the Cloudflare Worker behind the upcoming web version. It lists the guilds the bot is in (kept five minutes) and returns the signed-in web user; it has no public URL, and only the web gateway reaches it. It keeps its own `package.json` and tests (`cd cloud && npm test`); the bot never loads it.
- Screenshot OCR logs a name it drops for matching a server name; the filter stays, since Gemini can read the server label in a small room as a player. `handleApprovedEditRequest` no longer takes the unused `requestId`.
- `handleApprovedEditRequest` takes `completeApproval` and `beforeWrite` from every caller instead of test-only defaults, the bulk approval color and `listTypeIcon` use lookups instead of `if` chains, and em-dashes are gone from the README and a utility comment. No behavior change.
- One case-insensitive collation constant (`models/collation.js`) serves every list lookup and unique index, `MIN_TRACKED_ITEM_LEVEL` holds the 1700 floor, one `parseRetryAfterMs` reads Retry-After for OCR and character meta, and scan results and progress count `checkedCandidates` / `attemptedCandidates` without the old `scannedCandidates` alias. No behavior change.
- `/la-stats`, `/la-reset` and `/la-remote` share one senior check (`utils/seniorGate.js`), auto-check answers both full-queue rejections through one notice table, and `/la-check` and `/la-check-mode` share the Analysis availability check. No behavior change.

### Changed
- `/la-roster` no longer stacks a full report card above the roster for each blacklist, watchlist or whitelist hit. The roster card names each hit in one line at the top (`⚠️ **Watchlist:** **Name** · *reason*`) and keeps the severity color, and a **View evidence** button per hit opens the full report, image included, only for whoever clicks it. The click reloads the entry under the clicker's server scope, and the button keeps working after a restart. It replaces the separate 📎 evidence button.
- Removed the evidence card's roster headline mode (`headline`, `viaName`, `attachImage: false`) and its `headlineVia` line, which only the old `/la-roster` card used.
- `/la-list edit`, `/la-list remove` and Quick Add name the requester the way the other list flows do: when Discord sends a member without a display name, they fall back to the server nickname and then the global name instead of the account username.
- `/la-stats` no longer shows a roster cache count: nothing has written the `RosterCache` collection since the list check stopped caching rosters, so the line always read 0. The model is gone, along with the `LISTCHECK_ALT_ENRICHMENT`, `LISTCHECK_ALT_ENRICHMENT_LIMIT`, `LISTCHECK_ALT_ENRICHMENT_CANDIDATE_LIMIT` and `LISTCHECK_ROSTER_LOOKUP_START_SPACING_MS` settings, which nothing read. Unused exports, options, return fields and locale keys were removed with them.
- `/la-reset` is registered only in the owner server and listed in `/la-help` there. The status it clears is shared by every server and decides when the owner channel gets its `@here` online notice, so a reset from any server just before the servers came back used to skip that notice. Other servers lose the command once the bot restarts and re-registers its commands.
- When a Discord shard has neither resumed nor re-identified ten minutes after it started reconnecting, the bot exits with code 1 so Railway restarts it, the same recovery the 60-second login watchdog already uses at startup. Shorter outages are left to discord.js, which resumes on its own. The reconnect logs also show how long each shard took to come back.
- The `/la-list edit` success card follows the `/la-list add` card: the title carries the list icon and character name, a hero line names who edited and what changed, and the List, Raid, Scope, Server, ilvl and CP fields, reason, tracked rosters, evidence download link and an **Edited by** footer match the add card. Changed values are marked in place with ✏️ and the old value struck through, and new alts carry 🆕, so nothing is shown twice. Roster stats come from stored snapshots, so an edit makes no Lost Ark Bible request.
- The `/la-list remove` card drops its "Successfully removed" list line and the re-add footer. The Artist line names the removed character with its class icon and Bible link, the reason field reads **Reason** (one line per list when several are removed), and **Tracked rosters** lists the whole roster with the removed character first, as the add card does. A card that removed nothing no longer opens with a "removed" line.
- The `/la-list add` success card drops the **Links** field (Roster, Logs, Evidence logs). Its **Evidence** heading now carries a short line with a download link to the original screenshot. Evidence logs saved on the entry still show in `/la-list view`, `/la-search` and `/la-evidence`.
- Single, overwrite, and bulk approvals now share their access and lease lifecycle. Removed the obsolete consume-on-read path and unused processing-button builder while retaining the durable retry flow.
- Removed the filter footer from search result cards. The existing item-level and class filters still apply.
- Tests that matched `guildSetup.js` source with regexes, rebuilt the expected output with the code under test, or repeated another file's case now call the real code or are gone. `/la-setup` language, auto-channel, repin and the Manage Server guard run through their handlers with stubbed Discord and MongoDB, and the Stronghold scan limit is tested through `reserveStrongholdScanForInteraction`. The suite has 721 tests.
- Comments and JSDoc that described behavior the code no longer has now match it: who may run `/la-list remove` and `/la-list enrich`, when `/la-list add` and `/la-list edit` skip approval, the enrich success card layout, scan backoff bounds and several return types. `ocr.js` and `visibleDeepScan.js` are reindented and two setup files lose a UTF-8 byte-order mark. No behavior changes.
- Comments that told how the code used to look (release numbers, commit hashes, "the old card", "the previous inline copy") now state only what the code does and why. The measurements behind the deep-scan cap and concurrency stay.
- The 34 calls that passed a language to `createArtistEmbed()`, which takes no arguments, no longer pass one. The `artistVoice.js` seam itself stays.
- Slash-command descriptions stay English-only: the Vietnamese and Japanese command locale files, which nothing registered with Discord, are gone. The screenshot mode labels (Daily, Analysis) they also held moved to `dialogue.check.modes`, so mode messages read the same in every language as before.
- `buildAlertEmbed` and `buildNoticeEmbed` no longer take a `lang` option: its only use was an argument to `decorateArtistEmbed`, which takes the embed alone. The `artistVoice.js` seam is kept as the one place every card is built through.

### Added
- Dimensionalist, the new specialist class (Bible ID `dimension_master`), has its class icon: the bot uploads it as an application emoji on its next start, cards show it beside the character like the other classes, and `/la-search` class autocomplete offers it. It counts as DPS.
- Screenshot OCR now has per-user Daily and Analysis modes. `/la-check-mode` views or saves the default; `/la-check ... mode:analysis` overrides one request. Daily uses only Gemini 3.1/3.5 Flash-Lite, while Analysis restores 3.8 Flash ahead of 3.7/3.6/3.5 Flash. Model failover, correction passes, and cached results stay within the selected profile so routine uploads cannot consume Analysis quota automatically.
- The check-result card says how long it took: **⏱️ PHÂN TÍCH 4.2s** / **⏱️ TOOK 4.2s** / **⏱️ 解析 4.2s**. The stopwatch is deliberate rather than the clock face the cards use for "added at": 🕐 marks a moment, ⏱️ marks a duration, and ⏳ was already taken by waiting states. OCR has always timed its own phases into console logs, but nothing reached the person watching the progress message. The clock is wall-time from the moment the request is picked up, which includes the OCR that runs before the progress message even appears. It is measured in the handlers rather than threaded out of the OCR service, so the figure is the wait someone actually sat through rather than a sum of internal phases.
- On a compact card the elapsed line speaks instead of labelling: *"Đọc xong trong 3.2s, ảnh này rõ nét ghê~"* for a fast read, *"Hết những 30.2s, xin lỗi để cậu chờ"* for a slow one. The uppercase `PHÂN TÍCH 30.2s` was borrowed from the full footer, where it has `// AN TOÀN` and `NGUỒN db…` as peers; alone under a sentence-case card that opens with "…cậu gửi nè" it read as a fragment of a different card, and a bare number at 30s is close to a complaint nobody acknowledges. Tone follows the wait through three `tPick` pools, the same shape the cleanup notice already uses for volume. Typed slash checks keep the terse label, because there it is among its own kind.
- Compact check cards get that one line and nothing else. Auto-check and image-driven slash checks deliberately drop title, footer and timestamp because the rows already carry status and counts; elapsed time is the one fact those rows cannot carry, so it comes back alone rather than restoring the whole chrome. Typed slash checks keep their full footer and slot the timing between the status kicker and the hint. A check with no measurement, or a clock that ran backwards, prints nothing.

### Changed
- The three hand-rolled copies of the inline-row padding rule now call `padInlineRow` instead: `/la-list edit` success, the trust success card, and the evidence card. All three already behaved correctly, so nothing renders differently; the rule simply lives in one place now. `/la-status` keeps its own loop on purpose and says why in a comment - its padding is structural rather than cosmetic, forcing a row break before the per-server grid, so it has to run even for two badges where the shared helper would correctly leave them alone.

### Changed
- Every `/la-help` label carries an icon. The overview groups always had them, but both detail sections behind the dropdown were bare, so drilling into one felt like leaving the card family. The two section titles borrow the icon of the overview group they belong to (**📦** for multiadd, **👑** for syncimages), so the trail stays visible when you drill in, and two labels reuse vocabulary the bot already has rather than inventing more: **📎** is Evidence everywhere else, **⚠️** is the warning glyph. `📊` was deliberately not used for "template columns" despite fitting, because it means ilvl on every card.
- `test/locale-invariants.test.js` asserts that every `name` and `title` under `help` opens with an icon, in all three locales.

### Changed
- The hidden-roster card from `/la-roster` opens with what cannot be seen, then lays out what the guild page still gave up. Guild, members, **🌍 Server**, Stronghold, roster level and deep-scan state were a paragraph of prose; they are six labelled facts, so they now fill two whole rows as badges. That paragraph was the last place a `**Server:** \`X\`` line sat among fields; the visible `/la-roster` card still carries one, deliberately, because that card is a numbered character list with no field grid to move it into. Each blacklist or whitelist hit becomes its own field, and its rows carry a class icon, a linked name, ilvl and a badged raid rather than bold plain text with the raid in square brackets - whoever reads this card is deciding on a raid invite, and that is what the decision needs.
- `buildHiddenDescription` is replaced by `buildHiddenFields`, which returns embed fields instead of one joined string.

### Fixed
- The `/la-list remove` card records **who removed an entry and when**. It carried neither, so a removal - the one action in the bot that cannot be undone - left no trace of who took it out, while the card that adds an entry has always shown "added by" and "time added".

### Changed
- The `/la-list remove` card is written as a receipt. Once it is sent, nothing about the entry is left in the database, so the reason it just deleted gets a full-width field of its own rather than an 80-character crop on a list line - Artist says outright that the copy is there in case it is needed again. Removing from two or more lists keeps the per-line crop, because there is no single reason to lift out. The alt rows go through the shared renderer, so they carry a class icon, ilvl and CP instead of being bare comma-separated links, and the footer offers `/la-list add` to rebuild rather than `/la-list view` to confirm.
- `buildRemoveResultCard` is exported. It used to be a closure inside the command handler, which is why the card had no test coverage of its own.

### Changed
- The `/la-list enrich` success card is now a record of the hunt rather than a line confirming a save. The count moves into the title as a delta (**Ainslinn · +3 alt mới**), the scan that produced it moves above the title into the embed author line (**Stronghold scan · Bullet Shell**), and what the scan cost becomes three badges - scanned, alts found, roster hidden. Artist speaks one line instead of a paragraph restating the title, drawn from a different `tPick` pool for one alt than for several. The footer answers the question that follows "+3": how many the entry tracks now.
- `buildAlertEmbed` accepts an `author` line. It suits the context a result came out of, leaving the title free for the result; Discord renders no markdown there, so it takes plain text only.
- The enrich confirm handler reads the updated entry back once and shares it between the broadcast and the success card. It used to fetch only when a broadcast was wired up, which is why the card could never state a running total.

### Changed
- The `/la-list add` "already in the list" card is built around the decision the officer actually has to make. It now shows **📝 Lý do đang lưu** and **✏️ Lý do cậu vừa gõ** as a pair of full-width blocks at the top, so they can see at a glance whether their information adds anything and therefore whether to go run `/la-list edit`. Previously the card showed only the stored reason, and comparing meant scrolling back to their own command.
- That card's opening sentence follows the `/la-check` headline: "X chung roster với Y, và người này đã nằm trong Blacklist rồi", both names carrying their class icon and Bible link. It closes by saying nothing was saved, which the old wording left implicit.
- **🔍 Kiểu trùng** is gone from that card and **🌍 Server** takes its slot. The opening sentence already says whether this was the same name or a roster alt, so the field only restated it in other words. Raid moves up into the grid, which lands it on exactly six inline fields and two whole rows; it used to trail after the full-width reason on its own, where Discord stretched it across the card.
- `buildDuplicateAuditFields` and `appendDuplicateAuditRow` are removed. Both existed to pad and append a fixed audit row, which the shared `padInlineRow` now handles for the whole grid at once.

### Added
- Notification channels now have the same managed lifecycle as RaidManage: `/la-setup` posts and tracks a pinned guide, can refresh that pin, can run an immediate cleanup, and offers a separate opt-in cleanup schedule every 30 minutes. Cleanup preserves every pinned message plus both managed guides when auto-check and notifications share one channel, refreshes the notification guide after the sweep, and leaves a five-minute cleanup notice. Existing notification embeds and the auto-check cleanup preference are unchanged.
- `Guardian Raid` is now a canonical raid option for `/la-list add` and `/la-list edit`, including blacklist entries. The shared raid catalog also carries it into the multiadd spreadsheet dropdown and validation.
- Artist now leaves a sign after the nightly auto-check sweep. The cleanup previously logged to console and posted nothing, so an emptied channel could not be told apart from messages going missing. The notice scales its tone with the volume cleared (1-5 / 6-20 / 21+), with four phrasings per bucket per language. Unlike the RaidManage notice it does not self-delete, because a five-minute sign posted at 00:00 would be seen by nobody, and an empty sweep posts nothing at all.
- `tPick(key, lang, vars, opts)` alongside `t()`: a key whose value is `{ variants: [...] }` resolves to one member at random, everything else passes through unchanged. Pools are objects rather than bare arrays because bare arrays here already mean "multi-line block" (the welcome-pin fields, the help groups).
- `test/locale-invariants.test.js`: key-set parity across en/vi/jp, per-key placeholder SET parity, variant-sibling parity, pool shape, and no em-dash.

### Added
- An embedded evidence screenshot now gets a **📎 Evidence** heading above it, on every card that shows one inline: check detail, evidence detail, `/la-list add` success and its approval card, and `/la-list edit` success. Discord gives an embed image no caption of its own, so it used to run straight on from whatever field came last, usually the roster list. The heading stands alone with no caption line under it - the image is directly below, and a sentence saying so only restates what the reader can already see. Cards that put evidence behind a button are untouched, since there is no image on the card to caption.
- The list-change broadcast carries **🌍 Server** too, and its inline metadata pads out to whole three-column rows. With four fields (Raid / Added / ilvl / CP) Discord left CP alone on a second row and stretched it across the card; `padInlineRow` in `utils/ui.js` is now the one helper every card uses for this.

### Fixed
- The `/la-list add` duplicate warning now uses the empty sixth inline slot for **Server**. The flow reuses the roster it already loaded before duplicate detection, so this adds no additional Bible, database or ScraperAPI request; hidden/legacy results without a known Server retain the alignment spacer.
- Vietnamese `/la-check` roster previews now label the plural character row as `alts:` instead of the singular `alt:`.
- Rich `/la-list view` pages no longer slice the 4,096-character description in the middle of a custom emoji or roster link. The renderer preserves all eight entries and uniformly steps the alt preview down from three to two, one, or zero only when needed; an intact heads-only form is the final safety fallback. The same whole-token fitting protects the unpaginated Trusted view.
- List-check alt previews no longer lose their class icons on legacy list entries whose roster names exist but whose per-alt `RosterSnapshot` rows were never stored. The check first uses the existing batched snapshot read, then runs exact name-search only for the three alt links the card will actually display, with ScraperAPI explicitly disabled. Successful class/ilvl metadata is persisted under the roster entry, so the repair costs one lightweight pass and later checks return to the DB-only path.
- `/la-check` enrichment no longer throws away the server the roster page just reported. It reshaped each record before saving and kept only the name, class, ilvl and CP, so a page it had already paid for was scraped for nothing. This was the only free source of one: the name-search endpoint it falls back to answers with three columns (name, class, ilvl) and carries no server at all.

### Fixed
- The list-change broadcast could never show a server, even after it gained the field. Its stat map is built by `normalizeRosterStatRecord`, which rebuilds each record from a fixed list of five keys, so `world` was dropped no matter what fed it in - the cached snapshot, the caller's roster, or the self-healing fetch. A test that builds the map by hand does not exercise that normalizer, which is why the field looked correct in the suite and blank in Discord.

### Added
- The `/la-list add` success card shows **🌍 Server**. The add flow reads the roster page itself, so the server is already in hand when the card is built. A blacklist add reaches four inline fields (list, raid, scope, server) and pads out to whole rows; a whitelist or watchlist add has no scope field, so its three fit one row and stay unpadded.

### Changed
- The blacklist result card shown above `/la-roster` now swaps **CP** with **Added**, while **Server** keeps its existing place. Its inline grid reads `Raid / CP / ilvl` followed by `Added / Server`.
- `/la-list view` now shows eight characters per page instead of ten, leaving more room for class icons, linked names and alt previews before Discord's embed limit while keeping every row intact.
- `/la-list view` loads its list collections and compact `RosterSnapshot` projection in parallel, then sends one complete page instead of showing bare names and editing class icons in 1–2 seconds later. The production projection is about 250 KiB for 2,048 snapshots and overlaps the slower list read, so this removes the visual jump without restoring the old evidence-fetch bottleneck. Page navigation reuses that stat map; only explicit Refresh reloads it. No lostark.bible or ScraperAPI request is involved.
- `/la-list view` removes the per-entry evidence link from its compact rows because the evidence dropdown directly below already opens the complete detail card. Rehosted evidence is now resolved only when that dropdown is used, eliminating up to eight unnecessary Discord message fetches whenever a list page opens. The redundant page-summary line is gone too because the controls immediately below already show the current and total page.
- Typed `/la-list view` pages stop repeating their list icon before every character: the title and border already establish Blacklist, Whitelist, Watchlist, or Trusted. The marker remains on each row in `view all`, where it is necessary to distinguish entries from different lists; class icons remain in every view.
- An indirect list hit no longer repeats the character named by `via` in the alt preview beneath it. That character is already the link back to the owning list entry; removing it leaves all three preview slots for actual sibling alts and recalculates the `+N more` count from the filtered list.
- List-check results keep the reason and raid together on their detail line, then move an indirect `via` character onto its own following line. Direct list hits do not gain an empty or redundant `via` row, while long reports no longer bury the link back to the character that owns the list entry.
- The list-hit card `/la-roster` prints above a roster carries **🌍 Server** too, which squares its grid: it had four inline fields, so CP sat alone on a second row with nothing beside it. It deliberately stays at five and does not show Added by, because the searcher is being warned about the character, not told who filed the entry. `/la-roster` now stamps the server onto the characters it parses rather than only onto the rows it saves, which is what lets the card read it at all.
- The **🌍 Server** field reads across the whole roster instead of one character's own row. The server belongs to the roster rather than the character, so any sibling that has been scraped answers for all of them. That matters because an entry which already has class and ilvl never triggers another lookup, and would otherwise read "not available" forever no matter how many times it was checked. Applies to the `/la-check` detail card and the list-change broadcast, which already hold every sibling's snapshot to print their class and ilvl. A server found this way is rendered, never written back, so a wrong read costs one card rather than a stored row.

### Added
- `RosterSnapshot` stores the server (`world`), written by both `/la-roster` and the roster fetch behind `/la-list add` and the checks. It is only written when known, so a scrape that could not read it never blanks a value an earlier one stored, and older snapshots simply have none until their next fetch.
- The check-result detail card gained a **🌍 Server** field, which also completes its second inline row: Added by used to sit next to CP with an empty third slot, so Discord stretched the pair across the card. Its roster list now counts the entry itself and is labelled 🧬 Danh sách roster, matching the evidence and broadcast cards it sits beside.
- `/la-roster` names the in-game server the roster belongs to: **🌍 Server: `Thaemine`**, above the top-character line. lostark.bible calls the field `world` and embeds it in the same SSR payload the page already carries stronghold and guild in, so reading it costs no extra request. The line is omitted when the page does not report one.

### Changed
- The Vietnamese label for the roster field reads "Danh sách roster" instead of "Các roster đang track", on both the broadcast card and the `/la-list add` result. No plural "s": Vietnamese does not mark plurals with a suffix, and the roster card already counts in the singular ("14 character"). English and Japanese keep their own natural wording.
- Every character name on a list-check row now carries its class icon, not just the one that was searched. The entry a row matched through and the alts beneath it were the bare names sitting next to an icon-led name; the check service loads their snapshots in one extra query after the identity set is final. A legacy visible alt without a snapshot gets one bounded direct-search repair, while an unavailable or ambiguous name still degrades safely to a bare link.
- `/la-status` puts the status glyph on the server's field label rather than its value, so the per-server grid reads like every other card (icon on the label, the value as a badge). The summary counts above it pad out to a whole row so the grid starts on a line of its own.
- The hidden-roster suggestion list gains the 🔍 its twin on `/la-list add` already had; both render the same field from the same locale key.
- The list-check result rows (typed `check <name>` and the screenshot path) follow the same grammar as the rest: CP carries its unit inside the badge (`≈4089.17 CP`), the raid is a badge rather than bracketed text, and every character name links to its roster page - the checked name, the entry it matched through, and the alts beneath it. Previously only the alts and the matched entry were plain text sitting beside linked names.

### Fixed
- Embed titles render no markdown, so a notice whose first line carried bold or code marks reached the user with the literal `**` showing. The list-check progress card ("Read **1** name · checking the lists…") was one of them. `buildNoticeEmbed` now strips inline emphasis when it promotes that line into the title, which covers every notice in the bot rather than one string.

### Changed
- The `/la-search` card stops saying the same thing twice: the result count moves into the title, so the description opens straight into the results, and the per-list breakdown only appears once there is more than one hit. Its footer drops the data sources ("Characters: lostark.bible · Lists: bot database") and the timestamp Discord already prints beside the bot name, leaving just the filters that actually shaped the result.
- The stronghold-scan result card and the scan-completion DM render their alt rows through the shared `formatAltLine` as well. They were the last two hand-rolled copies of that row, and the reason neither carried the CP badge.
- Swept the rest of LoaLogs for the problems this session kept finding. `/la-search` badges its CP and raid like every other surface (`≈4089.17 CP`, `Kazeros Hard`) and renders the matched entry behind "via" as a real character - class icon and roster link - instead of bare bold text. The evidence card's roster field now includes the searched character itself and is labelled 🧬 tracked rosters, matching the broadcast card and the roster card printed beside it. The trusted-block and trust-removed cards give their reason the full width and icon-label their fields.

### Fixed
- Picking an entry from the `/la-list view` evidence dropdown showed only a "no evidence attached" notice when that entry had no screenshot, hiding its reason, raid and tracked roster along with it. The card renders either way and says the evidence is missing, the same fix `/la-roster` needed.
- The trust result card gives its reason the full width too, and pads character + added-by into a whole row, so a sentence no longer wraps inside a third of the card.
- The enrich result card renders its new-alt rows through the shared `formatAltLine` instead of a local copy of the same line. The copy is why that card never picked up later changes to the row, the CP badge among them.
- The multiadd approval summary's 👤 approved-by label gains an icon, matching every other label in the card family.
- The `/la-list edit` result card gives its reason the full width instead of squeezing prose into a third of the row, icon-labels every field (👤 name, 🗡️ raid, 📝 reason, 🔁 changes), and pads name + raid into a whole three-column row.
- Change lines now read as values rather than quoted text: `🗡️ **Raid:** `N/A` → `Kazeros Hard`` with an icon per kind of change (reason, list, raid, logs, evidence, scope) and no leading bullet.
- The list-change broadcast for an edit now carries those same change lines. It used to say only that someone had edited the entry, which left every reader to diff the card against their memory of the previous one. Edits routed through the approval or overwrite paths do not build a change list, so their broadcasts stay as they were.
- When `/la-roster` finds a list entry through a roster alt rather than the name that was typed, the notice card now names both sides: "**Tenshi** chung roster với **Hanako**, và người này đang nằm trong **Blacklist**". Previously the card announced only the entry it matched, leaving the reader to work out how that character related to their search, and the old status line went the other way and claimed the searched name itself was listed.
- Auto-check `repin` now clears every non-pinned message before posting the replacement guide, even when the daily cleanup schedule is disabled. Existing pins remain protected, the action requires `Manage Messages`, and `notify-repin` keeps its guide-only behavior so notification history is not erased accidentally.
- A blacklist or whitelist hit on `/la-roster` no longer repeats itself inside the roster card. The notice card above it already names the list, the raid and the full reason, while the status line carried a truncated copy and pushed the roster's own summary line further down. Trusted keeps its line, because a trusted match has no card of its own.
- Mongo monitor claims now use Mongoose 9's `returnDocument: 'before'` option instead of deprecated `new: false`, preserving the existing pre-update-document semantics without startup warnings.
- CP now carries its unit inside the badge everywhere a character row shows one: `≈4089.17 CP` instead of `CP ` followed by a separate badge. This matches the `/la-roster` roster rows and makes one badge equal one labelled value. Fields that already have a ⚔️ CP label keep a bare value, so the label is never said twice.
- A list hit on `/la-roster` now renders as a notice card in the same shape as a list-change broadcast: title names the list, one Artist line names the character, and the evidence screenshot moves behind a 📎 **Xem evidence** button instead of being embedded full width. That card also renders when an entry has no evidence at all; previously the whole card was gated on an image existing, which hid the reason, stats and tracked alts along with it.
- The evidence card (shared by `/la-roster` list hits, `/la-list view` detail, `/la-evidence`, `/la-search`, and the approval evidence button) now speaks the same grammar as the `/la-check` detail card. It takes an optional `statMap`, which turns its tracked-alt rows from bare links into class + ilvl + CP rows and adds 📊 ilvl / ⚔️ CP slots for the entry itself. 👤 Added by moves from the tail of the card into the inline grid beside CP, and the grid pads to whole three-column rows so a lone trailing field is never stretched to full width.
- `/la-roster` passes the roster it just fetched into that card, so a blacklist or whitelist hit is now as informative as the same entry seen from `/la-check`. The other four callers pass no `statMap` yet and render exactly as before: the stat slots are skipped rather than filled with "N/A".
- The `/la-roster` result card drops its footer. "Source: lostark.bible - run /la-roster again to refresh" restated the command the reader had just run, and the footer timestamp repeated the message timestamp Discord already prints next to the bot name.
- One code-wrap rule across every list card: fixed tokens and numbers (raid, ilvl, CP) render as `code`, while prose, links and timestamps stay plain. Raid was wrapped on the broadcast, check-detail, approval and add-success cards but not on the duplicate or `/la-list edit` success cards; CP was left plain on both grids where it sits directly beside a wrapped ilvl, even though the tracked-alt rows below it already wrapped the same value. The duplicate card's scope tag loses its backticks instead of gaining more: `[Toan cuc]` is already set apart by its brackets and its field label. Timestamps deliberately stay unwrapped, since backticks would print the raw `<t:UNIX:R>` rather than letting Discord render it in the viewer's locale.
- The two remaining `/la-list add` rejection cards pick up the same field icons. **Item level too low** gains 🎯 character, 📊 item level, 📉 minimum, 📒 target list, and two spacer slots: its fourth field used to sit alone on a second row where Discord stretched it to full width. **Roster not found** gains 🔍 on its suggestion list, and each suggestion now resolves its class through `getClassEmoji`, so the rows become icons on their own the day `CLASS_EMOJI_MAP` is filled in (every entry is currently empty).
- The "already in the list" card from `/la-list add` now labels every field with an icon, matching the success card the same command shows when a name does go in: 🔍 match type, 🧬 matched name, 🌐 scope, 📝 existing reason, 🗡️ raid. Only Added by / Time added carried icons before, so the two halves of the card read as different designs.
- Artist's copy no longer reads like system output with "I" bolted on. Roughly 105 strings across en/vi/jp were rewritten so the bot says things the way a person would: `OCR completed but found no valid character names` became `I read the image fine, but none of it looked like a character name`, and `Ignored 3 extra names (limit: 8)` became `I skipped 3 extra names - I can only take 8 at a time`. Engineer vocabulary (OCR, malformed, values, entry, row, database) is gone from the check, evidence, quick-add and broadcast surfaces, and the four broadcast headlines lose the one-template-with-the-verb-swapped shape. Every fact, placeholder and command reference is unchanged.
- Cleared the last third-person self-references: `dialogue.evidence` still said "LoaLogs may no longer have access to its storage channel" and cited "the LoaLogs evidence archive", which the earlier setup-voice pass had missed.
- The two list-check progress notices rotate between four phrasings each. They are the most-seen strings in the bot, one per screenshot check and one per typed check. The result-card footer tips are deliberately left alone: they are instructions, and instructions should stay stable so people learn them.


### Added
- Auto-check text input now documents and regression-tests both multi-name forms used by the roster team: `check NameOne NameTwo` and `check NameOne, NameTwo` (up to 8 unique valid names). Check result cards expose a **View details** dropdown for every blacklist/watchlist/whitelist hit, even when no evidence image was attached. The selected detail uses check-specific title/headline copy plus the broadcast metadata grid: Reason; Raid / Added / ilvl; then CP / officer-only Added by on one row; rich tracked alts; and the evidence image at the bottom. It describes the current list match instead of incorrectly announcing that the entry was just added. Snapshot enrichment on click is DB-only, so opening details never starts another Bible/worker request.
- Auto-check channel housekeeping. `/la-setup` gains a `repin` control and a guild-language control; `GuildConfig` now tracks the welcome pin and a daily cleanup cursor. The welcome embed introduces Artist as a passerby and explains the daily cleanup, fits Discord's embed limits in vi/en/jp, and a repin persists the fresh pin BEFORE deleting the tracked + orphan pins (rolling back the fresh message and keeping the old pins if the DB write fails). A daily cleanup scheduler then deletes every non-pinned message in that channel: it only touches guilds that have configured `autoCheckChannelId`, verifies the fetched channel belongs to that guild, skips pinned messages, claims each Vietnam day (00:00 Asia/Ho_Chi_Minh) exactly once via an atomic `findOneAndUpdate` so a repeated scheduler tick cannot double-delete, releases the day claim if any deletion fails, and runs on a single overlap-safe timer.
- Evidence broadcasts carry a compact refreshable button for rehosted images (legacy direct URLs keep a plain link fallback). The handler acknowledges before refreshing, returns the full image privately, and says so plainly when the archived evidence is gone.
- `utils/artistVoice.js`: the shared alert embeds now carry the Artist identity without overwriting operational footers.
- `services/roster/rosterSnapshots.js`: `upsertRosterSnapshots` writes one normalized bulk update per roster character, and is a no-op for an empty roster.
- `/la-list enrich` now broadcasts to the guild notify channels when you Confirm the discovered alts, mirroring the `/la-list add` / edit cards. New `enriched` action in `broadcastListChange`: a bespoke headline (`X gained N new tracked alts in <List> [Local] via enrich · now M tracked.`) plus a `🆕 New alts` field rendered through the shared tracked-alts renderer so each new alt carries its class icon + item level (class/ilvl ride in from the scan session, so it works even before RosterSnapshot has them). Deliberately does NOT name the officer who ran it. Fires only when ≥1 new alt is actually appended; best-effort (a channel failure can't break the Confirm). `renderTrackedAltsField` gained an optional `label` param for the reused field. 153 tests green.
- Horizon raid added to the raid list (`models/Raid.js` RAIDS) with its three level tiers - `Horizon Lv1`, `Horizon Lv2`, `Horizon Lv3` (mirrors the RaidManage Horizon Level 1/2/3 catalog). Flows automatically to the `/la-list add` raid dropdown and the `/la-list multiadd` Excel template + validation since RAIDS is the single source of truth. 11 raids total; Excel inline-validation formula is 123/255 chars. 151 tests green.

### Changed
- Screenshot list-check latency is now bounded by the existing 8-name / 3-worker limits: ambiguity lookups run with bounded concurrency, duplicate name/prefix searches share one request-local in-flight cache across OCR and enrichment, and successful metadata snapshots persist in one bulk write instead of one write per name. A deterministic 60ms-per-search benchmark reduced the 8-name refine path from 573ms to 224ms and the valid-empty recovery path from 15 requests / 1058ms to 8 requests / 557ms. Overflow OCR names remain available for the existing ignored-count UI.
- Welcome pin + setup notices presentation pass. The pinned auto-check guide grows from 4 to 6 fields: a four-list glossary (blacklist/watchlist/whitelist/trusted), a new `🌐 Global vs server` scope field (blacklist entries are global = shared across every server using the bot, or server-only; whitelist/watchlist/trusted are always server-scoped), and an officer-tools field (Quick Add, `/la-evidence public`, `/la-roster deep`). The pin title stays byte-stable so `isOwnedWelcome` pin detection keeps matching (vi/en/jp). Every `/la-setup` confirmation notice now speaks in Artist's first person (drops third-person "LoaLogs will/has...") and points at the consolidated `config action:<choice>` syntax instead of the dead `/la-setup <subcommand>` forms; the `/la-help` Server Setup group and the README command table are rewritten to match. The check-result card sources its color from the shared `COLORS` tokens instead of duplicated hexes (no visual change). Embed identity stays Minimal: `decorateArtistEmbed` remains an intentional no-op, so the polish is copy + consistency, not a repeated badge. Guard tests cover the pin structure, the check-card colors, and the setup-notice voice + live command refs. 233 tests green.
- /la-setup is now one action command instead of eight subcommands: `/la-setup config action:<show|set-auto-channel|set-notify-channel|set-language|set-default-scope|cleanup-on|cleanup-off|notify-on|notify-off|repin> [channel] [language] [scope]`. `action:show` is the status hub (channels + source, global/server default scope, notifications on/off, daily cleanup on/off + last run, language, pin jump). The action autocomplete only offers the toggle that changes state (once cleanup is on, only cleanup-off shows), so the picker itself signals current state, and every toggle reply points back to action:show. The eight old subcommands (/la-setup autochannel, ...) are removed; slash re-registration drops them on deploy.
- Artist now speaks as the host of the auto-check channel. The pinned welcome no longer casts Artist as a passerby who "left a sign behind" while narrating the bot as "LoaLogs" in the third person; Artist greets the channel, explains the check flow in first person (`I react with 🔍`, `I delete every non-pinned message`), and keeps the same embed anatomy and every fact (8 names, four list types, Quick Add, the 00:00 Asia/Ho_Chi_Minh sweep, pinned survival, the command list). The same first-person rule is swept across the `/la-language-switch` copy: thirteen strings in vi/en/jp, `{flag}` and `{label}` preserved. Copy only - `utils/artistVoice.js` stays an empty seam and no production code changed. A regression guard now asserts the welcome embed speaks in first person and contains no third-person "LoaLogs" in any language. 211 tests green.
- List models consolidated onto one shared document shape: new `models/listEntrySchema.js` exports `createListEntrySchema({ scoped })`, and Blacklist / Whitelist / Watchlist now build from it instead of each redeclaring the same 15 fields. Index specs are preserved exactly (Blacklist keeps its compound `{name, scope, guildId}` unique index with the `en` / strength-2 collation, the other two keep their name-only unique index, and all three keep `{allCharacters: 1}`), so no Mongo index migration is needed. `broadcasts.js` likewise extracts `sendEmbedToChannels()` in place of three duplicated fetch/send/catch loops, and `listEntryMap.js` absorbs the shared entry lookup. Net -273 lines. 161 tests green.
- Plain-embed polish pass, aligned with the `/la-list add` result-card anatomy (icon title with the headline count, one-line hero, emoji fields, footer tip) - no HUD kickers. `/la-help` overview rebuilt from a 25-line description wall into intro + one field per command family (📡 Server Monitoring · 🔍 Roster & Search · 📒 Lists · 📦 Lists Trust & Bulk · 🖼️ Screenshot Check · ⚙️ Server Setup · 🌐 Personal, plus 👑 Owner Server Only inside the owner guild); locale shape `help.overview.lines/ownerLines` -> `intro` + `groups[]` + `ownerGroup` across vi/en/jp, longest group (Lists EN, 488 chars) well under the 1024 field cap.
- `/la-list view`: total count moves into the title (`🔍 All Lists · 47 entries`), the description header slims to page context (`Page 1 / 5 · showing 10`); trusted view gets the same title shape (`🛡️ Trusted Users · 14`) and its footer now carries the manage hint instead of repeating the count. Unused `listView.summary.typedEntries` key dropped from all three locales.
- `/la-stats`: bare author line replaced by a `📊 Bot Statistics` title + one-line hero; the refresh hint folds into the footer (`Officer-only · ephemeral · re-run /la-stats to refresh`).
- Multiadd: preview title carries the row count (`📋 Bulk Add Preview · 12 rows`); bulk summary title carries the outcome (`📋 Bulk Add Complete · 12/15`), the redundant bare-number Added/Skipped/Failed 3-up is dropped (each detail field header already shows its count, now with ✅/⚠️/❌ icons), and the footer gains a `verify with /la-list view` tip. 151/151 green.
- List-check output (`/la-list check` + auto-check) restyled toward an Endfield-HUD frame, English-first: an author kicker carries the mode + name count (`// AUTO-CHECK · 8 NAMES` / `// LIST CHECK · N NAMES`); the title now IS the outcome breakdown (`⚠️ 1 · 🛡️ 2 · ❓ 5 not listed`, leading emoji = strongest outcome) so the redundant count + `Outcome:` lines are dropped; the footer is a status line (`// FLAGGED n` or `// CLEAR` · tip · source); CP renders as a mono chip like the item level. Per-name lines (status icon + class emoji + name + ilvl + via/reason/alts) and the Quick Add dropdown are unchanged. 148 tests green.

### Fixed
- Managed welcome lifecycle now enforces the Discord guild boundary twice: the target setup channel must belong to the requesting guild, and a stale welcome stored in Mongo is deleted only after its source channel reports the same guild ID. A corrupted or manually edited cross-guild channel reference is rejected before cleanup/send, while a cross-guild stale reference is left untouched.
- Lostark.bible name search now accepts both the legacy `result` envelope and the live `data` reference-table envelope (including its `{ _: rootIndex }` wrapper). Valid names no longer collapse to empty results and trigger repeated prefix-recovery calls in `check <name>`, screenshot checks, `/la-search`, or hidden-roster fallbacks. Unsupported response shapes now fail fast instead of fanning out more search requests. Added live-contract, legacy-compatibility, empty-result, and no-fan-out regressions; 238/238 tests green.
- `/la-list trust` now stores and uses `allCharacters` like the other list types: trust add refreshes the target roster, trust remove accepts any linked alt, trusted view shows linked alts, and `/la-check`, auto-check, `/la-search`, `/la-roster`, add/edit guards all match trusted users by both primary name and roster alts. Legacy trusted entries are auto-backfilled on startup, so old saved characters do not need to be re-entered manually. 146/146 green.
- Auto-check / `/la-check` now recovers the observed OCR substitution `Qiqlyn` -> `Qiylyn` via a narrow one-character `q -> y` retry. The retry only accepts one exact/diacritic canonical Bible candidate, then refreshes list/trusted hits before rendering, so `Qiylyn` keeps its Aeromancer item level and trusted shield instead of showing as bare not-listed. 143/143 green.
- Auto-check / `/la-check` now applies a party item-level guard after OCR/image refinement: if an exact unmarked name is a low outlier but a marked same-base sibling fits the lobby median, the row is corrected before formatting. Covers the live `Cruelfighter` 1640 vs `Crüelfighter` 1768 lobby without changing legitimate low-level `Cruelfighter` groups. 142/142 green.
- Auto-check / `/la-check` now runs a targeted second OCR pass when the first pass returns an exact unmarked name that has marked Bible siblings, e.g. `Cruelfighter` vs `Crüelfighter`. The second pass reuses the original image and forces Gemini to choose only from the concrete candidate list, so visible umlauts can be restored before list-check enrichment picks the wrong exact unmarked character. 140/140 green.
- Auto-check / `/la-check` no longer canonicalizes ambiguous same-base diacritic variants to Bible's first search result. Observed case: `Aürélia` / `Aürélià` lives in a crowded `Aurelia` search group where `Aüreliá` is the top result; the bot now accepts exact or uniquely-nearest accent patterns, but refuses tied accent guesses. This preserves `Crüelfighter` / `Qiylyn` enrichment while still blocking unsafe `Aurelia` guesses. OCR prompt also calls out acute vs grave accents. 139/139 green.
- Auto-check / `/la-check` now recovers long OCR names where one letter is dropped but a 4-character Bible prefix is too broad to return the real character. Observed case: `Aurorafomyluv` -> `Auroraformyluv`; recovery now tries longer prefixes first (`aurorafo`) and still accepts only a single strict indel candidate. 135/135 green.
- Auto-check / `/la-check` now refreshes DB list hits after OCR canonicalization and worker roster enrichment, so a recovered name like `Auroraforymluv` -> `Auroraformyluv` (or a visible roster sibling like `Auroraforyou`) is checked against blacklist / whitelist / watchlist / trusted before rendering and before Quick Add. Worker-online search fallbacks now stay on the worker route instead of dropping to direct Railway search. 134/134 green.
- Auto-check / `/la-check` canonical recovery now handles the observed OCR case where Gemini collapses `iy` / `yi` into `ï` (`Qïlyn` -> `Qiylyn`) before giving up as not-listed. The retry is search-scoped and only accepts bible's canonical candidate, so real `ï` names still win if bible returns them directly. Quick Add also no longer offers trusted-only rows as addable "unflagged" names. 131/131 green.
- Auto-check / `/la-check` now recovers one adjacent-letter transposition from bible prefix search before rendering a bare not-listed row, covering the observed `Auroraforymluv` -> `Auroraformyluv` image case while still rejecting ambiguous prefix matches. 132/132 green.

### Changed
- Fix two duplicate JSDoc blocks left over from the handlers/roster/* spec batch (`progress.js` · `makeRosterScanProgressCallback`, `deepContinue.js` · `handleRosterDeepContinueButton`). Each function had a legacy prose `/** */` plus the new spec-format `/** @param @returns */` stacked back-to-back with no separator · merged into a single block that keeps the prose plus the typed args. 129/129 green.
- Comment-spec batch F applied to `bot/app/*` (3: command-registration, lifecycle, interaction-router) + `bot/handlers/meta/*` (3: help, stats, languageSwitch) + `bot/handlers/setup/index.js` (1). The interaction-router header now states the transient-ACK swallowing rule (10062/40060) explicitly so debug sessions don't waste time chasing those logged-but-non-fatal warnings. 129/129 green across two consecutive runs.
- Comment-spec batch E applied to `bot/services/worker/*` (2) + `bot/services/multiadd/*` (4). Worker side: heartbeat (start/get/stop) + scrape-worker (claim/process loop) headers now state the lease-window + stale-recovery invariant in one place. Multiadd: parser headers callout the dynamic header-row scan, template + index pick up file-spec headers. 129/129 green across two consecutive runs.
- Comment-spec batch D applied to `bot/services/roster/*` (7 files: altDetection, workerBibleClient, bibleClient, bibleFetch, listChecks, buildRosterCharacters, search). Each picked up the standardized file-spec header and JSDoc on the exported surface (`@param`/`@returns` per the workspace spec). `search.js` header links the bible-API behaviour memory so future contributors find the NFC-only + single-edit-tolerance rules. No behaviour change, 129/129 green across two consecutive runs.
- OCR list-check + auto-check enrichment now routes by worker health instead of going dark when the worker is offline. Two cases: **worker online** → `buildRosterCharacters` via worker (single roster-page scrape returns class + ilvl + CP + the full alt list); **worker offline** → `fetchNameSuggestions` direct from Railway (bible's lightweight search endpoint, less aggressive CF protection than the per-character HTML page; class + ilvl only, no alts). Both paths persist class+ilvl+CP to `RosterSnapshot` so subsequent OCR runs hit cache for free. Concurrency from `LISTCHECK_ROSTER_LOOKUP_CONCURRENCY` (default 3); per-name failure is non-fatal · the formatter renders bare name. Replaces the previous "skip entire enrichment when worker offline" behavior · class icons + ilvl now surface in both modes whenever bible responds.
- `listcheck-db-only.test.js` relaxed once more: `buildRosterCharacters` is now ALLOWED in the service module because it backs the worker-online enrichment branch (single per-name scrape, bounded by `LISTCHECK_MAX_NAMES` and the concurrency knob; we still avoid hidden-roster fallback / Stronghold alt scan inside it). Other heavy-ops guards (RosterCache, hidden-roster fallback, post-check enrichment queue) stay in place.
- Diacritic-tolerant fallback in the offline branch: Gemini OCR occasionally strips combining marks (observed: "Trùmfighter" returned as "Trumfighter" despite the prompt asking to preserve diacritics). When the case-insensitive exact match against bible's search results fails, the bot retries with combining marks stripped on both sides (NFD + drop `̀-ͯ` + lowercase). On a hit, `item.name` is updated to the canonical (with-diacritic) form so the embed renders the correct spelling and the snapshot is keyed by the real name. Logged as `[listcheck] Diacritic-tolerant match: OCR'd "X" -> canonical "Y"` for forensics.
- Edit-distance fuzzy match as a third pass when exact + diacritic-tolerant both fail. Catches Gemini OCR mistakes beyond diacritic loss: doubled letters (observed: "Trùmfighter" returned as "Trùmffighter"), missing letters, swapped look-alikes (l vs I, 0 vs O). Levenshtein distance on canonical (diacritic-stripped) forms; threshold scales with name length to avoid false positives on short names: `<6 chars` no fuzzy, `6-11 chars ≤1 edit`, `12+ chars ≤2 edits`. Bible has already narrowed to similar names via its search index, so the smallest-distance candidate within threshold is almost certainly the real character. Picks the closest suggestion; ties break on bible's relevance ordering. Updates `item.name` to bible's canonical form on a hit. Logged as `[listcheck] Fuzzy match (edit dist N <= M): OCR'd "X" -> canonical "Y"`.
- Gemini OCR prompt tightened with explicit letter-count preservation rule (don't double or collapse letters) and look-alike disambiguation (lowercase L vs uppercase I vs digit 1; digit 0 vs uppercase O). Reduces the rate at which the diacritic-tolerant + fuzzy fallbacks have to kick in.
UX rework pass:
- `/la-list add` success embed rebuilt around the same vocabulary as the approval-DM card so officers see one consistent product across the add flow. Title moves to `<List> · Added · <Name>` with done + list-type emoji prefix (whitelist drops the done prefix so the title doesn't double-tick). New hero line in plain English ("X added Y to the blacklist [Global]."), inline meta row (📒 List · 🗡️ Raid · 🌐 Scope · blacklist-only), full-width 📝 Reason, numbered 🧬 Tracked alts with class icon + ilvl from the roster scrape (cap 12 visible, overflow tail), 🔗 Links row with [Roster] · [Logs] · [Evidence Logs] when present, footer crediting the requester + roster source. Image (fresh resolved evidence URL) unchanged.
- `/la-setup view` rebuilt from a single bullet-list description into a 2×2 inline-field grid (auto-check channel · notify channel · default scope · global-notify toggle), each cell pairing the value with an italic source qualifier (`set via /la-setup` vs `from env var fallback` vs `Not configured`). Guild name moves to the embed author header; footer credits the last admin who touched the config or notes there's no persisted config yet.
- Server-online monitor notification rebuilt. Title moved from generic "Thông báo" to `🟢 <Server> is back online`; description "Logins are open · Time to raid!"; inline meta fields (🌐 Server · 🕐 Came online relative time · 📡 Also monitored when there are other configured targets); footer `Source: playlostark.com · /la-status for live state`. Uses `COLORS.success` instead of the hardcoded magic color, matches the English-first LoaLogs voice the rest of the bot follows.
- Approval-flow evidence button (`list/add/evidenceButton.js`) now routes through the shared `buildEvidenceEmbed` renderer so approvers see the same rich card (Reason field · inline meta · Tracked alts · image) that `/la-evidence`, `/la-search`, and `/la-list view` use. The thinner inline embed it used before only carried name + reason + image; the consistent shape closes a UX gap where reviewing evidence in the approval DM looked different from the evidence-focused surfaces.
- Multiadd reject embed now carries the same shape as the approval DM: title `✖️ Bulk Add · Rejected · N rows`, per-list-type breakdown (`⛔ N · ⚠️ N · ✅ N`), requester credit, request ID, footer. Previously was a two-line "Rejected by @id" card with no context.
- Hidden-roster embed (`/la-roster` fallback path) gains the `🔒` title-icon prefix, plural-correct guild-member count, and explicit "Source: lostark.bible" qualifier in the footer to match the rest of the family.
- `/la-remote action:syncimages` "Nothing to do" card moves off the hardcoded `0x2ecc71` hex onto `COLORS.success` and gains a footer noting idempotent re-run behavior.
- `/la-roster` inline evidence card (when a blacklist or whitelist hit is detected) now routes through the shared `buildEvidenceEmbed` so the rich Reason / inline meta / Tracked alts vocabulary is consistent with `/la-evidence`, `/la-search`, `/la-list view`, and the approval-flow evidence button. Was a `setTitle('Blacklist Evidence').setImage(url).setColor(...)` thin card before.
- `/la-list remove` multi-list picker card moves off the hardcoded blurple hex onto `COLORS.info`.
- `/la-remote action:off` and `action:defaultscope` confirmation cards move off magic hex (`0x2ecc71` / `0xe74c3c` / `0x9b59b6` / `0x3498db`) onto named `COLORS.*` tokens for visual consistency with the rest of the bot's color palette.

Earlier in cycle:
- Reverted Gemini class extraction (the `{name, class}[]` OCR output shape) introduced earlier in this Unreleased cycle. Gemini's icon recognition was unreliable for some classes (3/8 missing in a real raid lobby test), so the cleaner approach is to rely on bible's deterministic data via the routing above. OCR prompt is back to name-only string output; `extractNamesFromImage` returns `string[]`; `checkNamesAgainstLists` takes `string[]` only.
- `listcheck-db-only.test.js` relaxed further: `fetchNameSuggestions` is now ALLOWED in the service module because it backs the worker-offline branch. Heavy-ops guards (`buildRosterCharacters`, `RosterCache`, `hiddenRosterFallback`, `queueFlaggedListEntryEnrichment`, etc.) stay in place.

### Fixed (review findings against b5db9ce)
- **Crash**: `/la-roster` hidden-roster branch threw `ReferenceError: bibleProfileUrl is not defined` (and similarly for `rosterUrl` further down the same handler). The Phase A.1 swap had landed at both call sites in `bot/handlers/roster/hiddenRoster.js` (line 185 and line 202) but the matching `import { rosterUrl, profileUrl as bibleProfileUrl } from '../../utils/rosterLink.js'` line never made it onto the file because an earlier batch Edit's `old_string` mis-matched the two-import-per-line shape and the tool surfaced the error mid-stream. Import is now present; auditing the other 16 swapped files confirmed no other missing-import case.
- **Scope leak**: `/la-evidence` did not apply the blacklist scope filter, so a user in Guild A could surface a server-scoped Blacklist entry belonging to Guild B via autocomplete or free-typed name. Autocomplete now routes blacklist queries through `buildBlacklistScopeFilter`; the command-handler lookup does the same; whitelist/watchlist (no scope concept) pass through unchanged. Owner guild still sees everything.
- **Encoding ambiguity**: `/la-evidence` autocomplete encoded the option value as `<type>:<name>`, which is ambiguous when the same name lives under both global and server scope. Value is now `<type>:<_id>` (24-char Mongo ObjectId) so the handler resolves unambiguously even when scope/cross-list overlap exists. Free-typed input still works via priority lookup. Autocomplete label gets a `[S]` tag on server-scoped blacklist rows.
- **Coverage gap**: `/la-roster` embed `.setURL(targetUrl)` in `roster/command.js` reused the `targetUrl` variable that `bibleClient.fetch` consumes, so even after Phase A.1 the embed title still pointed at `lostark.bible` regardless of `BIBLE_BASE_URL`. Embed now uses `rosterUrl(name)` for display; `targetUrl` stays hardcoded for the fetch call only (data-fetch URLs are intentionally controlled by the scraper/worker layer, not by `bibleBaseUrl`).
- **Enrichment-metadata coverage gap**: the cross-list move via approval (`editApproval.js`) and the dupe-overwrite path (`overwriteButton.js`) wrote `allCharacters` without stamping `enrichmentSource`/`enrichedAt`, so a future stale-loop would have treated freshly-moved or freshly-refreshed entries as legacy null. `editApproval.js` now preserves the metadata from the pre-move entry; `overwriteButton.js` stamps `source='bible', enrichedAt=now()` whenever the roster refresh succeeded. Matches the pattern already in `applyNow.js`.

### Added
- Roster alts line on every `/la-check` / auto-check result row when alts are known. Priority chain mirrors the renderer's other layers: **DB list entry's `allCharacters`** (free, used when the row hit blacklist / whitelist / watchlist / trusted) > **`item.discoveredAlts`** (bible roster fetch from the online enrichment branch, only when `rosterVisibility === 'visible'`). Capped at 3 visible names with `*+N more*` overflow so the 4096-char description budget stays in bounds. Skipped silently when the roster is hidden or missing, or when the worker is offline and bible's lightweight search endpoint can't surface alts. Format: `↳ alts: A, B, C +N more`.
- Details dropdown on `/la-check` slash responses and auto-check listener replies. It surfaces every blacklist/whitelist/watchlist hit, including entries without an attached image, and de-duplicates multiple checked alts that resolve to the same entry. Options keep the `<listType>:<_id>` encoding so the select handler resolves unambiguously across types and scopes (same encoding as `/la-evidence`). Selecting an option replies ephemerally with a check-specific broadcast-style card: reason; raid/age/ilvl; CP plus the officer/senior-only Added by field; tracked alts enriched from cached snapshots; and the evidence image below. The row sits below Quick Add when both are present.
- `/la-evidence name [public]` direct-lookup command. Autocomplete unions Blacklist/Whitelist/Watchlist by name prefix (case-insensitive, latest-added first when input is empty) and returns up to 25 `<type>:<name>` value choices so the handler picks the right list even when the same name exists across types. Reuses `buildEvidenceEmbed` from `/la-list view` so the rendered card stays visually consistent.
- Permission shape: ephemeral by default (member-visible); `public:true` is gated to officer/senior so only privileged users can broadcast evidence into the channel. Members who pass `public:true` get a soft "Public Mode Restricted" alert prepended to a still-ephemeral reply rather than a hard reject. Officer-only "Added by" footer matches the existing `/la-list view` evidence detail behavior.
- `bot/utils/rosterLink.js` centralises the four character-page display URL shapes (`rosterUrl`, `logsUrl`, `profileUrl`, `guildPageUrl`). New `config.bibleBaseUrl` (env `BIBLE_BASE_URL`, default `https://lostark.bible/character/NA/`) drives all four. Swapping the upstream roster site no longer means grepping ~25 files. Data-fetch URLs (`__data.json`, `/guild/__data.json`) intentionally remain controlled by the scraper/worker layer since those are bible-as-data-source, decoupled separately by the local-sync project.
- New `enrichmentSource` (enum: `bible` / `manual` / `local-sync` / `null`) and `enrichedAt` (Date | null) fields on Blacklist / Whitelist / Watchlist schemas. Tags where each entry's `allCharacters` was last touched from so future re-enrich-when-stale loops can reason about source + age without coupling renderers to a specific upstream. Additive only · legacy entries keep null for both fields and stay queryable as before. Write paths now stamp the fields: `/la-list add` (source=bible, now), `/la-list edit additional_names:...` (source=manual, now, both for in-place and type-move), `/la-list enrich` save (source=bible, now).

### Changed
- All in-embed character-page links (`/la-list view` Tracked alts, `/la-list view` evidence detail, `/la-search` result rows, `/la-list add` success card with Roster + Logs buttons, `/la-list remove` Tracked alts, `/la-list trust` Added/Removed cards, `/la-list enrich` Newly tracked block, `/la-roster deep` scan-result/progress/completion DM, hidden-roster embed title) now route through the `rosterLink.js` helpers. Default URL output is unchanged from prior production behavior. `bot/services/multiadd/template.js` keeps its hardcoded example URL on purpose to preserve the module's zero-deps property (per its docstring).
- Cross-server list add/edit broadcasts now render tracked alts with class icon, item level, and CP when roster data is available. Rows still fall back to linked names when a snapshot is missing.

### Added
- Prefix-indel recovery: a final search fallback for OCR names where a single letter was inserted or dropped (often a miscounted repeated letter · `Qiyllyn` for `Qiylyn`, `Lpiiv` for `Lpiiiv`). bible's search is prefix-based and returns `[[]]` for the typo'd full name, so the bot re-queries the 4-char prefix and keeps only candidates that are exactly one indel away: length differs by exactly 1, Levenshtein distance is exactly 1, and a subsequence relationship holds. The subsequence gate is what makes it safe · it rejects same-length substitutions like `Viatchu` -> `Viatchy` (a real but different player) that a plain distance-1 fuzzy would wrongly accept and misattribute class/ilvl onto. Accepts only when exactly one candidate survives; true ambiguity renders bare. Runs only after exact + ASCII-fold + the 4-pass canonical matcher all miss. Logged as `[listcheck] Prefix-indel recovery: OCR'd "X" -> canonical "Y"`.

### Fixed
- Auto-check + `/la-check` now resolves trust via the same roster scrape it already pays for during worker-online enrichment. Phase 2 of the trust resolver previously walked `allCharacters` from blacklist / whitelist / watchlist entries only, so a char whose bible roster shared a main with a `TrustedUser` entry but had no DB list hit (e.g. Morrahduk on Clauseduk's roster, Clauseduk trusted) rendered as plain `❓ not listed`. The resolver now also walks `item.discoveredAlts` (populated by the worker-online roster page scrape) and matches those alt names against `TrustedUser`. No extra bible call · the alt list is already in hand. Limitation: when the worker is offline, search-direct does not populate `discoveredAlts`, so trust-via-roster does not fire on those rows (matches the existing trust-via-blacklist contract that needs alts populated at add-time).

### Changed
- Worker-online enrichment now canonicalizes the display name to bible's exact spelling when the roster scrape resolves the target (mirrors the search-direct branch, which already did this). Previously a row resolved via the worker roster page kept the OCR'd casing/diacritics, so e.g. `Aūréliá` (OCR macron) rendered as-typed even though bible's character is `Aüreliá` and the lookup succeeded (correct class + ilvl + CP). The snapshot is now keyed by the canonical name too, so the next check on the same player hits cache under bible's spelling.
- Gemini OCR prompt repeated-letter rule extended to runs of 3+ identical glyphs (was "twice"). Trigger case: `Lpiiiv` (three i) came back as `Lpiiv` (two). (Superseded note: an earlier version of this entry called `Lpiiv` unrecoverable lookup-side on the theory that `Lpiiiv` and `Lpiiiiv` were equally plausible. That was wrong · they are NOT equidistant from `Lpiiv` (`Lpiiiv` = 1 insertion, `Lpiiiiv` = 2), so the prefix-indel recovery below resolves it unambiguously. The prompt rule still helps reduce how often recovery has to run.)
- Gemini OCR prompt gains an explicit rule for lowercase Latin look-alikes that lobby fonts blur (a vs e, a vs o, c vs e, u vs v, rn vs m). Earlier rules only covered ascender/digit confusions (l vs I vs 1, 0 vs O) and diacritic preservation, so substitutions like `Vietchu` returned as `Viatchu` slipped through and rendered bare because bible's search is prefix-based · the canonical row sits behind a different prefix than the OCR'd query. No lookup-side recovery is safe (a prefix-retry to `Viat*` returns `Viatchy`, a real but different player, and a fuzzy match would silently misattribute snap class + ilvl + CP). Tightening the upstream prompt is the only no-false-positive lever. Recovery still falls to the Quick-Add dropdown when Gemini misses anyway.
- Trust icon migrated from `💚` (heart) to `🛡️` (shield) everywhere it surfaces in `/la-check` / auto-check output: per-row primary line (Trusted-only result), per-row tag suffix (when also flagged on another list), and the embed header summary count. Aligns with the `/la-list trust action:add` and `/la-list trust action:remove` success cards (already `🛡️ Trusted · Added / Removed` in title) so the trust vocabulary is finally consistent across every surface.

### Fixed
- Auto-check + `/la-check` enrichment now recovers names where bible's search returns empty for the original query bytes. Observed for OCR output that survives `normalizeCharacterName` in NFD form (bible search returns `[[]]` for NFD bytes even though it accepts NFC, grave, acute, and bare-ASCII queries of the same name) and for visually-confusable Unicode (e.g. Cyrillic look-alikes). When the first search query returns empty, the bot retries once with an ASCII-folded fallback (`"banhcanhcua"` for `"Bánhcanhcüa"`); bible's search is diacritic-tolerant server-side, so the folded query returns the canonical row and the existing 4-pass canonical matcher snaps onto it. Previously these rows rendered bare (no class icon, no item level) because the worker route fell through to search and search itself ran dry. Logged as `[listcheck] Search empty for "X", retrying with ASCII fold "Y"` for forensics.
- `checkNamesAgainstLists` worker branch now wraps `buildRosterCharacters` in an inner try/catch that falls through to search-direct when the worker call throws. Defensive today (the builder catches internally and returns `hasValidRoster: false` on error) but locks in the worker-error -> search-fallback contract so a future change to the builder's error handling cannot silently regress to bare-name rendering.
- Approval ping to requester no longer renders as `<@user> undefined` after an officer approves `/la-list add`. `executeListAddToDatabase` success return was missing the `content` field that every other return path (errors, duplicate, edit, overwrite) populates; `notifyRequesterAboutDecision` then interpolated undefined into the ping line as a literal string. Added `content: "✅ Add approved: <name> added to <label>."` to the success shape so the executor contract holds across all paths; bulk and self-consumer call sites read `result.content` defensively and are unchanged.
- OCR list-check and auto-check are now DB-only after OCR: they compare extracted names against blacklist/whitelist/watchlist/trusted data and stored snapshots only. They no longer call bible, worker roster lookup, hidden-roster fallback, similar-name search, or post-check roster enrichment.

### Tests
- Added focused coverage for the richer tracked-alt broadcast formatter.
- Added coverage that OCR list-check stays DB-only and renders unmatched names as `not listed`.
- Added two coverage cases in `listcheck-canonical-enrichment.test.js`: (a) worker fetch errors out (stub throws on `/character/NA/`) and enrichment still resolves via the search-direct fallback; (b) bible search returns empty for the original query and the bot retries with an ASCII-folded query, picking up the canonical row on the retry.
- Added a third case: worker-online roster scrape returns a two-char roster (Morrahduk + Clauseduk), `Clauseduk` is seeded in `TrustedUser`, and `Morrahduk` correctly inherits trust via `item.discoveredAlts`. Also asserts the rendered line uses the new `🛡️` icon and no longer carries the legacy `💚`.

## [v0.5.81] - 2026-05-05

### Changed
- `/la-help` rebuilt around the same drill-down pattern RaidManage's `/raid-help` uses: initial reply renders **one** overview embed plus a section dropdown; selecting an option swaps the embed in place via `interaction.update`. Replaces the previous "dump 2-3 embeds at once" reply that intermittently hit Discord's ~6000-char cross-embed text cap on the owner-guild path (`embeds[MAX_EMBED_SIZE_EXCEEDED]`).
- Sections offered by the dropdown: Command list (default / overview), `/la-list multiadd` detail, and `/la-remote syncimages` detail (owner guild only). Picking any option re-renders the same ephemeral message; the dropdown sticks around so users can hop between sections without re-running `/la-help`.
- Language is baked into the dropdown's `customId` (`la-help:select:<lang>`) so a user who picked `lang:vn` gets VN-language details on every dropdown selection, even if a separate command run elsewhere chose `lang:en`. Mirrors RaidManage's pattern.
- Discard the prior reply + followUp split (`v0.5.80` patch). The drill-down approach keeps each rendered message strictly one embed, well under the 6000-char ceiling regardless of guild scope.
- Minor `bot.js` wire-up: added `interaction.isStringSelectMenu() && customId.startsWith('la-help:select:')` dispatch to `handleHelpSelect`.

### Notes
- 83/83 tests pass. No new help-specific tests; existing test suite covers the broader command surface and the new code paths are pure render functions plus a thin Discord interaction wrapper.
- Help content unchanged: same overview command list, same multiadd guide, same syncimages guide. Only the **delivery shape** differs (drill-down dropdown instead of stacked embeds).

## [v0.5.80] - 2026-05-05

### Changed
- Anti-detection tweaks for the Stronghold deep scan now that Phase 3 cutover is live and producing real bible traffic.
- `FETCH_HEADERS` adds a `Referer: https://lostark.bible/` header. Real browser navigation always sets Referer; sending bible API requests with no Referer at all stands out from regular traffic. Homepage is a generic "just landed" approximation that does not require per-request bookkeeping.
- `detectAltsViaStronghold` inter-candidate sleep is now jittered +/- 15% (0.85x to 1.15x of `backoff.current`). The previous fixed-pace cadence was a clock signal anti-bot heuristics can pattern-match; jitter breaks the periodicity without changing the average rate.
- Backoff response on HTTP 429 changed from linear addition (`current + 1500 * retries`) to multiplicative growth (`current * 1.6^retries`). Production scan against Bullet Shell on 2026-05-05 (294 candidates, 10x 429) proved the linear ramp recovered too predictably. Multiplicative growth doubles the gap on consecutive rate-limits, matching the pace bible's app-level limiter expects when it fires.

### Notes
- 83/83 tests pass. No new tests for jitter directly (randomness is hard to assert); existing detector tests continue to verify backoff bounds and abort flows.
- Compounding effect: next time the scan retries Bullet Shell, expect slightly fewer 429s in a long scan because the jittered cadence and stronger 429 backoff give bible's limiter more headroom. Latency per candidate may rise slightly during cool-off windows, but the trade is "fewer detection signals" for "marginally slower scan."
- Phase 4 surface UI (`/la-status` worker heartbeat, DM alerts, PM2 / Windows scheduled task auto-restart) still pending. Anti-detection is the most urgent slice given user concern about long-term flagging.

## [v0.5.79] - 2026-05-05

### Changed
- Hard gate: `/la-list enrich` and `/la-roster deep:true` are now restricted to officers/seniors. Non-privileged users see an ephemeral "Officers / Seniors only" embed explaining that the command depends on the bot owner's residential-IP worker. Plain `/la-roster name` (without the deep flag) stays open to everyone.
- Same gate applies to the "Enrich now" button posted on `/la-list add` success cards for hidden-roster entries: the button is visible to anyone but pressing it as a non-privileged user gets the same denial embed (the worker-mode dependency is identical to the slash command).
- Worker-offline error message reworded from `Scraping worker offline (...). Start loa-worker.js and try again.` to `Stronghold lookup service is offline (...). The bot owner's residential-IP worker is not running. Try again in a few minutes or ping the bot owner to start their local worker.` Reads better when the error surfaces in a Discord embed for an officer who is not the operator.
- Help embed (`/la-help`) and `README.md` command tables now flag enrich + roster deep as officers/seniors only.

### Notes
- 83/83 tests pass. One worker-bible-client assertion updated to match the new offline message string.
- Behavior change rationale: with worker mode pending Phase 3 cutover, the heavy commands have a hard dependency on a single residential-IP host. Restricting them to officers/seniors prevents regular users from running into a confusing "service offline" error every time the operator's PC is off, while keeping the commands accessible to the people who can coordinate with the operator.
- Continue / Confirm / Discard buttons on enrich and deep-scan result cards inherit the gate via session-ownership checks (only the original officer who started the scan can press them).

## [v0.5.78] - 2026-05-05

### Changed
- Phase 2 of local-worker migration. Adds dark-by-default hardening primitives that activate alongside Phase 1's worker mode. Thresholds shipped with best-guess defaults; needs adjustment after first real `/la-list enrich` run surfaces production numbers.
- New `bot/models/WorkerHeartbeat.js` schema (`worker_heartbeats` collection, single doc per `workerId`). Worker upserts `lastSeenAt: now()` every 15s; bot reads via `getWorkerHealth()`.
- New `bot/services/worker/heartbeat.js` exposes `startHeartbeat({ intervalMs })` and `stopHeartbeat(handle)` for the worker process, plus `getWorkerHealth({ maxStaleMs })` for the bot. Default stale threshold 30s = 2x the heartbeat interval, so a single missed tick is OK and two consecutive misses flip the state to offline. `getWorkerHealth` is DI-friendly (accepts `WorkerHeartbeat` model + `now` fn) so tests don't need a real Mongo.
- `loa-worker.js` calls `startHeartbeat()` after Mongo connect and `stopHeartbeat(handle)` on SIGINT, alongside the existing poll loop.
- `workerBibleClient.fetch` now runs a `countDocuments({ status: 'pending' })` check before insert. If pending count is at or above `WORKER_QUEUE_BACKPRESSURE_THRESHOLD` (default 100, env-tunable), the call throws "Scraping service overloaded" immediately rather than letting every caller eat the 30s timeout. Threshold is read at module load time; toggling requires a bot restart. Factory function accepts `backpressureThreshold` for test injection.

### Tests
- 7 new tests, 81/81 total pass.
- 5 new in `test/worker-heartbeat.test.js`: no-record offline, fresh heartbeat online, stale heartbeat offline, custom workerId isolation, exact-boundary inclusive.
- 2 new in `test/worker-bible-client.test.js`: backpressure rejects when queue at threshold, still inserts when below.

### Notes
- Surface UI (`/la-status` command, DM alerts) deliberately not wired in this commit. Once the first real `/la-list enrich` run produces queue depth + heartbeat latency data, those thresholds (DM-after-N-minutes, `/la-status` warning bands) can be tuned with grounding instead of guessing at 1 AM.
- Heartbeat doc has no TTL on purpose: a stale doc IS the diagnostic signal "worker offline since X". Manual cleanup not required; next worker start UPSERTs.
- Phase 3 cutover (set `BIBLE_WORKER_ENABLED=true` on Railway, start `loa-worker.js` on Traine's PC) is intentionally NOT in this commit. Manual production change, gated on awake/rested operator.

## [v0.5.77] - 2026-05-05

### Changed
- Phase 1 of local-worker migration. `bibleClient.fetch(url, options)` now routes based on two conditions: the bot-level kill switch `BIBLE_WORKER_ENABLED` (parsed as boolean, off by default), AND the per-call opt-in flag `options.viaWorker === true`. Both must be true to delegate to `workerBibleClient`; otherwise the call goes through `fetchWithFallback` as before. Production behavior is unchanged until both the env var is on and the call site explicitly opts in.
- Worker scope is intentionally narrow: only the heavy fan-out commands `/la-list enrich`, `/la-roster deep` (visible), `/la-roster` hidden-roster fallback, the Continue-resume button, and the optional post-OCR auto-enrich pass `viaWorker: true`. Latency-sensitive callers (autocomplete search, `/la-list add` single fetch, top-level `/la-roster` page fetch) stay on direct fetch even when worker mode is enabled, so the bot's UX doesn't collapse from per-keystroke Mongo round-trips.
- New `bot/models/ScrapeJob.js` schema with 1-hour TTL on `createdAt`. Stores `url`, `options.timeoutMs`, `status` (pending/in_progress/done/failed), `result.{status,headers,body}`, and `error`. Headers stored as `Map<String, String>`.
- New `bot/services/roster/workerBibleClient.js` exposing `createWorkerBibleClient({ ScrapeJob, pollIntervalMs, defaultTimeoutMs, now })` for DI-friendly tests, plus a default singleton wired to the production model. Reconstructs a real `Response` object from the Mongo-stored body/status/headers so upstream callers (which all use `bibleClient.fetch(url)`) need no changes.
- New `bot/services/scrapeWorker.js` exports `claimAndProcessOne()` and `claimNextJob()`. Pure functions, no top-level side effects. Tests can drive a single iteration without spawning a worker process; the standalone `loa-worker.js` calls `claimAndProcessOne` in its poll loop.
- New `loa-worker.js` standalone at repo root. Connects to MongoDB via `process.env.MONGODB_URI`, runs the poll loop, sleeps 1s on idle. Uses `FETCH_HEADERS` from new `bot/services/roster/bibleHeaders.js` (config-free module so worker never drags in `bot/config.js` and its DISCORD_TOKEN/CHANNEL_ID validation). THIN headers verified 10/10 pass from residential IP on 2026-05-04.
- `buildBibleFetchOptions` now forwards `viaWorker` and `timeoutMs` so the option propagates from upstream callers (enrich, deep, hidden roster, deepContinue, listCheckEnrichment) through the existing fetchCharacterMeta / fetchGuildMembers / detectAltsViaStronghold chain to bibleClient. The candidate-loop fan-out inside altDetection inherits `viaWorker` from the same options bag so all 437+ candidate fetches per scan ride the worker.

### Tests
- New `test/loa-worker.integration.test.js` uses `mongodb-memory-server` (devDependency) to spin up an in-memory MongoDB per test session. Verifies the full Mongoose round trip (insert -> claim -> fetch -> update -> read back) without ever touching production. fetch is stubbed; the goal is to verify worker mechanics + Mongoose Map<>Object header conversion + state transitions.
- 5 integration cases: idle when no jobs, processes pending and writes done, marks failed when fetch throws, picks oldest pending first, ignores non-pending jobs.
- 5 existing unit tests for `workerBibleClient` still cover the bot side (happy path, failed job, timeout, options sanitization, missing-job/TTL).

### Notes
- 74/74 tests pass (69 prior + 5 new integration). End-to-end smoke run against real bible from a residential IP on 2026-05-05: 662ms total round trip (queue 229ms + worker fetch 433ms), HTTP 200 returned, Mongoose Map header serialization round-trips cleanly.
- `BIBLE_WORKER_ENABLED` is read at module load time; toggling requires a bot restart. Setting it to anything other than `1`/`true`/`yes`/`y`/`on` (case-insensitive) leaves worker mode off.
- Phases 2-4 (hardening, prod cutover) intentionally not bundled with Phase 1. After deploy + a real `/la-list enrich` run with worker mode, the latency / success / queue depth observed in prod will inform Phase 2 design.

## [v0.5.76] - 2026-05-04

### Changed
- Introduced `bot/services/roster/bibleClient.js` as the single chokepoint for outbound bible requests. Phase 0 of the local-worker migration: behavior is unchanged (pass-through to `fetchWithFallback`), but all upstream callers now go through one indirection so Phase 1 can plug in a worker-queue transport without touching handler/service code.
- Migrated 6 call sites from `fetchWithFallback()` to `bibleClient.fetch()`: `characterMeta.js`, `guildMembers.js` (×2), `search.js`, `buildRosterCharacters.js`, and `handlers/roster/command.js`. `rosterService.js` re-exports `bibleClient` alongside the existing `fetchWithFallback` export.

### Notes
- 64/64 tests pass. Test suite still imports `fetchWithFallback` directly to exercise the implementation - kept exported.
- Direct fetch from Railway is currently 100% rejected by Cloudflare on the bible domain (datacenter IP scoring); local residential IP passes 10/10. Phase 1 will route bible traffic through a residential-IP sidecar via MongoDB job queue so the bot never hits CF directly.

## [v0.5.75] - 2026-05-04

### Fixed
- Auto-check now deduplicates each Discord message before the async channel-config lookup. This prevents one uploaded screenshot from producing two result cards when Discord delivers duplicate `messageCreate` events or the listener is accidentally attached twice in one bot process.

## [v0.5.74] - 2026-05-04

### Fixed
- Trusted-status indicator changed from 🛡️ to 💚 in OCR check rendering. The shield emoji collided visually with the Paladin / Valkyrie class icons (whose PNG art is a literal shield), producing a "two shields stacked" look on those classes' rows. The new green-heart icon is semantically equivalent (approved / loved) and visually distinct from every class icon.

### Changed
- Direct-match trusted rows (name equals the trusted entry name) now surface `· trusted` as an inline suffix on the main row instead of an empty branch. Via-match trusted rows keep the existing branch line (`   ↳ via Other · trusted`) for context.

### Notes
- 57/57 tests pass.
- Outcome breakdown line + `formatResultLine` both updated; the change is consistent across the embed header and the per-name list.
- Other surfaces still use 🛡️ shield as the trusted icon (it remains unambiguous when not stacked next to class art).

## [v0.5.73] - 2026-05-04

### Changed
- **OCR check card decluttered.** Three layers of redundancy collapsed:
  - The per-status breakdown line (`⚠️ 1 · ✅ 1 · 🛡️ 2 · ❓ 4`) was being emitted twice: once as the `Outcome:` header by `buildListCheckEmbed`, and once again by `formatCheckResults` as a stand-alone summary above the per-name list. Removed the second copy; only the bolded `Outcome:` header survives.
  - The 3-up stats panel (Checked / Flagged / Cleared) below the description carried the same aggregate counts in a different shape. Dropped from the embed; the `Outcome:` header already conveys all the numbers an officer needs at a glance.
  - Branch sub-lines (`   ↳ ⛔ via Apakkbreak · ...`) repeated the list-status icon already shown on the main row above. Branch now reads `   ↳ via Apakkbreak · *reason* · [raid]` without the redundant glyph.

### Notes
- 57/57 tests pass.
- Net effect: typical 8-name auto-check card is now ~30% shorter vertically with no information loss · the description carries Outcome breakdown + per-name lines + branch context, the footer carries the call-to-action and source citation.

## [v0.5.72] - 2026-05-04

### Fixed
- Class extraction in `buildRosterCharacters` was silently failing for some names: ilvl + CP populated but `targetClassName` came back null. Root cause: a duplicate inline DOM-walk + rosterClassMap lookup that drifted from the canonical parser. Refactored to call `parseRosterCharactersFromHtml` directly (the same proven function `/la-roster` uses) and pull the queried character's record from its output. Now className extraction matches the rest of the codebase and the OCR check renders class icons consistently.

### Changed
- **OCR check result lines** restructured for richer per-character context. Old layout inlined flag info next to the name (`⛔ **Apakksoul** · via **Apakkbreak** · reason · [Act4 Nor]`); new layout shows full character identity on the main row (`⛔ <:reaper:id> **Apakksoul** · \`1730\` · CP 3500`) with a sub-line branch for flag context (`   ↳ ⛔ via **Apakkbreak** · *reason* · [Act4 Nor]`). Same convention `/la-search` already uses for multi-line result rows.
- **Flagged entries** (blacklist / whitelist / watchlist) now go through Phase 2 roster lookup just like clean ones. Previously the lookup skipped them, leaving flagged rows without class / ilvl / CP. The data is the same backing the unflagged rows (`RosterSnapshot` snapshot + cache + fresh-scrape fallback).
- **Support classes sorted last** within each priority bucket (Bard / Paladin / Artist / Valkyrie). DPS rows surface first so a raid leader scanning the card sees the DPS roster impact ahead of supports (which are easier to slot in at the same flag tier). Mirrors sister bot RaidManage's `SUPPORT_CLASS_NAMES` constant.

### Notes
- 57/57 tests pass.
- Party grouping (Party 1 / Party 2 split when an OCR'd image has 2 raid groups) is a known follow-up: requires Gemini OCR to surface spatial info per name. Tracked for a separate commit.

## [v0.5.71] - 2026-05-04

### Fixed
- OCR check (`/la-list check` + auto-check) was still rendering plain `❓ Name` for names that v0.5.70 should have decorated. Root cause: the v0.5.70 fix only fired in the cache-miss branch of `checkNamesAgainstLists`. Names previously checked (in `RosterCache` from any pre-v0.5.71 deploy) hit the cache-hit branch which short-circuited the fresh scrape, so class/ilvl/CP were never extracted. Fix: `RosterCache` schema gained `targetClassName / targetItemLevel / targetCombatScore` fields. Fresh scrapes now populate them; cache hits surface them onto `item.snapClassName / snapItemLevel / snapCombatScore` so `formatResultLine` renders the rich row. Pre-v0.5.71 entries that satisfy `hasRoster` but lack class data are treated as cache miss for one request so the next scrape backfills both cache + snapshot in one pass.

### Notes
- 57/57 tests pass.
- Snapshot data still wins over cache fields when both are present (snapshot is fresher because `/la-roster` writes it on every command, while cache TTL is 24h).
- Pre-v0.5.71 cache entries TTL out within 24h regardless; the re-scrape backfill just speeds the transition for actively-checked names.

## [v0.5.70] - 2026-05-04

### Fixed
- OCR check (auto-check + `/la-list check`) now shows class icon + ilvl + CP for **first-time names** too. v0.5.68 introduced the snapshot-based enrichment but only names previously queried via `/la-roster` had data; brand-new screenshots still rendered `❓ Anhsairoi` plain. Fix: `buildRosterCharacters` now exposes `targetClassName` + `targetCombatScore` extracted from the same roster page scrape that already runs during the OCR check (no extra fetch). The check service surfaces these onto the result item, overriding the snapshot lookup when the fresh scrape has data.
- Auto-snapshot: when fresh roster data is in hand, OCR check upserts `RosterSnapshot` with the same shape `/la-roster` writes. Subsequent OCR checks / search / broadcast lookups for the same name now hit the snapshot cache and render the class icon + CP without re-scraping.

### Notes
- 57/57 tests pass.
- Reverse-resolution display-name → bible classId via existing `resolveClassId`. Falls back to '' when a class isn't in the canonical `CLASS_NAMES` map (e.g. a new Smilegate release we haven't bumped yet); snapshot still gets ilvl + CP, just without classId.

## [v0.5.69] - 2026-05-04

### Added
- **`/la-search` results** carry class icon + CP per row. Old line `**1.** ⛔ [Name](link) · Bard · \`1740\`` becomes `**1.** ⛔ <:bard:id> [Name](link) · \`1740\` · CP 450,000`. CP sourced from `RosterSnapshot` join in the search handler; bible suggestions already carry the className (rendered via class icon).
- **Cross-server broadcast** (`broadcastListChange` single + `broadcastBulkAdd` bulk) carry class icon prefix on the headline name + ilvl + CP fields when `RosterSnapshot` has data. Recipients in other servers no longer have to run `/la-roster` to see the character context.

### Notes
- 57/57 tests pass.
- Single-broadcast adds two extra inline fields (📊 ilvl + ⚔️ CP) only when snapshot data exists; legacy entries without a prior `/la-roster` query still render the older minimal card.
- Bulk-broadcast does one batched `RosterSnapshot.find({ name: $in })` per dispatch; falls back to plain rows when snapshot missing for that name.

## [v0.5.68] - 2026-05-04

### Added
- OCR check results (`/la-list check` slash + auto-check passive) now show class icon + ilvl + CP per name when available. Pattern shifted from `❓ Anhsairoi` to `❓ <:bard:id> Anhsairoi · \`1740.83\` · CP 450,000`. Data sourced from `RosterSnapshot` (populated by prior `/la-roster` runs); names that have never been queried fall back to the previous unadorned line so brand-new screenshots still render.
- `RosterSnapshot` join added to `checkNamesAgainstLists` (one extra `find({ name: $in })` per request, batched). Each result item carries `snapClassName / snapItemLevel / snapCombatScore`; render sites read these via the new `formatResultLine` enrichment branch.

### Notes
- 57/57 tests pass.
- Class icon depends on the v0.5.67 emoji bootstrap; pre-bootstrap or an unmapped class falls back to the className text so the row still carries class info.
- Auto-check inherits the change automatically because it shares `formatCheckResults` + `buildListCheckEmbed` with the slash command.

## [v0.5.67] - 2026-05-04

### Added
- **Class icons** in scan / enrich / roster cards. Each character row now leads with a Discord application emoji of the class instead of the class name in text. Pattern shifted from `1. **Name** · Reaper · \`1750\`` to `1. <:reaper:id> **Name** · \`1750\``. Surfaces touched: scan progress card live alts, scan result card alt list, enrich Confirm success card, scan completion DM, `/la-roster` visible roster + top-char summary line.
- `bot/services/emojiBootstrap.js` (ESM port of RaidManage's class-emoji bootstrap). On bot Ready event the bootstrap mirrors PNGs in `assets/class-icons/` to Discord application emoji slots (content-addressed naming `{bibleId}_{md5short}` so a PNG content change auto-refreshes on next deploy), then populates `CLASS_EMOJI_MAP` (`bot/models/Class.js`) with the resulting `<:name:id>` strings keyed by display name. Idempotent: ~10s on first deploy, ~500ms on subsequent restarts (one GET + skip).
- 32 PNGs copied from `LostArk_RaidManage/assets/class-icons/`. 3 alias pairs (soulmaster/force_master, hawkeye/hawk_eye, plus the male/female form pairs Discord can't represent twice in one slot) collapse to a single emoji upload + shared ID via `CLASS_ALIAS_GROUPS`.

### Notes
- 57/57 tests pass.
- Failure mode: emoji bootstrap is non-fatal. If Discord blocks the upload (slot exhausted, REST hiccup), the bot keeps running; `getClassEmoji()` returns empty string for unmapped entries and the renderer falls back to the className text so the row still carries class info.
- Vocabulary parity with RaidManage: same `CLASS_NAMES` map, same alias groups, same content-hash naming so re-using emoji across bots is straightforward if we ever consolidate.

## [v0.5.66] - 2026-05-04

### Changed
- **Auto-check OCR result** (passive list check fired on image post in a configured channel) now renders as a structured embed instead of plain message content. Old layout was a flat `🔍 Auto-check: 2 name(s)\n\n❓ Anhsairoi\n❓ Ysylle` text block; new card has the same state-driven title icon, breakdown line, 3-up stats panel (Checked / Flagged / Cleared), and footer hint as `/la-list check`. The Quick-Add dropdown still ships below for unflagged names.
- Auto-check + slash check now share `buildListCheckEmbed` (`bot/utils/listCheckEmbed.js`) so the two surfaces stay in visual sync forever. `mode: 'auto'` vs `mode: 'slash'` only tweaks the title verb ("Auto-check" vs "List Check") and the footer copy (auto mentions the Quick-Add dropdown below the embed).

### Notes
- 57/57 tests pass.
- Closes the OCR family: every OCR-driven path (slash + passive auto-check) now follows the v0.5.65 vocabulary.

## [v0.5.65] - 2026-05-04

### Fixed
- Slash-command dispatcher now silences Discord transient interaction errors (`10062 Unknown interaction` and `40060 Interaction already acknowledged`) instead of dumping full stacks. Both happen when the 3-second initial-response window expires before deferReply lands (Railway redeploy with an in-flight slash command, websocket reconnect mid-handler, cold-start event-loop stall) or two paths race to ack the same interaction. The bot stays online and the user can retry; old behavior dumped the full stack at console.error level which buried genuine bugs in the deploy log. New behavior logs a one-line warning (`[bot] Transient on /la-list: Unknown interaction (3s window expired) (10062)`).

### Changed
- **UI vocabulary pass across 9 surfaces.** Plain-text and sparse cards rebuilt with structured embed layouts and a unified emoji vocabulary (📒 List · 🗡️ Raid · 🌐 Scope · 📝 Reason · 🧬 Tracked alts · 🔗 Logs · 👤 Added by · 🆔 Request ID · 🔍 Checked · 🎯 Found · ⚠️ Failed · 🔁 Attempts · 🌐 ScraperAPI):
  - **`/la-list enrich` Confirm success card** carries class + ilvl per alt, scan source (guild + hidden-roster indicator), and a Tip footer pointing at `/la-list view`. Mongoose `matched/modified` counts moved to a server-side debug log.
  - **Scan result embed** (enrich + roster deep) splits stats into 3-up inline fields (Checked / Found / Failed plus optional Remaining / Attempts / 429 retries / ScraperAPI) so the description carries narrative only.
  - **Scan completion DM** aligned with the result card: same emoji vocab, same hero line opening with command + channel mention.
  - **`/la-list view` page** adds a third line per entry showing the first three tracked alts and a `+N more` suffix.
  - **Detail evidence embed** (`/la-list view` and `/la-search` evidence dropdowns share `buildEvidenceEmbed`) gains a `🧬 Tracked alts` field with up to 12 numbered linked names.
  - **Cross-server broadcast** gains the same `🧬 Tracked alts` field so recipients in other servers have alt context inline.
  - **`/la-list check`** moves from message content (2000-char cap) to a structured embed with state-driven icon, breakdown line, 3-up stats panel, and actionable footer.
  - **`/la-list remove`** confirm + success render as embeds with list icon, scope tag, and a tracked-alts preview. Failure paths (legacy entry, not-owner) get distinct copy in the same card.
  - **`/la-list add` approval DM** leads with the list icon (⛔/✅/⚠️) instead of the generic shield so approvers triage at a glance. Adds Tracked alts field, scope chip, and matches the v0.5.65 detail/broadcast vocab.
  - **`/la-status`** moves title to `setTitle` with a state dot prefix; adds stats badge fields and priority-sorted per-server grid so outages float to the top.
  - **`/la-list trust add/remove`** gains a hero description, emoji-prefixed fields, next-step Tip footer. Remove uses `COLORS.muted` instead of `COLORS.danger` because it's a neutral state change.
  - **`/la-list multiadd` approval DM** gets a per-type breakdown line, outcome-driven color tint, per-row raid tag, and structured fields matching the single-add approval DM.

### Notes
- 57/57 tests pass.
- Tier-2 audit list (multiadd preview, status, trust) closed; every user-facing surface flagged as plain-text or sparse is now structured.
- Helpers `isTransientInteractionError` + `logTransientInteraction` exposed for the button/select dispatcher catches if we see similar transient noise on those code paths.

## [v0.5.64] - 2026-05-04

### Changed
- `/la-roster deep:true` and `/la-list enrich` are now available to regular users. To avoid request storms, regular users can keep only one Stronghold scan active at a time across both commands.
- Officers and seniors are treated as privileged operators and can still run parallel Stronghold scans when needed.

## [v0.5.63] - 2026-05-04

### Changed
- Cross-server list broadcast cards no longer include the `/la-setup off to mute cross-server list broadcasts` footer hint.

## [v0.5.62] - 2026-05-04

### Fixed
- `/la-list add` hidden-roster success cards now check whether lostark.bible exposes a guild before offering enrich. If a guild is present, the card names `/la-list enrich name:<character>` and keeps the **Enrich now** button. If no guild is visible, the button is omitted and the card points officers to `/la-list edit ... additional_names` instead.

## [v0.5.61] - 2026-05-04

### Fixed
- Long-running stronghold scans now carry a concise abort reason into the final result card/DM. System stops such as repeated Discord progress-card update failures render as `Scan stopped: issue detected` with a short reason instead of only logging server-side.
- Progress cards now distinguish `Checked` from `Attempts`, so users can tell whether candidates were actually parsed or merely tried and failed.

## [v0.5.60] - 2026-05-04

### Fixed
- Stronghold deep scans now auto-pause when lostark.bible starts rejecting nearly every candidate profile. Instead of spending 30+ minutes producing `Failed 200+ / Found 0`, the detector stops after a high-failure sample and leaves failed candidates retryable for a later Continue pass.
- Continue-scan state now distinguishes successfully checked names from failed attempts. A failed candidate is no longer written into `scannedNames`, so retrying later does not skip profiles that were never actually parsed.

## [v0.5.59] - 2026-05-04

### Fixed
- Long-running scan reply edits now resolve the real Discord message after the first webhook edit and use `Message.edit()` for later progress/final updates. This covers `/la-list enrich` runs where `interaction.editReply()` returned a non-editable API message shape, causing the final result edit to still hit the expired interaction webhook after 15+ minutes.

## [v0.5.58] - 2026-05-04

### Added
- `/la-stats` now includes process-lifetime ScraperAPI usage: total requests, success/failure split, network errors, last-used time, and per-key counts. Long stronghold scan result/DM cards also show how many ScraperAPI requests that scan consumed when non-zero.

### Notes
- Counts are bot-side in-memory counters and reset on restart/redeploy. They are meant to catch accidental quota burn during LoaLogs scans, not replace ScraperAPI's account dashboard.

## [v0.5.57] - 2026-05-03

### Changed
- Cross-server list broadcast headlines no longer include the requester display name. Notifications now read like `Name was added to Blacklist` instead of `Name was added to Blacklist by Officer`, while internal audit fields remain stored for permission checks and owner review.

## [v0.5.56] - 2026-05-03

### Fixed
- Long-running `/la-list enrich` and `/la-roster deep:true` scans no longer fail with `DiscordAPIError[50027]: Invalid Webhook Token` after Discord's ~15-minute interaction webhook window expires. After the first progress card is created, scan flows now keep the Discord `Message` object and update it with `message.edit()` via the bot token for progress/final cards.
- Stronghold deep scans now react to lostark.bible `429` responses even when the retry eventually succeeds. Candidate pacing ramps up to an 8s gentle-mode ceiling after rate-limit retries, and per-candidate retry warnings are suppressed in gentle scans so logs no longer fill with red `HTTP 429 ... waiting ...` lines. Progress/result cards surface a compact `429 retries` count instead.

### Notes
- This specifically covers scan runs that exceed the original interaction token lifetime, such as large guild scans still in progress around 30+ minutes.

## [v0.5.55] - 2026-05-03

### Fixed
- `/la-search` evidence dropdown picked the wrong entry when a result was on multiple lists but only some carried an image. Old logic `r.black || r.white || r.watch` returned the first truthy entry regardless of whether it had evidence; clicking the dropdown then surfaced "No evidence" even though the option existed. Both dropdown construction and the on-click handler now pick the entry with the image (priority black → white → watch). Embed label/color/title-emoji follow the picked entry too.
- `/la-help lang:en` in the owner server exceeded Discord's 2000-char message-content cap (~2106 chars EN, ~1964 VN). Discord rejected the reply silently. Help text now ships as an embed description (4096-char ceiling) instead of message content; smoke-test shows EN owner at 2270 chars, well under the new limit.
- Help text for `/la-roster` was missing the `[deep_limit]` option (added in v0.5.x); `/la-list edit` was missing the `[additional_names]` option. Help, README, and smoke test now all list both.

### Notes
- 42/42 tests pass.
- Synced README's `/la-list edit` row with the new option per `feedback_sync_help_docs` rule.

## [v0.5.54] - 2026-05-03

### Added
- **Continue scan** button on `/la-list enrich` and `/la-roster deep:true` result cards. When a scan stops early (Stop button) or hits the candidate cap, the result card now offers Continue alongside Save/Discard. Continue resumes the same scan with prior `scannedNames` fed back as `excludeNames`, so the next pass walks only fresh candidates without re-fetching already-visited profiles.
- **Hidden roster notice** block on the unified result card. When the target's roster is hidden on bible, the embed renders a `🔒` notice explaining stronghold-fingerprint detection mechanics (matches by SH name + roster level, only sees alts in the same guild). Detected once at the start of an enrich pass via `buildRosterCharacters({ hiddenRosterFallback: true })`, then cached on the session so Continue passes don't re-probe.
- `bot/utils/scanResultEmbed.js` (new): unified post-scan embed + button matrix for both commands. State machine derives `completed` / `stopped` / `cap-hit` from the result envelope; button row picks Confirm / Continue / Save partial / Discard based on (kind, hasAlts, hasRemaining).
- `bot/utils/rosterDeepSession.js` (new): 5-min TTL session store for `/la-roster` Continue. Caches `meta` + `guildMembers` + `primaryEmbedJSON` so a resume click doesn't re-scrape the visible roster page or the blacklist/whitelist match.

### Changed
- `detectAltsViaStronghold` accepts a new `excludeNames: string[]` option that filters base candidates BEFORE applying `candidateLimit`. Result envelope adds `scannedNames`, `totalEligibleInGuild`, and `excludedCandidates` so a cumulative remaining-count stays correct across multiple resume passes.
- Enrich post-scan flow consolidated: four branch-specific embed builds (completed-with-alts, completed-no-alts, stopped-with-alts, stopped-no-alts) collapse into a single `buildScanResultEmbed` call. Session lifecycle moves earlier so Continue button has access regardless of new-alt count.
- `/la-roster deep:true` result moves the alt list off the main roster card into a dedicated second embed. Visible-roster callers see `[main roster card] [scan result card]` stacked; hidden-roster callers see `[hidden roster + list hits] [scan result card]`.

### Notes
- 42/42 tests pass.
- Continue across multiple passes accumulates `allDiscoveredAlts` and `scannedNames` on the session; Confirm at any point saves whatever is currently in `newAlts` (cumulative diff vs `entry.allCharacters`).
- `buildEnrichPreviewReply` removed from `enrich/ui.js` since `buildScanResultEmbed` now handles all post-scan paths.

## [v0.5.53] - 2026-05-03

### Added
- Live progress embed for `/la-list enrich` and `/la-roster deep:true` now lists the **alt names found so far** instead of just a count. Each match shows `• <Name> · <Class> · <ilvl>` so the officer can confirm the scan is finding real targets in real time. Cap of 12 visible names with `... and N more` overflow line keeps the description well under Discord's 4096-char limit.
- `detectAltsViaStronghold` `onProgress` payload now includes a shallow-copied `alts` array. The detector emits per 5 candidates so name list updates within 7-8 seconds of a new match (vs every 25 candidates / 37+s before).

### Changed
- Progress embed footer label shifted from "30s update interval" to "15s update interval" to match the throttle change shipped in `d811c18`.

### Notes
- 42/42 tests pass.

## [v0.5.52] - 2026-05-03

### Added
- **Stop button** on every long-running stronghold scan (`/la-list enrich`, `/la-roster deep:true` hidden + visible). Officers can interrupt a scan that's clearly stuck (e.g. bible blanket-rejecting requests) without waiting for the 15-min Discord webhook timeout. Click feedback is immediate ephemeral ack ("Stop signal sent · worker exits at end of current candidate"); the embed flips its button to disabled "Stopping..." on the next progress tick. Final post-scan card on cancel reads `🛑 Scan stopped · Ainslinn` with scanned/failed counts and a hint to retry off-peak.
- `bot/utils/scanSession.js` (new): module-level Map keyed by short sessionId tracks active scans. `registerScan` / `unregisterScan` lifecycle is wrapped in `try/finally` so a thrown scan still releases its slot. `buildStopButtonRow(sessionId, opts)` ships the standard Stop-scan button row used by both progress embeds.

### Changed
- Scan worker now emits `onProgress` every **5 candidates** instead of every 25, so the embed has fresher progress data between throttled UI edits. Console log stays at per-25 (operator-facing).
- Progress UI throttle tightened **30s → 15s** in both enrich and roster handlers. Math: 15s × ~60 ticks over a 15-min scan = well under Discord's 5 edits/5s rate-limit ceiling. Users reported the 30s gap felt frozen between updates.
- `detectAltsViaStronghold` accepts a shared `cancelFlag = { cancelled: false }` option; the scan worker checks it at the top of each candidate iteration and exits early. Result includes `cancelled: true/false` so callers can render a distinct "stopped" embed.
- Hidden-roster + visible-roster paths in `rosterHandler.js` both wire the cancelFlag through `detectAltsViaStronghold` and present the Stop button identical to enrich.

### Notes
- Cancellation auth: the user who started the scan can always stop it; any officer/senior can stop any scan.
- Worker may still complete its in-flight `fetchCharacterMeta` (a few seconds) before exiting because we don't pass an AbortSignal yet · acceptable trade-off vs the complexity of wiring abort through the rate-limit retry layer.
- 42/42 tests pass.

## [v0.5.51] - 2026-05-03

### Changed
- Wave 2 polish batch · prettier visual hierarchy across four more result embeds:
  - **`/la-search` results card**: title now `🔍 Search · "<query>"`. New top-of-description summary breaks down list-status counts (`⛔ 3 · ⚠️ 2 · ✅ 1 · ❓ 5 clean`) so officers see triage at a glance before scanning the result list. Footer reorganised: filters first, source-of-truth second.
  - **`/la-list * broadcast` cross-server card**: title becomes `📩 List <action> broadcast`; description leads with a single headline `⛔ [Name] was added to Blacklist by Officer.` so recipients absorb the change in one read instead of parsing fields. Reason promoted to full-width field; raid + relative-time stay inline. Footer cites `/la-setup off` as the mute path.
  - **`/la-list multiadd` template + preview embeds**: footer text uses middot separators, preview uses `buildSessionFooter(5, 'only the uploader can confirm')` for consistency with the enrich preview. `buildNoValidRowsEmbed` migrated to `buildAlertEmbed` for severity color match. Preview description gets a one-line headline instead of footnote-only error count.
  - **Bulk add summary embed**: description headline shows success rate `12 of 15 added (80%)`. Footer cites submitter explicitly with "Submitted by X".

### Notes
- 42/42 tests pass. No handler signatures changed; pure UI polish.
- ACTION_VERB lookup table in broadcasts replaces the inline `actionCap` string so `added/edited/removed` map to grammatically clean prepositions in the headline ("added to" / "edited in" / "removed from").

## [v0.5.50] - 2026-05-03

### Fixed
- Scan progress embed (`/la-list enrich` + `/la-roster deep:true`) now renders the elapsed-time line as a live Discord-native relative timestamp instead of leaking the raw `<t:UNIX:R>` token. Discord parses timestamp tokens only inside message content + embed description, NOT inside footers / titles, so the "started X ago" line moved from footer to description. Footer now carries the static `Backoff Xms · 30s update interval` info instead.

### Notes
- Visual: officers watching a long scan now see an elapsed-time ticker that updates every minute as Discord re-renders the embed client-side, without needing the bot to push edits for each tick.
- 42/42 tests pass.

## [v0.5.49] - 2026-05-03

### Changed
- `/la-roster` visible-roster card polish:
  - Title now reads `🛡️ <Name>'s Roster · N characters` instead of `Roster - <Name>`. Character count up front gives an at-a-glance read.
  - Description gets a top-line summary `Top character: <Name> · <Class> · <ilvl>` so the highest-geared char is visible without scanning the full list.
  - Footer changes from `N character(s) · lostark.bible` to `Source: lostark.bible · re-run /la-roster to refresh` (count moved to title, replaced with a refresh hint).

### Notes
- 42/42 tests pass.

## [v0.5.48] - 2026-05-03

### Changed
- `/la-status` server status card polished. Author header replaces bare title; new headline at the top of the description summarises overall health (`All monitored servers online` / `Some servers are offline` / `Maintenance window in progress`) so the embed reads at a glance without parsing per-server fields. Per-server status entries stay as inline fields with the same status glyphs (🟢/🔴/🟡). Footer cites the source page (`playlostark.com`) and tells the user how to refresh.
- `STATUS_GLYPH` lookup table replaces the inline glyph switch so the same icons are reused in the description headline and the field values.

### Notes
- 42/42 tests pass.

## [v0.5.47] - 2026-05-03

### Changed
- `/la-stats` dashboard polished. Author line + descriptive intro replace the bare title; uptime now formatted as `2d 4h 13m` instead of bare hours/minutes; new "Started <relative>" line under the bot stats; new "Activity (last 7 days)" field showing recent blacklist additions as a growth pulse.
- Field icons pulled from `ICONS` token instead of inline glyphs. Empty separator field (`​`) inserted between the top stat row and the activity field for visual grouping.
- Footer adds "Officer-only command · ephemeral reply" so observers know the embed is invisible to non-callers.

### Notes
- 42/42 tests pass.

## [v0.5.46] - 2026-05-03

### Fixed
- `fetchCharacterMeta` now builds fresh fetch options for each JSON retry and HTML fallback instead of reusing the same `AbortSignal.timeout(...)`. This removes a hidden failure mode where the 5s retry wait left the second request with a nearly-expired timeout, causing recoverable candidate probes to count as failed.
- Candidate meta retry now treats transient bible `502/503/504` responses like `429`: in gentle scans it waits and retries once before falling back or counting the candidate as failed. This applies to both `/la-list enrich` and `/la-roster deep:true` because both use the same stronghold detector.
- Guild member JSON -> HTML fallback now also gets a fresh timeout signal.

### Changed
- Help/runtime comments now describe the gentle scan as ~10-15 minutes instead of the old fast-scan ~5-7 minute estimate.

### Notes
- Added a regression test proving transient profile failures retry against a fresh timeout signal.

## [v0.5.45] - 2026-05-03

### Changed
- `/la-list view` paginated browse and `/la-list view type:trusted` redesigned for breathing room and visual hierarchy. Replaced the cramped one-line-per-entry description with a two-line layout:
  - **Line 1**: position number, list-type icon, name (linked to lostark.bible roster), scope tag in code-style brackets.
  - **Line 2** (`└ ` tree-prefixed): reason (truncated to 80 chars), raid in code-style backticks, relative-time, evidence link (when present).
  - Empty line between entries so the page reads more like a card stack than a wall of text.
  - Header line at top of description shows `Showing N of M entries · page X / Y` so users get context without hunting in the footer.
- Pagination row now adds a non-clickable middle button showing the page indicator (`X / Y`) so it reads at a glance even when the embed has scrolled. Previous + Next buttons gain icon glyphs from `ICONS` instead of inline arrow chars.
- Expired-session row reads `Session expired · re-run /la-list view` on the disabled middle button so the user knows what to do, instead of just two greyed-out arrows.
- `buildEvidenceEmbed` adds the entry's roster URL as the embed URL (clickable title) and uses inline `Raid · List · Added` fields for a cleaner card.
- All inline hex colors removed; uses `COLORS.trustedSoft` for the trusted list embed and `COLORS.info` for the all-lists view.

### Notes
- Description hard-cap at 4096 chars enforced via `.slice(0, 4096)`. With 10 entries × ~200 chars/entry the typical page is ~2000 chars, well clear.
- 42/42 tests pass.

## [v0.5.44] - 2026-05-03

### Changed
- Bot-wide em-dash purge per the no-em-dash project rule. ~220 occurrences swept across 36 files (handlers, services, models, utils, config). Spaced em-dashes (` — `) collapsed to middot (` · `) so user-facing copy and bullet-list separators read consistently with the existing list-view / progress-embed style. Bare em-dashes inside identifiers and ranges fell back to regular hyphen (`-`).
- Files touched: `bot/handlers/helpHandler.js` (the heaviest, 61 occurrences in the help text), all `bot/handlers/list/**` files, top-level handlers, `bot/handlers/setup/**`, `bot/services/**`, `bot/models/**`, `bot/utils/**`. Comments + docstrings included since the project rule applies bot-wide.

### Notes
- 41/41 tests pass.
- This is the cleanup pass before the broader "prettier embed" rework Traine asked for; consistent typography is foundation for the visual polish that follows.

## [v0.5.43] - 2026-05-03

### Changed
- `detectAltsViaStronghold` (powering `/la-list enrich` + `/la-roster deep:true`) defaults the per-candidate scan to **gentle** mode now, matching the Phase 1 verification scan parameters that successfully found Ainslinn's 5 alts. Concrete defaults:
  - **concurrency = 1** (sequential, was 3)
  - **backoff floor = 1500ms** (was `config.scanBackoffMinMs` = 300ms)
  - **retryOnRateLimit = true** (was false). 429s now wait 5s and retry once at the `fetchCharacterMeta` layer instead of immediately counting as failed.
- The original "fast" preset (concurrency 3, no retry, 300ms floor) is preserved as opt-in via `mode: 'fast'`. Fast is appreciably faster when bible is cool but had a 100% failure rate during peak hours on Bao's 2026-05-03 4:30 PM scan, which is what motivated this default flip.
- The detector's return now exposes `mode` and `retryOnRateLimit` so progress / preview embeds can render the actual run config, not just the request.

### Why
- The Phase 1 verification POC that found Ainslinn's 5 alts at #70/#109/#154/#188/#267 ran sequentially with a 1.5s throttle and observed a 25.8% failure rate — high but workable. The current production fast preset hit 100% failure at peak hours because bible blanket-rejects bursty traffic and there is no retry to give a second chance. Making gentle the default brings production parity with the POC that the memory anchor data was collected from.

### Notes
- Wall-clock estimate for `/la-list enrich` shifts from "~5-7 min" to **"~10-15 min"** in the embed copy. The Discord webhook reply ceiling is 15 min so cap 300 + gentle pace fits with a slim margin; cap 250 is a safer bet on hot bible days. Officers can override per invocation via `deep_limit`.
- `bot/handlers/list/enrich/index.js` and `bot/handlers/rosterHandler.js` initial progress embeds now seed `currentBackoffMs: 1500` so the very first paint shows the gentle pace correctly before the scan has emitted its first onProgress tick.
- 41/41 tests pass.

## [v0.5.42] - 2026-05-03

### Added
- `/la-list add` success card now ships with an **Enrich now** button when the entry was created against a hidden roster. Officers / entry owners can hit the button to kick off the same stronghold scan as `/la-list enrich` without re-typing the name. Members landing on the card cannot bypass the gate; the button click re-validates officer permission + the 30s per-entry cooldown server-side.
- New embed field "Hidden roster detected" added to the success card explaining what the button does and the expected wall-clock (5-7 min). Field is only attached when `rosterVisibility === 'hidden'`.
- `bot/handlers/list/enrich/index.js` `handleListAddEnrichHiddenButton` extracted as the button handler. Shares the post-validation pipeline with `handleListEnrichCommand` via a new private `runEnrichFlow(interaction, { name, cap })` helper, so slash + button paths emit identical progress + preview embeds.

### Changed
- `bot/handlers/list/services/addExecutor.js` `executeListAddToDatabase` return now includes a `components` array (empty when roster is visible). Three consumers updated to relay `result.components ?? []` to Discord:
  - `list/add/command.js` (auto-approve path)
  - `list/quickadd/index.js` (modal-driven add)
  - `list/services/approvals.js#notifyRequesterAboutDecision` (approval-flow requester ping)
- `bot.js` dispatch grows a new branch for the `list-add:enrich-hidden:<encodedName>` button customId family.

### Notes
- 41/41 tests pass. No DB schema change; the button is computed from the existing `rosterVisibility` field returned by `buildRosterCharacters`.
- Bulk add (`/la-list multiadd`) intentionally does NOT attach the button per-row; it ships a single aggregate summary embed where per-entry buttons would clutter.

## [v0.5.41] - 2026-05-03

### Added
- `/la-roster deep:true` now shows the same live progress embed as `/la-list enrich`. Both deep-scan paths (visible-roster fallback + hidden-roster fallback) emit a 0% progress embed when the candidate fan-out begins, then update via the shared 30s-throttled `onProgress` callback. Progress bar, scanned/total count, alts found, failed count, current backoff, relative timestamp, all consistent across the two commands.
- `bot/utils/scanProgressEmbed.js` (new): generic `buildScanProgressEmbed({ title, subtitle, color, titleIcon, progress })` shared by enrich + roster. Wraps `buildAlertEmbed` with a 20-character progress bar plus the standard "Backoff Xms · started <relative>" footer.
- `bot/utils/ui.js` exports `buildProgressBar(percent, width)` so any future scan-style UI can reuse the same glyph treatment.

### Changed
- `bot/handlers/list/enrich/ui.js` `buildEnrichProgressEmbed` is now a thin wrapper that adds the list-type icon + color (blacklist/whitelist/watchlist context) on top of the shared embed builder.
- `bot/handlers/rosterHandler.js`:
  - Hidden-roster path: replaces the previously-static intermediate state with the progress embed; onProgress wires through `makeRosterScanProgressCallback`.
  - Visible-roster path: pre-fetches `meta` + `guildMembers` so the initial 0% embed has guild context, then passes them to `detectAltsViaStronghold` (the detector skips its own internal target/guild fetches when both are pre-supplied). The final editReply at the bottom of the branch overwrites the progress embed with the full roster card + evidence + deep-scan addFields.
- The visible-roster trade-off: during the 5-7 minute scan the user sees only the progress embed (not the partial roster card with progression / char list). The roster card was being built in memory but never rendered before the scan anyway, so nothing is actually lost; the final reply renders the complete card.

### Notes
- 41/41 tests pass. No handler signatures changed; both deep-scan call sites still accept all the same options.
- Discord webhook 5-edits-per-5s ceiling: 30s throttle = ~10-14 edits over a typical scan, well clear.

## [v0.5.40] - 2026-05-03

### Added
- `/la-list enrich` now surfaces **live progress** during the 5-7 minute stronghold scan instead of leaving the officer staring at a static "Running stronghold deep scan..." line. The embed updates every ~30s with a 20-character text progress bar, scanned/total candidate count, alts-found count, failed count, current adaptive backoff value, and a Discord-native relative timestamp showing when the scan started.
- `bot/handlers/list/enrich/ui.js` exports `buildEnrichProgressEmbed` and a small `buildProgressBar` helper.
- `bot/services/roster/altDetection.js` `detectAltsViaStronghold` accepts an `onProgress` callback. The hook fires at the same per-25 cadence as the existing console log, with a fire-and-forget call so a slow / rate-limited UI edit cannot bottleneck the scan worker.

### Changed
- `enrich/index.js` initial reply switches from a one-liner to the structured progress embed (0% bar, ready to update). Throttled to one Discord edit every 30s (10-14 updates over a typical 5-7 min scan; well under Discord's 5-edits-per-5s webhook ceiling).
- The "no alts matched" post-scan reply migrated from plain content to an INFO embed with scanned / failed counts as fields and a contextual footer ("rate-limit retry hint" if failures > 0, "below 1700 ilvl or no alts in guild" otherwise).

### Notes
- The final 100% progress tick is intentionally suppressed because the post-scan branch (preview-with-alts or no-alts-matched) overwrites the embed immediately afterwards; emitting "100%" would flicker for milliseconds before being replaced.
- 41/41 tests pass.

## [v0.5.39] - 2026-05-03

### Fixed
- `/la-list enrich` and `/la-roster deep:true` regressed after the v0.5.x ScraperAPI hardening: the gate was too coarse and disabled ScraperAPI fallback even on the **single-request** meta + guild member probes, not just the high-fanout candidate scan. When bible was rate-limiting (very common during peak hours), the single fetch returned empty and there was no fallback, so officers saw `Guild Member List Unavailable` immediately, never reaching the actual scan. Reproduced by Bao on Ainslinn (which previously found 5 alts cleanly).
- Both call sites (`bot/handlers/list/enrich/index.js`, `bot/handlers/rosterHandler.js`) now omit `allowScraperApi: false` on the pre-flight `fetchCharacterMeta` + `fetchGuildMembers` calls. ScraperAPI is still hard-locked OFF for the per-candidate scan (`useScraperApiForCandidates: false`); that is the actual high-fanout path the .env warning is about.

### Notes
- Updated the in-progress message text on `/la-list enrich` from "ScraperAPI off" to "candidate ScraperAPI off" to reflect the more precise gate.
- Dead `allowScraperApiForTarget` / `allowScraperApiForGuild` options dropped from both call sites since `targetMeta` and `guildMembers` are pre-supplied (the detector's own internal fetches never run when callers pass these in).
- 41/41 tests pass.

## [v0.5.38] - 2026-05-03

### Changed
- Wave 1 alert sweep finishing pass on the `/la-list add` approval flow files. Failure / guard alerts that are NOT pure state-change audit lines were converted to `buildAlertEmbed`:
  - `list/add/approvalButton.js`: approval-execution-failed (also threaded through syncApproverDmMessages + notifyRequesterAboutDecision so requester sees the same structured failure card the seniors do).
  - `list/add/overwriteButton.js`: request-expired, original-entry-missing, overwrite-failed.
  - `list/add/editApproval.js`: original-entry-missing, move-blocked, scope-change-raced. Trusted-block branch dropped its redundant content prefix in favour of the existing trusted block embed.
  - `list/add/evidenceButton.js`: not-authorised, request-expired, no-evidence-available.
  - `list/enrich/index.js`: officer-only-command guard.

### Notes
- Pure status-change messages paired with `buildApprovalResultRow(...)` button rows stay as plain `content` strings (e.g. "Approved by X" / "Rejected by X" / "Kept existing entry" / "Overwritten by X" / "Edit approved by X"). These are audit-trail metadata lines, one short sentence each, and the button row carries the visual semantic. Mixing embeds for status + buttons would add ceremony without info gain.
- The "Bot connected" channel test message in `setup/guildSetup.js` (auto-deletes after 30s) likewise stays as plain content; it's an inline channel confirmation, not a reply.
- 41/41 tests pass.

## [v0.5.37] - 2026-05-03

### Changed
- Wave 1 alert sweep extended to top-level handlers + setup. Plain-text replies migrated to `buildAlertEmbed`:
  - `autoCheckHandler.js`: auto-check-failed.
  - `rosterHandler.js`: no-roster-with-suggestions, no-roster-bare, roster-fetch-failed.
  - `searchHandler.js`: bible-unavailable, no-results, no-results-with-filters, not-your-session, evidence-unavailable, search-failed.
  - `systemHandlers.js`: status-fetch-failed, state-reset (success card).
  - `setup/guildSetup.js`: wrong-channel-type, missing-permissions (used by both autochannel + notifychannel via replace_all), server-only, manage-server-required.
  - `setup/syncImages.js`: evidence-channel-missing.
  - `setup/remote.js`: senior-only, not-your-session, owner-guild-id-missing, channel-option-required, wrong-channel-type, missing-permissions, scope-required.

### Notes
- The "✅ Bot connected!" test message in `setup/guildSetup.js` (sent into the configured channel itself, then auto-deleted after 30s) intentionally stays as plain content - it's a brief one-liner meant to be visible inline in the channel as a connection confirmation, not a structured alert.
- 41/41 tests pass.

## [v0.5.36] - 2026-05-03

### Changed
- Wave 1 alert-to-embed sweep across the `/la-list *` command surface. Plain-text replies that carried severity icons (❌/⚠️/✅/🛡️) are migrated to `buildAlertEmbed` calls so the alert family reads consistently: severity-coded color, icon prefix, structured fields, optional footer hints. Files touched in this commit:
  - `list/add/command.js`: 5 guard alerts (server-only, reason-required, invalid-attachment, approval-delivery-failed, proposal-failed).
  - `list/edit/command.js`: 6 guards (server-only, entry-not-found, officer-only-option, no-changes, scope-not-applicable, scope-change-blocked, no-effective-changes, trusted-block).
  - `list/edit/applyNow.js`: move-blocked + scope-change-raced + edit-failed.
  - `list/edit/approvalRequest.js`: approval-delivery-failed + edit-request-sent (info-styled).
  - `list/enrich/index.js`: 7 guards (no-list-entry, profile-not-found, no-guild, guild-list-unavailable, session-expired, not-your-session × 2, internal-error).
  - `list/multiadd/index.js`: 4 guards (server-only, template-failed, invalid-attachment, parse-failed, unknown-action).
  - `list/multiadd/attachment.js`: returns clean reason strings (icon prefix moved to caller's embed).
  - `list/multiadd/confirmButton.js`: 5 alerts (request-expired, not-your-request, bulk-cancelled, approval-routing, delivery-failed, request-failed).
  - `list/multiadd/approvalButton.js`: 2 guards (not-authorised, request-expired).
  - `list/quickadd/index.js`: 3 alerts (reason-required, approval-delivery, quick-add-failed).
  - `list/trust/index.js`: 5 alerts (officer-only, not-trusted, blacklisted, already-trusted, success cards via buildAlertEmbed with titleIcon/color overrides).
  - `list/remove/index.js`: not-found + remove-failed.
  - `list/view/index.js`: 5 alerts (server-only, trusted-empty, all-empty / list-empty, not-your-session, view-failed).
  - `list/check/index.js`: ocr-failed, no-names-detected, check-failed.

### Notes
- Approval-flow status messages ("Approved by X" / "Rejected by X") in `add/approvalButton.js` and `add/editApproval.js` are intentionally kept as plain `content` strings because they pair with `buildApprovalResultRow(...)` button rows; the status header + button row pattern is the approval audit trail and each status line is one short metadata sentence, not a multi-field alert.
- 41/41 tests pass. No handler signatures changed.

## [v0.5.35] - 2026-05-03

### Changed
- Sweeping color-token migration: every embed-color call site that used a Discord-native palette hex (`0xed4245`, `0xfee75c`, `0x57f287`, `0x5865f2`, `0x99aab5`, `0x3b82f6`) or a known shade (`0x57d6a1` trustedSoft, `0xf1c40f` gold, `0x95a5a6` greyDark) now imports from `bot/utils/ui.js` `COLORS`. Touches 17 files across handlers/list/, handlers/setup/, and the top-level handlers (`rosterHandler`, `searchHandler`, `systemHandlers`, `statsHandler`, `helpHandler`, plus enrich/data and view/ui).
- `bot/handlers/list/helpers.js`: `buildListEditSuccessEmbed` and `buildListAddApprovalEmbed` migrated to `buildAlertEmbed` with `titleIcon`/`color` overrides so the edit success card and the approval-request DM card carry the same alert family layout (severity-driven timestamp + footer rendering) while keeping their list-type icon and color identity. `getListContext` now reads colors from `COLORS` instead of inlining hex.
- `bot/utils/ui.js` `COLORS` extended with `trustedSoft` (0x57d6a1, list-view trusted), `gold` (0xf1c40f, owner header in /la-remote), `greyDark` (0x95a5a6, inactive guild marker).

### Notes
- Admin-only divergent shades (0x2ecc71, 0xe74c3c, 0x9b59b6, 0x3498db) in `setup/remote.js` and `setup/syncImages.js` left inline. Intentional palette divergence for admin UX differentiation.
- Plain-text alert replies (~101 across 25 files) are the next wave - to be migrated to `buildAlertEmbed` in follow-up commits.
- 41/41 tests pass.

## [v0.5.34] - 2026-05-03

### Changed
- `bot/handlers/list/services/addExecutor.js` migrated to the new alert pattern. The success "Entry Added" card no longer builds a raw `EmbedBuilder`; it uses `buildAlertEmbed` with `titleIcon`/`color` overrides so it carries the list-type icon (⛔/✅/⚠️) and matches the rest of the alert family's layout. Six guard returns (trusted-exact, no-roster + suggestions, no-roster bare, ilvl-too-low, trusted-alt, duplicate) now drop their cosmetic icon prefix from `content` because user-facing render suppresses content when an embed is present (see `add/command.js#L110`); the remaining `content` strings are short summaries for log-style consumers (`approvalButton.js` error fallback, `bulk.js` result reporting).

### Notes
- This is the first migration after the `ui.js` foundation. Pattern locked in: alert-shaped → `buildAlertEmbed` with severity; list-typed → add `titleIcon`/`color` overrides; success card with structured fields → SUCCESS severity + list-type override.
- Commands and routes untouched; consumer contract preserved (`{ ok, content?, embeds, entry?, isDuplicate?, existingEntry? }`).

## [v0.5.33] - 2026-05-03

### Added
- `bot/utils/ui.js`: cross-handler UI tokens. Exports `COLORS` (Discord-native palette + trusted-blue), `ICONS` (severity / status / action / persona buckets), and helpers `relativeTime`, `absoluteTime`, `buildSessionFooter`, `buildCooldownLines`. Ported from RaidManage's `src/raid/shared.js` so both bots read consistently.
- `bot/utils/alertEmbed.js` now accepts `titleIcon` and `color` overrides so list-typed embeds (blacklist/whitelist/watchlist context) can carry their own icon and color while keeping the rest of the layout consistent.
- `test/ui-tokens.test.js`: 9 tests covering color hex codes, icon presence, native timestamp format, session-footer string, cooldown-line stacking.

### Changed
- `bot/handlers/list/enrich/ui.js` migrated to the new pattern as the exemplar for the broader rework: pulls icons + session-footer helper from `bot/utils/ui.js`, delegates layout to `buildAlertEmbed` with list-type icon + color overrides, voice unchanged (English-first Artist Kitsune; warm first-person, no em-dash, no stage directions).
- `alertEmbed.js` SEVERITY_CONFIG no longer inlines hex codes; it consumes `COLORS` and `ICONS` from `ui.js`. Behaviour identical for existing callers; severity icon prefix can now be suppressed by passing `titleIcon: ''` if a handler wants no icon at all.

### Notes
- Migration of remaining ~25 inline `new EmbedBuilder` callsites is staged for follow-up commits, one command at a time. Voice across LoaLogs stays English; sister bot RaidManage stays VN-first.
- 41/41 tests pass.

## [v0.5.32] - 2026-05-03

### Added
- `/la-list edit` gains an `additional_names` option: comma-separated alts to append to the entry's `allCharacters`. Officer/senior or entry owner only. Members with the option set get a clear reject (the approval flow does not carry `allCharacters` deltas through to the apply step, so silent dropping was the alternative). Designed to fill the gap where `/la-list enrich` cannot run, namely a target with hidden roster AND no guild (no candidate pool to walk).
- `bot/utils/names.js` exports a pure `parseAdditionalNames` helper (split, trim, title-case, dedupe within input + against existing roster + entry's primary name). Returns `{ added, duplicates }` so the success message can surface skipped duplicates without confusing the officer.
- `test/parse-additional-names.test.js`: 9 tests covering empty input, dedupe within input, dedupe against existing/primary, mixed partition, non-string input.

### Notes
- Persisted via `$addToSet` with `$each` for in-place edits; merged into the new `allCharacters` array for cross-list moves so `name` stays the primary identifier and the appended alts ride along.
- Help text in `/la-help` does not yet surface the new option (parallel work in progress on `bot/handlers/helpHandler.js`); the option still appears in Discord's slash-command UI auto-help.

## [v0.5.31] - 2026-05-03

### Removed
- Phase 4d cleanup: `bot/utils/deprecation.js` and `test/deprecation.test.js` deleted; the import + `usedLegacyName` finally block in `bot.js` are gone. The deprecation banner served its purpose during the (compressed) Phase 4b window; with the legacy aliases unregistered in Phase 4c, no slash invocation can reach a legacy name anymore so the helper has no callers.

### Notes
- Test count drops from 26 to 17 (9 deprecation tests removed alongside the helper).
- Phase 4 is now complete. Final command surface: 8 public + 2 owner commands, all `/la-` prefixed.

## [v0.5.30] - 2026-05-03

### Removed (BREAKING)
- Phase 4c hard cutover: legacy slash command names (`/status`, `/reset`, `/roster`, `/search`, `/list`, `/listcheck`, `/lahelp`, `/lasetup`, `/lastats`, `/laremote`) are no longer registered with Discord and no longer dispatch in `bot.js`. Every bot command now lives under the `/la-` prefix exclusively. Originally targeted 2026-05-17 (2-week soft-deprecation window); pulled forward to 2026-05-03 by Traine to wrap Phase 4 in a single sitting.
- `bot/commands.js` `PUBLIC_COMMAND_DEFS` and `OWNER_COMMAND_DEFS` are now single-name arrays; `buildCommands` and `buildOwnerCommands` register one command per entry (no more flatMap dual-registration).
- `/la-help` text drops the 2-week transition notice; line replaced with a one-liner explaining the `/la-` autocomplete grouping.
- `/la-setup defaultscope` description text updated from `/list add` to `/la-list add`.

### Notes
- Deprecation banner from Phase 4b (`bot/utils/deprecation.js` + `bot.js` finally block) intentionally kept this commit. It is now defensive only - covers the window where Discord may still cache a stale legacy registration after the deploy. Phase 4d will remove it next.

## [v0.5.29] - 2026-05-03

### Added
- `bot/utils/deprecation.js`: Phase 4b deprecation banner helper. Maps each legacy command name (`status`, `list`, `lahelp`, ...) to its modern `la-` twin and includes the hard cutover date (2026-05-17). For `/list ...` the banner appends the active subcommand so the note is directly actionable.
- `bot.js` dispatch wraps the legacy-name branch with a `finally` block that fires a single ephemeral `followUp` carrying the banner string. Banner is suppressed for modern names and skipped if the handler never replied or deferred.

### Notes
- Approach choice: followUp instead of prepending content. Decoupled from every handler's reply shape (content / embeds / files / mixed) so the banner appears uniformly without touching ~10 handler files.
- followUp is ephemeral and fires once per legacy invocation; modern `/la-*` invocations stay silent. Phase 4c (2026-05-17) removes both the legacy aliases and this banner code (Phase 4d).

## [v0.5.28] - 2026-05-03

### Changed
- Phase 4a (Direction D rollout): every slash command is now registered with both its legacy name and its `la-` prefixed twin. `/status` + `/la-status`, `/list` + `/la-list`, `/lahelp` + `/la-help`, etc. - both invocations route to the same handler in `bot.js`. Soft-deprecation window: 2 weeks before the legacy aliases come out (Phase 4c).
- `bot/commands.js` refactored: each command is now a builder function that takes a name; `PUBLIC_COMMAND_DEFS` and `OWNER_COMMAND_DEFS` arrays drive the dual-registration loop. No behavior change in the handlers themselves.
- `/lahelp` and `/la-help` text rewritten to surface the new names with a one-line transition notice. Legacy names still work; the help text shows the new names so users learn the new mental model first.
- `.gitignore` adds `docs/` per Traine - design docs stay outside the Railway deploy artifact. The existing `phase4-command-surface-refactor.md` is untracked but kept locally.

## [v0.5.27] - 2026-05-03

### Docs
- `docs/phase4-command-surface-refactor.md`: Phase 4 writing-plan covering the command surface audit and refactor directions. Direction B (entity-based split into `/la-blacklist` / `/la-whitelist` / `/la-watchlist`) was rejected by Traine because users are already used to the `/list ...` prefix. Direction D approved instead: keep the `/list` subcommand tree intact, rename top-level to `/la-list`, and add `la-` prefix to every other top-level command so Discord autocomplete groups all bot commands under `/la`. Five open questions remain (deprecation window length, multiadd-merge, /listcheck rename target, dashed-form for legacy `la*` commands, welcome embed flow). No code shipped here — design only.

## [v0.5.26] - 2026-05-03

### Added
- `/list enrich <name>` subcommand. Officer-only. Runs a stronghold deep scan against an existing list entry (blacklist / whitelist / watchlist), surfaces a confirm-dialog embed with discovered alts that are NOT yet in the entry's `allCharacters`, and on confirm appends them with `$addToSet`. Deep scan respects `STRONGHOLD_DEEP_CANDIDATE_LIMIT` (default 300, override via `deep_limit` option). Reuses the meta cache + adaptive backoff shipped in v0.5.25 so back-to-back `/list enrich` invocations on the same guild hit warm cache instead of refetching.
- 30-second per-entry cooldown to prevent accidental double-runs from doubling bible quota burn. 5-minute confirm session TTL.

### Notes
- Permission gate: officers/seniors only. The original entry already passed approval; enrichment only appends mechanically-matched alts (same stronghold name + roster level on bible), so no additional approval flow is needed.
- No cross-guild broadcast on enrich (Phase 3 MVP). The original `/list add` already broadcast the entry; enrichment is treated as an internal cleanup. Can be added later if audit trail is desired.

## [v0.5.25] - 2026-05-03

### Added
- `bot/utils/metaCache.js`: in-memory LRU+TTL cache for `fetchCharacterMeta` results. 30-min TTL, 5000-entry cap, LRU eviction on overflow. Successful meta is cached, transient failures (null) are not so a 429 outage cannot pin itself into the store. Tunable via `META_CACHE_TTL_MS` and `META_CACHE_MAX_SIZE`.
- Adaptive backoff inside the alt-detect `scanWorker`. Shared per-scan delay starts at 300ms, grows by 500ms on every transient failure up to 3000ms, shrinks by 100ms on every success back to the floor. All workers see the same delay so bible heat slows them down together. Tunable via `SCAN_BACKOFF_MIN_MS` and `SCAN_BACKOFF_MAX_MS`.

### Changed
- `fetchCharacterMeta` now consults the meta cache before fetching and stores successful results back. Callers can opt out with `useCache: false` (e.g. force-refresh paths). Back-to-back `/roster deep` and the upcoming `/list enrich` will hit warm cache instead of refetching the same 300 candidates.
- Deep-scan progress log now reports the current backoff value so operators can see bible heat in real time (`backoff 1800ms` next to the failed/alts counters).

## [v0.5.24] - 2026-05-03

### Changed
- `STRONGHOLD_DEEP_CANDIDATE_LIMIT` default raised 30 -> 300. A real-data scan against the Bullet Shell guild (820 members, 437 candidates at ilvl >= 1700) showed the target's five alts spread from candidate #70 down to #267 in the absolute ilvl-desc sort. The legacy cap of 30 missed every alt because the top of a large guild is dominated by other accounts' whale clusters - the target's own alts sit deeper in the sort. Smaller guilds simply finish early when candidates run out, so the cap costs nothing there.
- `STRONGHOLD_DEEP_CONCURRENCY` default lowered 6 -> 3. The scanWorker has no internal throttle and concurrency 6 triggered immediate 429 storms on bible (verified in smoke runs where 30/30 back-to-back candidates failed). Concurrency 3 halves the burst rate and lets bible's transparent rate limiter recover between fan-outs. Wall-clock impact at the new cap: ~5-7 min for a full 300-candidate scan in production, vs the legacy ~20 sec for a 30-candidate burst that returned no useful data.

## [v0.5.23] - 2026-05-03

### Changed
- `fetchCharacterMeta` and `fetchGuildMembers` (the alt-detect data path) now consume lostark.bible's SvelteKit `__data.json` endpoints instead of regex-scraping the page HTML. The structured payload removes the brittle `rosterLevel:(\d+)` / `stronghold:\{...\}` / `guild:\{...\}` matchers that were riding on bible's hydration script byte-stability. Network behavior is unchanged (same per-character GET, same ScraperAPI fallback, same 429 retry policy) - only the parse path is replaced.
- Guild member tuples now expose `combatPower: {id, score}` (or null) alongside the previous `{name, cls, ilvl, rank}`. The legacy regex captured only the first four positional fields and silently dropped combatPower; existing consumers that ignore the extra key continue to work.
- `bot/utils/bibleData.js` (new) provides `decodeBibleData` and `findBibleNode` helpers for the SvelteKit deduped data format. Pure functions, no I/O, reusable if other commands migrate later.
- HTML scrape paths kept as defensive fallbacks: the JSON endpoint is bible's internal hydration format and could shift on a deploy. Each consumer logs a warning and falls through to the legacy regex parser when the JSON layout misses the expected keys.
- `extractCharacterItemLevelFromHtml` is unchanged and still used by the HTML fallback; deliberately not migrated this round so we do not touch unrelated callers (`buildRosterCharacters`).

## [v0.5.22] - 2026-05-03

### Removed
- `/roster` no longer fetches up to 10 character pages just to surface the colored title decoration. The post-scrape `Promise.all` over `characters.slice(0, 10)` was a mandatory side request burst against `lostark.bible/character/NA/<name>` for every `/roster` invocation; the rendered output only used the title as italic suffix text. Cuts up to 10 bible round-trips per command and shrinks `/roster` time-to-first-render proportionally. Title field also removed from the rendered line so the dead conditional does not linger.

## [v0.5.21] - 2026-05-03

### Removed
- `/roster deep_scraperapi` slash option. Per team policy, ScraperAPI quota is never burned on the per-candidate fan-out scan because a single large guild (e.g. Bullet Shell) can drain the daily cap in one invocation. The `STRONGHOLD_DEEP_USE_SCRAPERAPI` env var stays in `config.js` as an emergency ops escape hatch and remains false by default.
- Dead `detectAltsViaStrongholdLegacy` (~100 lines in `bot/services/rosterService.js`). It was a remnant of the earlier refactor toward concurrent scanning, never exported, never referenced. Removed to keep the alt-detect surface single-source-of-truth.

## [v0.5.20] - 2026-04-25

### Changed
- Finished the `listHandlers.js` breakup. The old monolithic handler file is now a thin orchestrator that wires shared services into per-family factories under `bot/handlers/list/`.
- Command logic is now split by responsibility: `add`, `multiadd`, `edit`, `view`, `remove`, `quickadd`, `trust`, and `check`.
- This closes the 3-step refactor that moved pure helpers, shared closure services, and command-family handlers out of one giant file.

## [v0.5.19] - 2026-04-25

### Changed
- Step 2 of the `listHandlers.js` refactor: extracted shared closure-based services into `bot/handlers/list/services.js`.
- Broadcast, approval, DM sync, and bulk execution helpers now live in one shared service factory instead of being embedded in the main handler file.

## [v0.5.18] - 2026-04-25

### Changed
- Step 1 of the `listHandlers.js` refactor: extracted pure module-level helpers into `bot/handlers/list/helpers.js`.
- Behavior is unchanged; this release mainly set up cleaner boundaries for the later split.

## [v0.5.17] - 2026-04-25

### Fixed
- Migrated Discord client listeners to the `Events` enum, removing the `ready` deprecation warning on startup and aligning the bot with modern discord.js event naming.

## [v0.5.16] - 2026-04-25

### Changed
- Completed source-tree consolidation: `config.js` and `db.js` moved under `bot/`, leaving the repo root mostly for entrypoint and deployment metadata.
- Relative imports were rewritten so the codebase matches the new layout cleanly.

## [v0.5.15] - 2026-04-25

### Changed
- Reorganized file layout for clarity. Monitoring modules, models, and template services were moved into more appropriate `bot/` subfolders.
- No behavior change; this release was about project structure and maintainability.

## [v0.5.14] - 2026-04-12

### Added
- Added Secra raid variants (`Secra Nor`, `Secra Hard`, `Secra NM`) to `/list add`, `/list edit`, and `/list multiadd`.

## [v0.5.13] - 2026-04-12

### Fixed
- Broadcasts from the owner server now also reach the owner server's own notify channel, restoring the expected audit trail.

## [v0.5.12] - 2026-04-12

### Fixed
- `/list multiadd` now fails loudly on image rehost problems instead of silently storing a fragile legacy `imageUrl`.
- Bulk summary output now reports image-rehost failures explicitly.
- `/laremote action:syncimages` now attaches a full error file when the failure list is large.

## [v0.5.11] - 2026-04-11

### Fixed
- `rehostImage()` no longer double-wraps nested errors, making sync and evidence failures much easier to understand.
- `/laremote action:syncimages` now classifies dead legacy URLs as skipped instead of failed, reserving `Failed` for real infra issues.

## [v0.5.10] - 2026-04-11

### Fixed
- `/laremote action:syncimages` now surfaces the real per-entry error instead of a generic rehost failure.
- Added one retry per entry and increased throttling to reduce false failures from transient rate limits.

## [v0.5.9] - 2026-04-11

### Changed
- `/lahelp` gained a dedicated detailed help embed for `/laremote action:syncimages`.

## [v0.5.8] - 2026-04-11

### Fixed
- `/laremote action:syncimages` now uses compare-and-swap writes so concurrent edits cannot overwrite fresher evidence references.
- Legacy non-Discord image URLs now go through the correct rehost path instead of being misclassified as dead.
- Sync summary now breaks outcomes into `Synced`, `Skipped (dead)`, `Skipped (raced)`, and `Failed`.

## [v0.5.7] - 2026-04-11

### Added
- Added `/laremote action:syncimages`, a Senior-only one-shot migration for legacy evidence images.
- The migration is idempotent, throttled, and reports progress plus final errors.

## [v0.5.6] - 2026-04-11

### Changed
- `/list edit` success output now uses a richer embed that matches `/list add` style, including fresh evidence resolution and unified success rendering.

## [v0.5.5] - 2026-04-11

### Added
- `/list edit scope:` now supports promoting local blacklist entries to `global` and demoting global ones to server-only.
- Scope changes preserve audit metadata and existing evidence.

## [v0.5.4] - 2026-04-11

### Added
- Approval DMs for `/list add` and `/list edit` now include a `View Evidence (Fresh)` button for approvers.

### Fixed
- Approval-delayed `/list add` now resolves fresh evidence at execution time, preventing stale image URLs after long approval gaps.

## [v0.5.3] - 2026-04-11

### Fixed
- Approval records now keep rehost metadata all the way through the approval round-trip.
- `/list multiadd` rehosts member-submitted evidence at submit time instead of waiting for approval execution.
- `/search` and `/roster` now show rehosted evidence correctly for post-v0.5.2 entries.
- `/list edit` no longer drops image metadata during writes and now defers before slow rehost work to avoid Discord's 3-second timeout.

## [v0.5.2] - 2026-04-11

### Added
- Introduced evidence rehost storage: images are re-uploaded to a dedicated evidence channel and stored by message/channel reference instead of raw CDN URL.
- Added `/laremote action:evidencechannel` for setting the shared evidence channel.
- Added image rehost utilities and schema support for `imageMessageId` / `imageChannelId`.

### Fixed
- Evidence images no longer break after Discord CDN signed URLs expire.
- `/list view` no longer crashes on a missing `refreshImageUrl` import.

### Changed
- `/list view` now resolves fresh evidence URLs per page render and shows clearer fallback copy when refresh fails for legacy entries.

## [v0.5.1] - 2026-04-11

### Added
- Added `/list multiadd`, supporting bulk add of up to 30 entries from a styled Excel template.
- Member flow submits one batch approval instead of spamming approvers row by row.
- Officers and Seniors can bypass approval and execute directly with progress updates.

### Fixed
- Bulk approval now uses atomic delete-on-approve to prevent double execution.
- Members can no longer bypass Senior-only approval through mis-scoped approver IDs.
- Approver DMs now sync after a decision so stale buttons disappear.
- Failure cleanup is stricter when approval delivery or execution breaks.

## [v0.5.0] - 2026-04-08

### Added
- Introduced server-vs-global blacklist scope with guild-aware uniqueness and owner-guild visibility for local entries.
- Added `/lasetup off` and `/lasetup defaultscope`.
- Added `TrustedUser` plus `/list trust action` to protect trusted characters and their alts from being added to any list.
- Trusted indicators now appear in auto-check, `/listcheck`, `/search`, and `/roster`.
- Evidence links became clickable in `/list view`.

### Changed
- All slash commands now disable DM permission by default.
- Scope precedence (`server > global`) is now applied consistently.
- `/search` moved to batched queries for much lower DB round-trip count.
- Approval and edit flows now carry richer context through the full round-trip.
- Default blacklist scope changed from `server` to `global`.

## [v0.4.0] - 2026-03-28

### Added
- Added `/list edit` for existing entries, including move-across-list support.
- Added Quick Add from auto-check results.
- Added deeper roster / alt-detection support, guild config commands, roster cache, and smarter scraper fallback cache.
- Added progress messaging for auto-check and stronger Gemini failover handling.
- Added per-user auto-check spam cooldown.

### Changed
- Auto-check now resolves channels dynamically per message.
- Broadcasts skip the origin server.
- Duplicate handling became more interactive with side-by-side compare and overwrite controls.
- Display sorting was adjusted for clearer priority.

### Fixed
- `/roster` alt detection now checks `allCharacters`, not just the main name.
- Pending approvals now survive bot restart.
- Updated compatibility for the `lostark.bible` search API payload shape.

## [v0.3.0] - 2026-03-20

### Added
- Added `/search` with optional filters and cross-check support.
- Added cross-server broadcast notifications on add/remove.
- Added `/list view` pagination and evidence dropdown.
- Added `/lahelp`.
- Added watchlist support, `ilvl >= 1700` validation, multi-server monitoring, stronger hidden-roster fallback checks, roster snapshots, and OCR name-suggestion help.

### Changed
- Approver IDs moved to environment configuration.
- `/check` was merged into `/status`.
- `/help` was renamed to `/lahelp` to avoid conflicts.
- Fetch flow switched to direct requests first, with ScraperAPI as fallback.
- Replaced sequential DB lookups with batched `$in` queries where possible.

## [v0.2.0] - 2026-03-19

### Added
- Added image-driven `/listcheck` via Gemini OCR.
- Added Gemini model failover support.
- Added approver-ID workflow for `/list add`, including DM approve/reject buttons and auto-approve for officer/senior roles.
- Added requester preview embeds and synchronized approver-DM state.
- Added `addedByDisplayName` audit field.

### Changed
- Refactored from a monolithic `bot.js` into `bot/handlers/*`, `bot/services/*`, and `bot/utils/*`.
- Roster output now includes class info.
- Corrected the weekly maintenance window.

## [v0.1.0] - 2026-03-17

### Added
- First tagged release with `/list add`, `/list remove`, and `/listcheck`.
- Added the `raid` option on `/list add`.
- Added `addedByUserId`, `addedByTag`, and `allCharacters` audit / roster snapshot fields.
