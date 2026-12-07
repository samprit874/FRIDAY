/* ===========================================================================
 * FRIDAY 2.0 — Phase 5 Test Suite: Verification & Guardrails
 * ---------------------------------------------------------------------------
 * Empirically validates the ACT -> OBSERVE -> VERIFY cycle, physical state
 * assertions (vs executor ACK claims), circuit breaker tripping and recovery,
 * bounded self-healing with physical state observation (no simulated success),
 * and fail-closed fault handling (Master Contract §16, §17).
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const {
  PostActionVerifier,
  VerificationFailureError,
  CircuitBreaker,
  CircuitBreakerTrippedError,
  SelfHealingEngine,
  UnrecoverableFaultError
} = require('../agent/verification/index.cjs');

// =============================================================================
// 1. Post-Action Physical Verification (ACT -> OBSERVE -> VERIFY)
// =============================================================================
test('PostActionVerifier - Window title assertion succeeds when state matches', async () => {
  const verifier = new PostActionVerifier();

  const before = { activeWindow: { title: 'Desktop' } };
  const after = { activeWindow: { title: 'Calculator', process: 'calc.exe' } };

  const res = await verifier.verifyOutcome('open_app', { app: 'calc' }, before, after, {
    activeWindowTitle: 'Calculator',
    activeWindowProcess: 'calc'
  });

  assert.equal(res.verified, true);
  assert.equal(res.method, 'PHYSICAL_STATE_ASSERTION');
});

test('PostActionVerifier - Rejects when executor claimed success but physical window title did not change', async () => {
  const verifier = new PostActionVerifier();

  const before = { activeWindow: { title: 'Terminal' } };
  const after = { activeWindow: { title: 'Terminal' } }; // Window never changed!

  await assert.rejects(async () => {
    await verifier.verifyOutcome('click_button', {}, before, after, {
      activeWindowTitle: 'Settings Dialog'
    });
  }, (err) => {
    assert.equal(err instanceof VerificationFailureError, true);
    assert.equal(err.code, 'ERR_VERIFICATION_FAILURE');
    assert.ok(err.message.includes("Active window title mismatch"));
    return true;
  });
});

test('PostActionVerifier - OCR text appearance assertion validates physical screen content', async () => {
  const verifier = new PostActionVerifier();

  const before = { ocrSample: [{ text: 'Login' }] };
  const after = { ocrSample: [{ text: 'Login' }, { text: 'Welcome, User!' }] };

  // Expectation satisfied
  const res = await verifier.verifyOutcome('submit_login', {}, before, after, {
    textAppeared: 'Welcome, User!'
  });
  assert.equal(res.verified, true);

  // Expectation missing
  await assert.rejects(async () => {
    await verifier.verifyOutcome('submit_login', {}, before, after, {
      textAppeared: 'Dashboard Overview'
    });
  }, /Expected text 'Dashboard Overview' was not observed/);
});

// =============================================================================
// 2. Circuit Breaker Lifecycle & State Machine
// =============================================================================
test('CircuitBreaker - Trips from CLOSED to OPEN after consecutive failure threshold', () => {
  const breaker = new CircuitBreaker({ failureThreshold: 3, cooldownPeriodMs: 500 });

  assert.equal(breaker.state, 'CLOSED');
  assert.equal(breaker.assertCanExecute(), true);

  breaker.recordFailure();
  assert.equal(breaker.state, 'CLOSED');
  breaker.recordFailure();
  assert.equal(breaker.state, 'CLOSED');

  // 3rd failure trips the breaker
  breaker.recordFailure();
  assert.equal(breaker.state, 'OPEN');

  assert.throws(() => {
    breaker.assertCanExecute('web_search');
  }, (err) => {
    assert.equal(err instanceof CircuitBreakerTrippedError, true);
    assert.equal(err.code, 'ERR_CIRCUIT_BREAKER_TRIPPED');
    assert.equal(err.details.state, 'OPEN');
    return true;
  });
});

test('CircuitBreaker - Recovers from OPEN to HALF_OPEN to CLOSED after cooldown and canary successes', async () => {
  const breaker = new CircuitBreaker({ failureThreshold: 2, cooldownPeriodMs: 50, halfOpenSuccessThreshold: 2 });

  breaker.recordFailure();
  breaker.recordFailure();
  assert.equal(breaker.state, 'OPEN');

  // Wait for cooldown
  await new Promise(r => setTimeout(r, 60));

  // Next assert transitions to HALF_OPEN
  assert.equal(breaker.assertCanExecute(), true);
  assert.equal(breaker.state, 'HALF_OPEN');

  // Canary success 1
  breaker.recordSuccess();
  assert.equal(breaker.state, 'HALF_OPEN');

  // Canary success 2 confirms full recovery
  breaker.recordSuccess();
  assert.equal(breaker.state, 'CLOSED');
  assert.equal(breaker.consecutiveFailures, 0);
});

test('CircuitBreaker - Failure during HALF_OPEN immediately re-trips to OPEN', async () => {
  const breaker = new CircuitBreaker({ failureThreshold: 2, cooldownPeriodMs: 50, halfOpenSuccessThreshold: 2 });

  breaker.recordFailure();
  breaker.recordFailure();
  assert.equal(breaker.state, 'OPEN');

  await new Promise(r => setTimeout(r, 60));
  assert.equal(breaker.assertCanExecute(), true);
  assert.equal(breaker.state, 'HALF_OPEN');

  // Failure in half-open trips back to OPEN immediately
  breaker.recordFailure();
  assert.equal(breaker.state, 'OPEN');
});

// =============================================================================
// 3. Self-Healing Engine & Adversarial Physical Verification
// =============================================================================
test('SelfHealingEngine - Re-grounds element coordinates on drift when physically verified', async () => {
  const mockGrounder = {
    groundElement: async (target) => ({ cx: 800, cy: 600, target, source: 'UIA', bounds: { x: 790, y: 590, w: 20, h: 20 } })
  };

  const healing = new SelfHealingEngine({ grounder: mockGrounder, maxHealingAttempts: 2 });
  const result = await healing.attemptHealing('step_1', 'COORDS_DRIFTED', { elementTarget: 'btnConfirm' });

  assert.equal(result.healed, true);
  assert.equal(result.strategy, 'RE_GROUND');
  assert.deepEqual(result.freshCoords, { cx: 800, cy: 600 });
});

test('SelfHealingEngine - Adversarial: Re-grounding fails closed when grounder throws', async () => {
  const mockGrounder = {
    groundElement: async () => { throw new Error('Physical element not found'); }
  };

  const healing = new SelfHealingEngine({ grounder: mockGrounder, maxHealingAttempts: 2 });
  const result = await healing.attemptHealing('step_reground_fail', 'COORDS_DRIFTED', { elementTarget: 'phantom' });

  assert.equal(result.healed, false);
  assert.equal(result.strategy, 'RE_GROUND');
  assert.ok(result.reason.includes('Physical element not found'));
});

test('SelfHealingEngine - Restores window focus ONLY when physically verified in environment', async () => {
  let activeTitle = 'Desktop';
  const mockCap = {
    queryWindows: async (cmd, args) => {
      if (cmd === 'focus') activeTitle = args[0];
      return true;
    }
  };
  const mockEnv = {
    getActiveWindow: async () => ({ title: activeTitle, pid: 1234 })
  };

  const healing = new SelfHealingEngine({ perceptionCap: mockCap, envState: mockEnv, maxHealingAttempts: 2 });
  const result = await healing.attemptHealing('step_2', 'FOCUS_LOST', { windowTarget: 'Notepad' });

  assert.equal(result.healed, true);
  assert.equal(result.strategy, 'RESTORE_FOCUS');
  assert.equal(result.verifiedWindow.title, 'Notepad');
});

test('SelfHealingEngine - Adversarial: FOCUS_LOST fails closed if window did not actually gain focus', async () => {
  const mockCap = {
    queryWindows: async () => true // Command was sent
  };
  const mockEnv = {
    // But physically active window remained something else!
    getActiveWindow: async () => ({ title: 'Chrome', pid: 5678 })
  };

  const healing = new SelfHealingEngine({ perceptionCap: mockCap, envState: mockEnv, maxHealingAttempts: 2 });
  const result = await healing.attemptHealing('step_fail_focus', 'FOCUS_LOST', { windowTarget: 'Notepad' });

  assert.equal(result.healed, false);
  assert.equal(result.strategy, 'RESTORE_FOCUS');
  assert.ok(result.reason.includes("active window remains 'Chrome'"));
});

test('SelfHealingEngine - Dismisses modal dialog and verifies removal from window list', async () => {
  let visibleList = [{ title: 'Main App', hwnd: 1 }, { title: 'Blocking Modal', hwnd: 2 }];

  const mockCap = {
    queryWindows: async (cmd, args) => {
      if (cmd === 'close') {
        // Modal is closed
        visibleList = visibleList.filter(w => w.title !== args[0]);
      }
      return true;
    }
  };
  const mockEnv = {
    listVisibleWindows: async () => visibleList
  };

  const healing = new SelfHealingEngine({ perceptionCap: mockCap, envState: mockEnv, maxHealingAttempts: 2 });
  const result = await healing.attemptHealing('step_dismiss', 'DISMISS_INTERRUPTION', { modalTarget: 'Blocking Modal' });

  assert.equal(result.healed, true);
  assert.equal(result.strategy, 'DISMISS_INTERRUPTION');
  assert.equal(result.dismissedTarget, 'Blocking Modal');
});

test('SelfHealingEngine - Adversarial: DISMISS_INTERRUPTION fails closed if modal remains visible', async () => {
  const mockCap = {
    queryWindows: async () => true // Close command sent
  };
  const mockEnv = {
    // But modal refuses to close!
    listVisibleWindows: async () => [{ title: 'Stubborn Dialog', hwnd: 99 }]
  };

  const healing = new SelfHealingEngine({ perceptionCap: mockCap, envState: mockEnv, maxHealingAttempts: 2 });
  const result = await healing.attemptHealing('step_stubborn', 'DISMISS_INTERRUPTION', { modalTarget: 'Stubborn Dialog' });

  assert.equal(result.healed, false);
  assert.equal(result.strategy, 'DISMISS_INTERRUPTION');
  assert.ok(result.reason.includes('still visible after close attempt'));
});

test('SelfHealingEngine - Strictly throws UnrecoverableFaultError after max healing budget exhausted', async () => {
  const mockCap = { queryWindows: async () => true };
  const mockEnv = { getActiveWindow: async () => ({ title: 'Target' }) };
  const healing = new SelfHealingEngine({ perceptionCap: mockCap, envState: mockEnv, maxHealingAttempts: 2 });

  // Attempt 1: succeeds
  await healing.attemptHealing('step_budget', 'FOCUS_LOST', { windowTarget: 'Target' });
  // Attempt 2: succeeds
  await healing.attemptHealing('step_budget', 'FOCUS_LOST', { windowTarget: 'Target' });

  // Attempt 3: exceeds budget -> strictly fails closed
  await assert.rejects(async () => {
    await healing.attemptHealing('step_budget', 'FOCUS_LOST', { windowTarget: 'Target' });
  }, (err) => {
    assert.equal(err instanceof UnrecoverableFaultError, true);
    assert.equal(err.code, 'ERR_UNRECOVERABLE_FAULT');
    assert.equal(err.details.attempts, 2);
    return true;
  });
});
