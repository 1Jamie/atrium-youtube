'use strict';

const fs = require('fs');
const path = require('path');

const VALID_SLOTS = new Set(['modal_well', 'game_docked_sidebar', 'game_docked_mini']);

const DEFAULT_CONFIG = Object.freeze({
  first_launch_completed: false,
  selected_browser: null,
  overlay_slot: 'game_docked_mini',
  visible_in_game_mode: false,
  keep_alive_when_hidden: true,
});

function normalizeConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const overlaySlot = VALID_SLOTS.has(src.overlay_slot)
    ? src.overlay_slot
    : DEFAULT_CONFIG.overlay_slot;
  const selectedBrowser =
    typeof src.selected_browser === 'string' && src.selected_browser.trim()
      ? src.selected_browser.trim()
      : null;

  return {
    first_launch_completed: Boolean(src.first_launch_completed),
    selected_browser: selectedBrowser,
    overlay_slot: overlaySlot,
    visible_in_game_mode: Boolean(src.visible_in_game_mode),
    keep_alive_when_hidden:
      src.keep_alive_when_hidden === undefined
        ? DEFAULT_CONFIG.keep_alive_when_hidden
        : Boolean(src.keep_alive_when_hidden),
  };
}

function configPathFor(dataDir) {
  return path.join(dataDir, 'config.json');
}

function loadConfig(dataDir, fsImpl = fs) {
  const filePath = configPathFor(dataDir);
  try {
    if (fsImpl.existsSync(filePath)) {
      const parsed = JSON.parse(fsImpl.readFileSync(filePath, 'utf8'));
      return normalizeConfig(parsed);
    }
  } catch (_) {}
  return normalizeConfig(DEFAULT_CONFIG);
}

function saveConfig(dataDir, config, fsImpl = fs) {
  const normalized = normalizeConfig(config);
  fsImpl.mkdirSync(dataDir, { recursive: true });
  const filePath = configPathFor(dataDir);
  const tmpPath = `${filePath}.tmp`;
  fsImpl.writeFileSync(tmpPath, JSON.stringify(normalized, null, 2) + '\n', 'utf8');
  fsImpl.renameSync(tmpPath, filePath);
  return normalized;
}

module.exports = {
  DEFAULT_CONFIG,
  VALID_SLOTS,
  normalizeConfig,
  configPathFor,
  loadConfig,
  saveConfig,
};
