/* ===========================================================================
 * FRIDAY 2.0 — Phase 1 Test: Feature Flags Subsystem
 * ---------------------------------------------------------------------------
 * Validates defaults, strict enum parsing, poisoning rejection, and strict
 * multi-tier precedence without modifying production settings files.
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const {
  DEFAULT_FLAGS,
  getFlags,
  isV2Enabled,
  validateFlags,
  resolveSourceMap,
  normalizeRuntime,
  normalizeBoolean
} = require('../services/feature_flags.cjs');

test('Feature Flags - Defaults: No env or settings resolves to V1 and false flags', () => {
  const flags = getFlags({
    env: {},
    settingsSources: []
  });

  assert.equal(flags.FRIDAY_RUNTIME, 'v1');
  assert.equal(flags.AGENT_RUNTIME, false);
  assert.equal(flags.TASK_PERSISTENCE, false);
  assert.equal(flags.TOOL_REGISTRY_V2, false);
  assert.equal(flags.V2_PROXY, false);
  assert.equal(flags.AUTONOMOUS_EXECUTION, false);
  assert.equal(flags.VERBOSE_AGENT_LOG, false);
  assert.equal(isV2Enabled({ env: {}, settingsSources: [] }), false);
});

test('Feature Flags - Valid V2: Exact string "v2" enables V2', () => {
  const flags = getFlags({
    env: { FRIDAY_RUNTIME: 'v2' },
    settingsSources: []
  });

  assert.equal(flags.FRIDAY_RUNTIME, 'v2');
  assert.equal(isV2Enabled({ env: { FRIDAY_RUNTIME: 'v2' }, settingsSources: [] }), true);
});

test('Feature Flags - Poisoning Rejection: Non-exact V2 values strictly resolve to V1', () => {
  const poisonValues = [
    'v3',
    'V2',
    'v2 ',
    ' v2',
    '',
    '1',
    'true',
    'TRUE',
    'yes',
    '2',
    null,
    undefined,
    123,
    {},
    []
  ];

  for (const poison of poisonValues) {
    const flags = getFlags({
      env: { FRIDAY_RUNTIME: poison },
      settingsSources: []
    });

    assert.equal(
      flags.FRIDAY_RUNTIME,
      'v1',
      `Poison value '${poison}' must resolve strictly to 'v1'`
    );
    assert.equal(
      isV2Enabled({ env: { FRIDAY_RUNTIME: poison }, settingsSources: [] }),
      false,
      `Poison value '${poison}' must return isV2Enabled() === false`
    );
  }
});

test('Feature Flags - Precedence: environment > APPDATA > resources/app > root > defaults', () => {
  // Level 1: Root settings overrides default
  const res1 = getFlags({
    env: {},
    settingsSources: [
      { source: 'root_settings', content: { AGENT_RUNTIME: true } }
    ]
  });
  assert.equal(res1.AGENT_RUNTIME, true, 'Root settings should override defaults');

  // Level 2: App settings overrides root settings
  const res2 = getFlags({
    env: {},
    settingsSources: [
      { source: 'app_settings', content: { AGENT_RUNTIME: false } },
      { source: 'root_settings', content: { AGENT_RUNTIME: true } }
    ]
  });
  assert.equal(res2.AGENT_RUNTIME, false, 'App settings should override root settings');

  // Level 3: AppData settings overrides app settings
  const res3 = getFlags({
    env: {},
    settingsSources: [
      { source: 'appdata_settings', content: { AGENT_RUNTIME: true } },
      { source: 'app_settings', content: { AGENT_RUNTIME: false } },
      { source: 'root_settings', content: { AGENT_RUNTIME: false } }
    ]
  });
  assert.equal(res3.AGENT_RUNTIME, true, 'AppData settings should override app settings');

  // Level 4: Environment variable overrides AppData settings
  const res4 = getFlags({
    env: { AGENT_RUNTIME: 'false' },
    settingsSources: [
      { source: 'appdata_settings', content: { AGENT_RUNTIME: true } },
      { source: 'app_settings', content: { AGENT_RUNTIME: true } },
      { source: 'root_settings', content: { AGENT_RUNTIME: true } }
    ]
  });
  assert.equal(res4.AGENT_RUNTIME, false, 'Environment variable should override AppData settings');
});

test('Feature Flags - Runtime Precedence: Environment runtime overrides lower settings', () => {
  const flags = getFlags({
    env: { FRIDAY_RUNTIME: 'v1' },
    settingsSources: [
      { source: 'appdata_settings', content: { FRIDAY_RUNTIME: 'v2' } },
      { source: 'app_settings', content: { FRIDAY_RUNTIME: 'v2' } }
    ]
  });

  assert.equal(flags.FRIDAY_RUNTIME, 'v1', 'Env FRIDAY_RUNTIME=v1 must override settings v2');
});

test('Feature Flags - Source Map: Diagnostically attributes resolved flags to exact sources', () => {
  const sm = resolveSourceMap({
    env: { FRIDAY_RUNTIME: 'v2' },
    settingsSources: [
      { source: 'appdata_settings', content: { AGENT_RUNTIME: true } }
    ]
  });

  assert.equal(sm.sources.FRIDAY_RUNTIME, 'process.env');
  assert.equal(sm.values.FRIDAY_RUNTIME, 'v2');
  assert.equal(sm.sources.AGENT_RUNTIME, 'appdata_settings');
  assert.equal(sm.values.AGENT_RUNTIME, true);
  assert.equal(sm.sources.TASK_PERSISTENCE, 'default');
  assert.equal(sm.values.TASK_PERSISTENCE, false);
});

test('Feature Flags - Validation: Validates valid and rejects invalid flag objects', () => {
  assert.equal(validateFlags({ FRIDAY_RUNTIME: 'v1', AGENT_RUNTIME: true }), true);
  assert.equal(validateFlags({ FRIDAY_RUNTIME: 'v2', TASK_PERSISTENCE: false }), true);

  assert.throws(() => {
    validateFlags({ FRIDAY_RUNTIME: 'v3' });
  }, /Invalid FRIDAY_RUNTIME value/);

  assert.throws(() => {
    validateFlags({ AGENT_RUNTIME: 'not_a_boolean' });
  }, /must be a boolean/);

  assert.throws(() => {
    validateFlags(null);
  }, /non-null object/);
});
