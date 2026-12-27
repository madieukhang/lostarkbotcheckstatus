/**
 * app/interaction-router.js
 * Central interaction dispatcher for every Discord interaction the bot
 * cares about. Route tables keep the command/component surface visible
 * without growing another long if/else chain.
 */

import { InteractionType, MessageFlags } from 'discord.js';

import { checkStatus, resetState } from '../monitor/monitor.js';
import { buildAlertEmbed, NoticeKind } from '../utils/alertEmbed.js';
import { getCachedUserLanguage, t, getSupportedLanguages } from '../services/i18n/index.js';
import { getGuildConfig } from '../utils/scope.js';
import { buildSetupActionChoices } from '../handlers/setup/setupActions.js';
import { resolveAutoCheckCleanupEnabled } from '../services/setup/autoCheckCleanupPolicy.js';
import { AUTO_CHECK_BOARD_MENU_ID } from '../services/setup/autoCheckWelcome.js';
import { createSystemHandlers } from '../handlers/system/index.js';
import { handleRosterCommand } from '../handlers/roster/command.js';
import { handleRosterDeepContinueButton } from '../handlers/roster/deepContinue.js';
import { ROSTER_EVIDENCE_PREFIX, handleRosterEvidenceButton } from '../handlers/roster/evidenceButton.js';
import {
  createListHandlers,
  handleListEvidenceAutocomplete,
} from '../handlers/list/index.js';
import { handleSearchCommand } from '../handlers/search/index.js';
import { handleSetupCommand } from '../handlers/setup/guildSetup.js';
import { handleSetupRemoteCommand } from '../handlers/setup/remote.js';
import { handleRemoteGuildAutocomplete } from '../handlers/setup/remoteServers.js';
import {
  WHITELIST_SUP_AUTO_IDS,
  handleWhitelistSupAutoButton,
  handleWhitelistSupAutoCommand,
  handleWhitelistSupAutoModal,
  handleWhitelistSupAutoSelect,
} from '../handlers/setup/whitelistSupAuto.js';
import { handleStatsCommand } from '../handlers/meta/stats.js';
import { handleBoardMenuSelect, handleHelpCommand, handleHelpSelect } from '../handlers/meta/help.js';
import { createOcrModeCommandHandler } from '../handlers/list/check/mode.js';
import { LIST_FORM_IDS } from '../handlers/list/form/fields.js';
import { APPROVAL_EDIT_IDS } from '../handlers/list/add/approvalEdit.js';
import { respondWithEntryNames } from '../handlers/list/services/entrySuggestions.js';
import {
  handleLanguageSwitchCommand,
  handleLanguageSwitchSelect,
  LANGUAGE_SWITCH_SELECT_CUSTOM_ID,
} from '../handlers/meta/languageSwitch.js';
import { getClassAutocompleteChoices } from '../models/Class.js';
import { getRaidAutocompleteChoices } from '../models/Raid.js';
import { refuseCoolingDown } from './commandCooldowns.js';

// The /la-list subcommands whose `name` searches the entries this server may see.
const NAME_SEARCH_SUBCOMMANDS = new Set(['edit', 'remove', 'edit-form']);

function hasPrefix(value, prefixes) {
  return prefixes.some((prefix) => value.startsWith(prefix));
}

function isTransientInteractionError(err) {
  return err?.code === 10062 || err?.code === 40060;
}

function logTransientInteraction(scope, err) {
  const label = err.code === 10062
    ? 'Unknown interaction (3s window expired)'
    : 'Interaction already acknowledged';
  console.warn(`[bot] Transient on ${scope}: ${label} (${err.code})`);
}

async function replyOrEdit(interaction, err) {
  const lang = getCachedUserLanguage(interaction.user?.id);
  const payload = {
    embeds: [buildAlertEmbed({
      kind: NoticeKind.FAILURE,
      ...t('dialogue.common.unexpected', lang),
      fields: [{ name: t('dialogue.common.fields.details', lang), value: err?.message ? `\`${err.message}\`` : '', inline: false }],
    })],
  };
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ content: null, ...payload }).catch(() => {});
    return;
  }
  await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral }).catch(() => {});
}

async function handleRoute(interaction, route) {
  try {
    await route.handle(interaction);
  } catch (err) {
    console.error(route.label, err?.message || err);
    await replyOrEdit(interaction, err);
  }
}

