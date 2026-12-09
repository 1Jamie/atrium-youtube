'use strict';

const DEFAULT_HEARTBEAT_INTERVAL_MS = 10 * 60 * 1000;
const DEAD_ZONE_COORDS = Object.freeze({ x: 8, y: 8 });

/**
 * Compute the plugin's presentation/input state from shell mode + config.
 */
function resolveSurfaceState(mode, config) {
  const inGame = mode === 'game';
  if (!inGame) {
    return {
      phase: 'overlay_open',
      visible: true,
      keepAlive: true,
      slot: 'modal_well',
      gameModeTouch: false,
    };
  }
  if (config.visible_in_game_mode) {
    const slot =
      config.overlay_slot === 'game_docked_sidebar' ? 'game_docked_sidebar' : 'game_docked_mini';
    return {
      phase: 'game_docked_visible',
      visible: true,
      keepAlive: Boolean(config.keep_alive_when_hidden),
      slot,
      gameModeTouch: false,
    };
  }
  return {
    phase: 'game_hidden_background',
    visible: false,
    keepAlive: Boolean(config.keep_alive_when_hidden),
    slot: config.overlay_slot || 'modal_well',
    gameModeTouch: false,
  };
}

/**
 * State machine + anti-idle heartbeat controller for Game Mode playback.
 */
function createYoutubeStateMachine({
  applicationId = 'atrium.plugin.a-youtube',
  heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
  isStreamPlaying,
  sendHeartbeat,
  applyGameModeState,
  setTimer = setInterval,
  clearTimer = clearInterval,
} = {}) {
  let currentMode = 'overlay';
  let currentConfig = null;
  let heartbeatTimer = null;

  function stopHeartbeat() {
    if (heartbeatTimer !== null) {
      clearTimer(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  async function tickHeartbeat() {
    if (currentMode !== 'game') return false;
    if (typeof isStreamPlaying !== 'function' || typeof sendHeartbeat !== 'function') {
      return false;
    }
    try {
      const status = await isStreamPlaying(applicationId);
      if (status && status.playing) {
        await sendHeartbeat(DEAD_ZONE_COORDS.x, DEAD_ZONE_COORDS.y);
        return true;
      }
    } catch (_) {}
    return false;
  }

  function syncHeartbeatTimer() {
    if (currentMode === 'game' && currentConfig && (currentConfig.visible_in_game_mode || currentConfig.keep_alive_when_hidden)) {
      if (heartbeatTimer === null) {
        heartbeatTimer = setTimer(() => {
          tickHeartbeat();
        }, heartbeatIntervalMs);
      }
    } else {
      stopHeartbeat();
    }
  }

  async function sync(mode, config) {
    currentMode = mode || 'overlay';
    currentConfig = config;
    const state = resolveSurfaceState(currentMode, config);
    if (typeof applyGameModeState === 'function') {
      await applyGameModeState({
        visible: Boolean(config && config.visible_in_game_mode),
        keepAlive: state.keepAlive,
        slot: state.slot,
      });
    }
    syncHeartbeatTimer();
    return state;
  }

  return {
    sync,
    tickHeartbeat,
    dispose() {
      stopHeartbeat();
    },
    getState() {
      return currentConfig ? resolveSurfaceState(currentMode, currentConfig) : null;
    },
  };
}

module.exports = {
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  DEAD_ZONE_COORDS,
  resolveSurfaceState,
  createYoutubeStateMachine,
};
