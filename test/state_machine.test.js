'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { resolveSurfaceState, createYoutubeStateMachine, DEAD_ZONE_COORDS } = require('../state_machine');

describe('atrium-youtube state machine & heartbeat', () => {
  it('transitions cleanly across overlay, game_docked_visible, and game_hidden_background', () => {
    const baseCfg = {
      overlay_slot: 'game_docked_sidebar',
      visible_in_game_mode: true,
      keep_alive_when_hidden: true,
    };
    assert.deepEqual(resolveSurfaceState('overlay', baseCfg), {
      phase: 'overlay_open',
      visible: true,
      keepAlive: true,
      slot: 'modal_well',
      gameModeTouch: false,
    });
    assert.deepEqual(resolveSurfaceState('game', baseCfg), {
      phase: 'game_docked_visible',
      visible: true,
      keepAlive: true,
      slot: 'game_docked_sidebar',
      gameModeTouch: false,
    });
    assert.deepEqual(
      resolveSurfaceState('game', { ...baseCfg, overlay_slot: 'modal_well' }),
      {
        phase: 'game_docked_visible',
        visible: true,
        keepAlive: true,
        slot: 'game_docked_mini',
        gameModeTouch: false,
      }
    );
    assert.deepEqual(
      resolveSurfaceState('game', { ...baseCfg, visible_in_game_mode: false }),
      {
        phase: 'game_hidden_background',
        visible: false,
        keepAlive: true,
        slot: 'game_docked_sidebar',
        gameModeTouch: false,
      }
    );
  });

  it('sends dead-zone heartbeat only in game mode when stream is playing', async () => {
    let playing = false;
    const heartbeats = [];
    const applied = [];
    const sm = createYoutubeStateMachine({
      heartbeatIntervalMs: 50,
      isStreamPlaying: async () => ({ playing, source: playing ? 'pipewire' : 'none' }),
      sendHeartbeat: async (x, y) => heartbeats.push({ x, y }),
      applyGameModeState: async (st) => applied.push(st),
    });

    try {
      await sm.sync('overlay', { visible_in_game_mode: false, keep_alive_when_hidden: true });
      playing = true;
      assert.equal(await sm.tickHeartbeat(), false);
      assert.equal(heartbeats.length, 0);

      await sm.sync('game', { visible_in_game_mode: false, keep_alive_when_hidden: true });
      playing = false;
      assert.equal(await sm.tickHeartbeat(), false);

      playing = true;
      assert.equal(await sm.tickHeartbeat(), true);
      assert.deepEqual(heartbeats, [DEAD_ZONE_COORDS]);
      assert.equal(applied.length, 2);
      assert.equal(applied[0].visible, false);
      assert.equal(applied[1].visible, false);
    } finally {
      sm.dispose();
    }
  });
});