export function createAutocompleteRoutes() {
  return {
    'la-search': async (interaction) => {
      const focused = interaction.options.getFocused(true);
      const choices = focused?.name === 'class'
        ? getClassAutocompleteChoices(focused.value)
        : [];
      await interaction.respond(choices);
    },
    'la-list': async (interaction) => {
      const focused = interaction.options.getFocused(true);
      const subcommand = interaction.options.getSubcommand(false);
      if (focused?.name === 'name' && NAME_SEARCH_SUBCOMMANDS.has(subcommand)) {
        await respondWithEntryNames(interaction, focused.value);
        return;
      }
      const type = interaction.options.getString('type');
      const supportsRaidAutocomplete = subcommand === 'add' || subcommand === 'edit';
      const choices = focused?.name === 'raid' && supportsRaidAutocomplete
        ? getRaidAutocompleteChoices(focused.value, {
          allowCustom: type === 'watch',
        })
        : [];
      await interaction.respond(choices);
    },
    'la-evidence': handleListEvidenceAutocomplete,
    'la-remote': handleRemoteGuildAutocomplete,
    'la-setup': async (interaction) => {
      const focused = interaction.options.getFocused(true);
      if (focused.name === 'language') {
        const needle = String(focused.value || '').toLowerCase();
        await interaction.respond(
          getSupportedLanguages()
            .filter((l) => `${l.label} ${l.code}`.toLowerCase().includes(needle))
            .slice(0, 25)
            .map((l) => ({ name: `${l.flag} ${l.label}`, value: l.code }))
        );
        return;
      }
      // Setup writes invalidate this cache, including reads still in flight.
      let cfg;
      try {
        cfg = interaction.guild
          ? await getGuildConfig(interaction.guild.id)
          : null;
      } catch {
        cfg = null;
      }
      const state = {
        cleanupEnabled: resolveAutoCheckCleanupEnabled(cfg),
        notifyCleanupEnabled: cfg?.listNotifyCleanupEnabled === true,
        notifyEnabled: cfg?.globalNotifyEnabled ?? true,
        autoChannelSet: Boolean(cfg?.autoCheckChannelId),
        notifyChannelSet: Boolean(cfg?.listNotifyChannelId),
      };
      // The cached language is a synchronous read, so typing pays no extra
      // database round trip; a cold cache falls back to the default.
      await interaction.respond(buildSetupActionChoices({
        needle: focused.value,
        state,
        t,
        lang: getCachedUserLanguage(interaction.user?.id),
      }));
    },
  };
}

async function handleAutocomplete(interaction, autocompleteRoutes = createAutocompleteRoutes()) {
  try {
    const handler = autocompleteRoutes[interaction.commandName];
    if (handler) {
      await handler(interaction);
      return;
    }
    await interaction.respond([]);
  } catch (err) {
    console.error('[bot] Autocomplete error:', err?.message || err);
    await interaction.respond([]).catch(() => {});
  }
}

function createListEnrichButtonHandler(listHandlers) {
  return async (interaction) => {
    const customId = interaction.customId || '';
    if (customId.startsWith('list-enrich:confirm:')) {
      await listHandlers.handleListEnrichConfirmButton(interaction);
      return;
    }
    if (customId.startsWith('list-enrich:continue:')) {
      await listHandlers.handleListEnrichContinueButton(interaction);
      return;
    }
    await listHandlers.handleListEnrichCancelButton(interaction);
  };
}

export function findCustomIdRoute(routes, customId) {
  return routes.find((route) => {
    if (route.exact && customId === route.exact) return true;
    if (route.prefixes && hasPrefix(customId, route.prefixes)) return true;
    return false;
  });
}

