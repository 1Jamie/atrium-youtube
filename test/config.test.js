'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_CONFIG, loadConfig, saveConfig, normalizeConfig } = require('../config');

describe('atrium-youtube config', () => {
  it('returns safe defaults when config.json does not exist', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-cfg-'));
    try {
      const cfg = loadConfig(tmp);
      assert.deepEqual(cfg, DEFAULT_CONFIG);
      assert.equal(cfg.overlay_slot, 'game_docked_mini');
      assert.equal(cfg.selected_browser, null);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('persists and reloads config.json atomically and normalizes invalid fields', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-cfg-'));
    try {
      saveConfig(tmp, {
        first_launch_completed: true,
        selected_browser: 'chromium:native',
        overlay_slot: 'game_docked_sidebar',
        visible_in_game_mode: true,
        keep_alive_when_hidden: false,
      });
      const loaded = loadConfig(tmp);
      assert.equal(loaded.first_launch_completed, true);
      assert.equal(loaded.selected_browser, 'chromium:native');
      assert.equal(loaded.overlay_slot, 'game_docked_sidebar');
      assert.equal(loaded.visible_in_game_mode, true);
      assert.equal(loaded.keep_alive_when_hidden, false);

      const bad = normalizeConfig({ overlay_slot: 'bad', selected_browser: '   ' });
      assert.equal(bad.selected_browser, null);
      assert.equal(bad.overlay_slot, 'game_docked_mini');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
