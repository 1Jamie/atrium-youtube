'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createYoutubeController, YOUTUBE_HOME_URL, AUDIO_TAG } = require('../host');
const { saveConfig } = require('../config');

function makeMockCtx(dataDir, { browsers = [] } = {}) {
  const ipcHandlers = new Map();
  const modeListeners = new Set();
  const sentIpc = [];
  const surfaces = [];
  const contribs = [];
  const actions = [];

  const ctx = {
    id: 'a-youtube',
    getDataDir: () => dataDir,
    log() {},
    externalApps: {
      detectBrowsers: async () => browsers,
      buildBrowserLaunch: async ({ browser, url, profileSubdir, appId, audioTag }) => ({
        command: browser.command || 'chromium',
        args: [`--app=${url}`, `--user-data-dir=${profileSubdir}`, `--class=${appId}`],
        env: { 'PULSE_PROP_media.role': audioTag.mediaRole },
        matchAppId: appId,
      }),
    },
    audio: {
      isStreamPlaying: async () => ({ playing: false, source: 'none' }),
    },
    ipc: {
      send(ch, data) {
        sentIpc.push({ ch, data });
      },
      on(ch, fn) {
        if (!ipcHandlers.has(ch)) ipcHandlers.set(ch, new Set());
        ipcHandlers.get(ch).add(fn);
        return { dispose: () => ipcHandlers.get(ch)?.delete(fn) };
      },
    },
    subscribe(ev, fn) {
      if (ev === 'mode-changed') modeListeners.add(fn);
      return { dispose: () => modeListeners.delete(fn) };
    },
    registerContribution: async (spec) => {
      const h = {
        spec,
        focused: false,
        disposed: false,
        focus: async () => { h.focused = true; },
        dispose: async () => { h.disposed = true; },
      };
      contribs.push(h);
      return h;
    },
    registerPersistentSurface: async (spec) => {
      const h = {
        spec,
        states: [],
        heartbeats: [],
        settingsOpenCalls: [],
        updates: [],
        disposed: false,
        setSettingsOpen: async (open) => h.settingsOpenCalls.push(!!open),
        setGameModeState: async (st) => h.states.push(st),
        sendActivityHeartbeat: async (x, y) => h.heartbeats.push({ x, y }),
        update: (partial) => {
          h.updates.push(partial);
          Object.assign(h.spec, partial);
        },
        focus: async () => {},
        dispose: async () => { h.disposed = true; },
      };
      surfaces.push(h);
      return h;
    },
    registerAction: (spec) => {
      const h = { spec, disposed: false, dispose: () => { h.disposed = true; } };
      actions.push(h);
      return h;
    },
    _emitIpc: async (ch, data) => {
      for (const fn of ipcHandlers.get(ch) || []) {
        await fn(data);
      }
    },
    _emitMode: async (mode) => {
      for (const fn of modeListeners) {
        await fn({ mode });
      }
    },
    _sentIpc: sentIpc,
    _surfaces: surfaces,
    _contribs: contribs,
    _actions: actions,
  };
  return ctx;
}

describe('atrium-youtube host controller', () => {
  it('mounts first-launch picker, selects Chrome, toggles settings, applies PiP settings, and swaps to Firefox', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-host-'));
    try {
      const ctx = makeMockCtx(tmp, {
        browsers: [
          { id: 'chromium', key: 'chromium:native', name: 'Chromium', installType: 'native', command: '/usr/bin/chromium' },
          { id: 'firefox', key: 'firefox:native', name: 'Firefox', installType: 'native', command: '/usr/bin/firefox' },
        ],
      });

      const ctrl = await createYoutubeController(ctx);
      assert.equal(ctx._contribs.length, 1);
      assert.equal(ctx._contribs[0].spec.id, 'youtube-picker');
      assert.equal(ctx._contribs[0].spec.label, 'YouTube');
      assert.equal(ctx._surfaces.length, 0);

      // Select Chromium
      await ctx._emitIpc('yt:select-backend', { selected_browser: 'chromium:native' });
      assert.equal(ctx._contribs[0].disposed, true);
      assert.equal(ctx._surfaces.length, 1);
      assert.equal(ctx._surfaces[0].spec.kind, 'external');
      assert.equal(ctx._surfaces[0].spec.label, 'YouTube');
      assert.equal(ctx._surfaces[0].spec.headerLabel, 'YouTube (Chromium)');
      assert.equal(ctx._surfaces[0].spec.settingsEntry, 'ui/settings.html');
      assert.equal(ctx._surfaces[0].spec.headerActions[0].id, 'settings');
      assert.equal(ctx._surfaces[0].spec.headerActions[0].icon, '⚙');
      assert.equal(ctx._surfaces[0].spec.matchAppId, 'atrium-yt');
      assert.equal(ctx._surfaces[0].spec.gameModeTouch, false);
      assert.deepEqual(ctx._surfaces[0].spec.audioTag, AUDIO_TAG);
      assert.ok(ctx._surfaces[0].spec.args.includes(`--app=${YOUTUBE_HOME_URL}`));

      // Toggle settings via header action and apply PiP settings without relaunching
      ctx._surfaces[0].spec.headerActions[0].onClick();
      await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(ctx._surfaces[0].settingsOpenCalls, [true]);
      assert.equal(ctx._surfaces[0].spec.headerActions[0].active, true);

      await ctx._emitIpc('yt:apply-settings', {
        selected_browser: 'chromium:native',
        overlay_slot: 'game_docked_mini',
        visible_in_game_mode: true,
        keep_alive_when_hidden: true,
      });
      assert.equal(ctrl.getConfig().overlay_slot, 'game_docked_mini');
      assert.equal(ctrl.getConfig().visible_in_game_mode, true);
      assert.deepEqual(ctx._surfaces[0].settingsOpenCalls, [true, false]);

      // Swap to Firefox via settings
      await ctx._emitIpc('yt:apply-settings', {
        selected_browser: 'firefox:native',
        overlay_slot: 'game_docked_sidebar',
        visible_in_game_mode: true,
        keep_alive_when_hidden: true,
      });
      assert.equal(ctx._surfaces[0].disposed, true);
      assert.equal(ctx._surfaces.length, 2);
      assert.equal(ctx._surfaces[1].spec.headerLabel, 'YouTube (Firefox)');

      await ctx._emitMode('game');
      assert.deepEqual(ctx._surfaces[1].states.at(-1), {
        visible: true,
        keepAlive: true,
        slot: 'game_docked_sidebar',
      });

      await ctrl.dispose();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('falls back to picker cleanly if saved selected_browser is no longer installed', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-host-missing-'));
    try {
      saveConfig(tmp, {
        first_launch_completed: true,
        selected_browser: 'opera:native',
        overlay_slot: 'game_docked_mini',
      });
      const ctx = makeMockCtx(tmp, { browsers: [] });
      const ctrl = await createYoutubeController(ctx);
      assert.equal(ctx._surfaces.length, 0);
      assert.equal(ctx._contribs.length, 1);
      assert.equal(ctx._contribs[0].spec.id, 'youtube-picker');
      assert.equal(ctrl.getConfig().first_launch_completed, false);

      await ctrl.dispose();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