export function createButtonRoutes(listHandlers) {
  return [
    {
      prefixes: [WHITELIST_SUP_AUTO_IDS.buttonPrefix],
      label: '[la-autolist] Button error:',
      handle: handleWhitelistSupAutoButton,
    },
    {
      prefixes: ['listadd_overwrite:', 'listadd_keep:'],
      label: '[list] Overwrite button error:',
      handle: (interaction) => listHandlers.handleListAddOverwriteButton(interaction),
    },
    {
      prefixes: ['listadd_approve:', 'listadd_approvewatch:', 'listadd_reject:'],
      label: '[list] Unhandled button approval error:',
      handle: (interaction) => listHandlers.handleListAddApprovalButton(interaction),
    },
    {
      prefixes: [APPROVAL_EDIT_IDS.buttonPrefix],
      label: '[list] Approval edit button error:',
      handle: (interaction) => listHandlers.handleListAddEditButton(interaction),
    },
    {
      prefixes: ['listadd_viewevidence:'],
      label: '[list] View evidence button error:',
      handle: (interaction) => listHandlers.handleListAddViewEvidenceButton(interaction),
    },
    {
      prefixes: ['listbroadcast_evidence:'],
      label: '[list] Broadcast evidence button error:',
      handle: (interaction) => listHandlers.handleBroadcastEvidenceButton(interaction),
    },
    {
      prefixes: ['listentry_evidence:'],
      label: '[list] Entry evidence button error:',
      handle: (interaction) => listHandlers.handleEntryEvidenceButton(interaction),
    },
    {
      prefixes: ['listnote_history:'],
      label: '[list] Note history button error:',
      handle: (interaction) => listHandlers.handleListNoteHistoryButton(interaction),
    },
    {
      prefixes: ['listnote_page:'],
      label: '[list] Note history page error:',
      handle: (interaction) => listHandlers.handleListNotePageButton(interaction),
    },
    {
      prefixes: ['listnote_add:'],
      label: '[list] Add to history button error:',
      handle: (interaction) => listHandlers.handleListNoteAddButton(interaction),
    },
    {
      prefixes: [
        'list-enrich:confirm:',
        'list-enrich:cancel:',
        'list-enrich:continue:',
      ],
      label: '[list] Enrich button error:',
      handle: createListEnrichButtonHandler(listHandlers),
    },
    {
      prefixes: ['roster-deep:continue:'],
      label: '[roster] deep continue button error:',
      handle: handleRosterDeepContinueButton,
    },
    {
      prefixes: [ROSTER_EVIDENCE_PREFIX],
      label: '[roster] report button error:',
      handle: handleRosterEvidenceButton,
    },
    {
      prefixes: ['list-add:enrich-hidden:'],
      label: '[list] add->enrich button error:',
      handle: (interaction) => listHandlers.handleListAddEnrichHiddenButton(interaction),
    },
    {
      prefixes: ['scan-cancel:'],
      label: '[scan] cancel button error:',
      handle: (interaction) => listHandlers.handleScanCancelButton(interaction),
    },
    {
      prefixes: ['multiadd_confirm:', 'multiadd_cancel:'],
      label: '[multiadd] Button handler error:',
      handle: (interaction) => listHandlers.handleMultiaddConfirmButton(interaction),
    },
    {
      prefixes: [
        'multiaddapprove_approve:',
        'multiaddapprove_reject:',
      ],
      label: '[multiadd] Approval button error:',
      handle: (interaction) => listHandlers.handleMultiaddApprovalButton(interaction),
    },
  ];
}

export function createSelectRoutes(listHandlers) {
  return [
    {
      exact: 'quickadd_select',
      label: '[quickadd] Select error:',
      handle: (interaction) => listHandlers.handleQuickAddSelect(interaction),
    },
    {
      exact: 'autocheck_evidence',
      label: '[autocheck] Evidence select error:',
      handle: (interaction) => listHandlers.handleAutoCheckEvidenceSelect(interaction),
    },
    {
      prefixes: ['la-help:select:'],
      label: '[la-help] Select error:',
      handle: handleHelpSelect,
    },
    {
      exact: AUTO_CHECK_BOARD_MENU_ID,
      label: '[auto-check board] Select error:',
      handle: handleBoardMenuSelect,
    },
    {
      exact: LANGUAGE_SWITCH_SELECT_CUSTOM_ID,
      label: '[la-language-switch] Select error:',
      handle: handleLanguageSwitchSelect,
    },
    {
      exact: WHITELIST_SUP_AUTO_IDS.marginSelect,
      label: '[la-autolist] Select error:',
      handle: handleWhitelistSupAutoSelect,
    },
  ];
}

export function createModalRoutes(listHandlers) {
  return [
    {
      exact: LIST_FORM_IDS.addModal,
      label: '[list-form] Add form error:',
      handle: (interaction) => listHandlers.handleListAddFormSubmit(interaction),
    },
    {
      exact: LIST_FORM_IDS.editModal,
      label: '[list-form] Edit form error:',
      handle: (interaction) => listHandlers.handleListEditFormSubmit(interaction),
    },
    {
      exact: LIST_FORM_IDS.quickAddModal,
      label: '[quickadd] Modal error:',
      handle: (interaction) => listHandlers.handleQuickAddFormSubmit(interaction),
    },
    {
      prefixes: [WHITELIST_SUP_AUTO_IDS.modalPrefix],
      label: '[la-autolist] Form error:',
      handle: handleWhitelistSupAutoModal,
    },
    {
      prefixes: [APPROVAL_EDIT_IDS.modalPrefix],
      label: '[list] Approval edit modal error:',
      handle: (interaction) => listHandlers.handleListAddEditModal(interaction),
    },
  ];
}

