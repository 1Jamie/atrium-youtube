'use strict';

const { loadConfig, saveConfig } = require('./config');
const { createYoutubeStateMachine } = require('./state_machine');

const YOUTUBE_HOME_URL = 'https://m.youtube.com/';
const YOUTUBE_APP_ID = 'atrium-yt';
const AUDIO_TAG = Object.freeze({
  mediaRole: 'music',
  applicationId: 'atrium.plugin.a-youtube',
});

function safeBrowserSlug(browserKey) {
  return String(browserKey || 'browser')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-');
}

async function createYoutubeController(ctx, opts = {}) {
  const dataDir = ctx.getDataDir();
  let config = loadConfig(dataDir);
  let detectedBrowsers = [];
  let currentMode = opts.initialMode || 'overlay';

  let pickerContrib = null;
  let surfaceHandle = null;
  let quickAction = null;
  let stateMachine = null;
  let settingsOpen = false;

  function selectedBrowserRecord() {
    if (!config.selected_browser) return null;
    return (
      detectedBrowsers.find(
        (b) => b.key === config.selected_browser || b.id === config.selected_browser
      ) || null
    );
  }

  function activeHeaderLabel() {
    const browser = selectedBrowserRecord();
    return browser ? `YouTube (${browser.name})` : 'YouTube';
  }

  function youtubeHeaderActions() {
    return [
      {
        id: 'settings',
        label: 'Settings',
        title: 'YouTube settings',
        icon: '⚙',
        active: settingsOpen,
        onClick: () => {
          void toggleSettings();
        },
      },
    ];
  }

  async function refreshBrowsers() {
    try {
      const list = await ctx.externalApps.detectBrowsers();
      detectedBrowsers = Array.isArray(list) ? list : [];
    } catch (err) {
      ctx.log('detectBrowsers failed:', err?.message || err);
      detectedBrowsers = [];
    }
    return detectedBrowsers;
  }

  function pushUiState() {
    ctx.ipc.send('yt:state', {
      config,
      browsers: detectedBrowsers,
      mode: currentMode,
      settingsOpen,
      activeHeaderLabel: activeHeaderLabel(),
    });
  }

  async function mountPicker({ focus = false } = {}) {
    if (!pickerContrib) {
      pickerContrib = await ctx.registerContribution({
        id: 'youtube-picker',
        label: 'YouTube',
        headerLabel: 'YouTube Setup',
        sortKey: 105,
        content: { kind: 'servo', entry: 'ui/picker.html' },
      });
    }
    pushUiState();
    if (focus) {
      await pickerContrib.focus();
    }
  }

  async function unmountPicker() {
    if (pickerContrib) {
      await pickerContrib.dispose();
      pickerContrib = null;
    }
  }

  async function unmountSurface() {
    settingsOpen = false;
    if (stateMachine) {
      stateMachine.dispose();
      stateMachine = null;
    }
    if (surfaceHandle) {
      await surfaceHandle.dispose();
      surfaceHandle = null;
    }
  }

  function syncHeaderActions() {
    if (surfaceHandle && typeof surfaceHandle.update === 'function') {
      surfaceHandle.update({ headerActions: youtubeHeaderActions() });
    }
  }

  async function openSettings() {
    if (!surfaceHandle) {
      await refreshBrowsers();
      await mountPicker({ focus: true });
      return;
    }
    settingsOpen = true;
    if (typeof surfaceHandle.setSettingsOpen === 'function') {
      await surfaceHandle.setSettingsOpen(true);
    }
    syncHeaderActions();
    await refreshBrowsers();
    pushUiState();
  }

  async function closeSettings() {
    settingsOpen = false;
    if (typeof surfaceHandle?.setSettingsOpen === 'function') {
      await surfaceHandle.setSettingsOpen(false);
    }
    syncHeaderActions();
    pushUiState();
  }

  async function toggleSettings() {
    if (settingsOpen) {
      await closeSettings();
    } else {
      await openSettings();
    }
  }

  async function mountActiveBrowser({ focus = false } = {}) {
    await unmountSurface();
    settingsOpen = false;

    const browser = selectedBrowserRecord();
    if (!browser) {
      ctx.log('selected_browser not found, falling back to picker:', config.selected_browser);
      config = saveConfig(dataDir, { ...config, first_launch_completed: false });
      await mountPicker({ focus });
      pushUiState();
      return;
    }

    await unmountPicker();

    const launch = await ctx.externalApps.buildBrowserLaunch({
      browser,
      url: YOUTUBE_HOME_URL,
      appId: YOUTUBE_APP_ID,
      audioTag: AUDIO_TAG,
    });

    surfaceHandle = await ctx.registerPersistentSurface({
      id: 'youtube',
      label: 'YouTube',
      headerLabel: `YouTube (${browser.name})`,
      sortKey: 104,
      kind: 'external',
      command: launch.command,
      args: launch.args,
      env: launch.env,
      matchAppId: launch.matchAppId || YOUTUBE_APP_ID,
      audioTag: AUDIO_TAG,
      overlaySlot: config.overlay_slot,
      visibleInGameMode: config.visible_in_game_mode,
      keepAliveWhenHidden: config.keep_alive_when_hidden,
      gameModeTouch: false,
      lazy: false,
      settingsEntry: 'ui/settings.html',
      headerActions: youtubeHeaderActions(),
      onFocusChange() {
        if (settingsOpen) {
          settingsOpen = false;
          syncHeaderActions();
        }
      },
    });

    stateMachine = createYoutubeStateMachine({
      applicationId: AUDIO_TAG.applicationId,
      heartbeatIntervalMs: opts.heartbeatIntervalMs,
      isStreamPlaying: (appId) => ctx.audio.isStreamPlaying(appId),
      sendHeartbeat: (x, y) => surfaceHandle.sendActivityHeartbeat(x, y),
      applyGameModeState: (st) => surfaceHandle.setGameModeState(st),
    });
    await stateMachine.sync(currentMode, config);
    pushUiState();
    if (focus && surfaceHandle) {
      await surfaceHandle.focus();
    }
  }

  async function applyConfigUpdate(patch = {}, { focusSurface = false } = {}) {
    const prevBrowser = config.selected_browser;
    config = saveConfig(dataDir, { ...config, ...patch });

    const browserChanged = prevBrowser !== config.selected_browser;

    if (config.first_launch_completed && config.selected_browser) {
      await unmountPicker();
      if (!surfaceHandle || browserChanged) {
        await mountActiveBrowser({ focus: focusSurface });
      } else if (stateMachine) {
        await stateMachine.sync(currentMode, config);
      }
    } else {
      await unmountSurface();
      await mountPicker({ focus: focusSurface });
    }
    pushUiState();
    return config;
  }

  const unsubIpc = [
    ctx.ipc.on('yt:get-state', async () => {
      await refreshBrowsers();
      pushUiState();
    }),
    ctx.ipc.on('yt:select-backend', async (payload = {}) => {
      const nextBrowser = payload.selected_browser || config.selected_browser;
      if (!nextBrowser) {
        await refreshBrowsers();
        await mountPicker({ focus: true });
        return;
      }
      await applyConfigUpdate(
        {
          first_launch_completed: true,
          selected_browser: nextBrowser,
        },
        { focusSurface: true }
      );
    }),
    ctx.ipc.on('yt:update-settings', async (payload = {}) => {
      await applyConfigUpdate(payload, { focusSurface: false });
    }),
    ctx.ipc.on('yt:apply-settings', async (payload = {}) => {
      const prevBrowser = config.selected_browser;
      const patch = {
        first_launch_completed: true,
        selected_browser: payload.selected_browser || config.selected_browser,
        overlay_slot: payload.overlay_slot ?? config.overlay_slot,
        visible_in_game_mode:
          payload.visible_in_game_mode !== undefined
            ? !!payload.visible_in_game_mode
            : config.visible_in_game_mode,
        keep_alive_when_hidden:
          payload.keep_alive_when_hidden !== undefined
            ? !!payload.keep_alive_when_hidden
            : config.keep_alive_when_hidden,
      };
      const browserChanged = prevBrowser !== patch.selected_browser;
      await applyConfigUpdate(patch, { focusSurface: browserChanged });
      if (!browserChanged && settingsOpen) {
        await closeSettings();
      }
    }),
    ctx.ipc.on('yt:close-settings', async () => {
      await closeSettings();
    }),
    ctx.ipc.on('yt:refresh-browsers', async () => {
      await refreshBrowsers();
      pushUiState();
    }),
    ctx.ipc.on('yt:open-switcher', async () => {
      if (surfaceHandle && config.first_launch_completed) {
        await openSettings();
      } else {
        await refreshBrowsers();
        await mountPicker({ focus: true });
      }
    }),
  ];

  const unsubMode = ctx.subscribe('mode-changed', async (payload) => {
    const nextMode =
      typeof payload === 'string'
        ? payload
        : payload && typeof payload.mode === 'string'
          ? payload.mode
          : currentMode;
    currentMode = nextMode;
    if (currentMode === 'game' && settingsOpen) {
      settingsOpen = false;
      syncHeaderActions();
    }
    if (stateMachine) {
      await stateMachine.sync(currentMode, config);
    }
  });

  quickAction = ctx.registerAction({
    id: 'youtube-toggle-game-view',
    label: 'YouTube Game View',
    onTap: async () => {
      if (!config.first_launch_completed || !surfaceHandle) {
        await mountPicker({ focus: true });
        return;
      }
      await applyConfigUpdate({ visible_in_game_mode: !config.visible_in_game_mode });
    },
  });

  await refreshBrowsers();
  if (!config.first_launch_completed || !config.selected_browser) {
    await mountPicker({ focus: false });
  } else {
    await mountActiveBrowser({ focus: false });
  }

  return {
    getConfig: () => config,
    getStateMachine: () => stateMachine,
    applyConfigUpdate,
    async dispose() {
      for (const s of unsubIpc) {
        try { s.dispose(); } catch (_) {}
      }
      try { unsubMode.dispose(); } catch (_) {}
      if (quickAction) {
        try { quickAction.dispose(); } catch (_) {}
      }
      await unmountPicker();
      await unmountSurface();
    },
  };
}

let activeController = null;

async function activate(ctx) {
  activeController = await createYoutubeController(ctx);
}

async function deactivate(ctx) {
  if (activeController) {
    await activeController.dispose();
    activeController = null;
  }
  if (ctx && typeof ctx.disposeAll === 'function') {
    ctx.disposeAll();
  }
}

module.exports = {
  YOUTUBE_HOME_URL,
  YOUTUBE_APP_ID,
  AUDIO_TAG,
  createYoutubeController,
  activate,
  deactivate,
};