export function createCommandRoutes({ systemHandlers, listHandlers }) {
  return {
    'la-status': systemHandlers.handleStatusCommand,
    'la-reset': systemHandlers.handleResetCommand,
    'la-roster': handleRosterCommand,
    'la-search': handleSearchCommand,
    'la-evidence': listHandlers.handleListEvidenceCommand,
    'la-list': {
      subcommands: {
        add: listHandlers.handleListAddCommand,
        'add-form': listHandlers.handleListAddFormCommand,
        edit: listHandlers.handleListEditCommand,
        'edit-form': listHandlers.handleListEditFormCommand,
        remove: listHandlers.handleListRemoveCommand,
        view: listHandlers.handleListViewCommand,
        trust: listHandlers.handleListTrustCommand,
        multiadd: listHandlers.handleListMultiaddCommand,
        enrich: listHandlers.handleListEnrichCommand,
      },
    },
    'la-check': listHandlers.handleListCheckCommand,
    'la-check-mode': createOcrModeCommandHandler(),
    'la-stats': handleStatsCommand,
    'la-setup': handleSetupCommand,
    'la-remote': handleSetupRemoteCommand,
    'la-autolist': handleWhitelistSupAutoCommand,
    'la-help': handleHelpCommand,
    'la-language-switch': handleLanguageSwitchCommand,
  };
}

export async function dispatchCommandRoute(interaction, commandRoutes) {
  const route = commandRoutes[interaction.commandName];
  if (!route) return false;
  if (await refuseCoolingDown(interaction)) return true;

  if (route.subcommands) {
    const subcommand = interaction.options.getSubcommand();
    const handler = route.subcommands[subcommand];
    if (handler) await handler(interaction);
    return true;
  }

  await route(interaction);
  return true;
}

async function dispatchCustomIdRoute(interaction, routes) {
  const route = findCustomIdRoute(routes, interaction.customId || '');
  if (route) await handleRoute(interaction, route);
}

export async function dispatchComponentInteraction(interaction, {
  buttonRoutes,
  selectRoutes,
  modalRoutes,
  autocompleteRoutes,
}) {
  const dispatchers = [
    {
      matches: () => interaction.isButton(),
      handle: () => dispatchCustomIdRoute(interaction, buttonRoutes),
    },
    {
      matches: () => interaction.isStringSelectMenu(),
      handle: () => dispatchCustomIdRoute(interaction, selectRoutes),
    },
    {
      matches: () => interaction.isModalSubmit(),
      handle: async () => {
        try {
          if (await refuseCoolingDown(interaction)) return;
        } catch (err) {
          if (isTransientInteractionError(err)) {
            logTransientInteraction(`modal:${interaction.customId || 'unknown'}`, err);
            return;
          }
          console.error('[bot] Modal cooldown error:', err?.message || err);
          await replyOrEdit(interaction, err);
          return;
        }
        await dispatchCustomIdRoute(interaction, modalRoutes);
      },
    },
    {
      matches: () => interaction.isAutocomplete(),
      handle: () => handleAutocomplete(interaction, autocompleteRoutes),
    },
  ];
  const dispatcher = dispatchers.find(({ matches }) => matches());
  if (!dispatcher) return false;
  await dispatcher.handle();
  return true;
}

export function createInteractionRouter({ client }) {
  const systemHandlers = createSystemHandlers({
    checkStatus,
    resetState,
    client,
  });
  const listHandlers = createListHandlers({ client });
  const autocompleteRoutes = createAutocompleteRoutes();
  const buttonRoutes = createButtonRoutes(listHandlers);
  const selectRoutes = createSelectRoutes(listHandlers);
  const modalRoutes = createModalRoutes(listHandlers);
  const commandRoutes = createCommandRoutes({ systemHandlers, listHandlers });

  return async function handleInteraction(interaction) {
    const componentHandled = await dispatchComponentInteraction(interaction, {
      buttonRoutes,
      selectRoutes,
      modalRoutes,
      autocompleteRoutes,
    });
    if (componentHandled) return;

    if (interaction.type !== InteractionType.ApplicationCommand) return;

    const { commandName } = interaction;

    try {
      await dispatchCommandRoute(interaction, commandRoutes);
    } catch (err) {
      if (isTransientInteractionError(err)) {
        logTransientInteraction(`/${commandName}`, err);
        return;
      }

      console.error(`[bot] Unhandled error in /${commandName}:`, err);

      await replyOrEdit(interaction, err);
    }
  };
}
