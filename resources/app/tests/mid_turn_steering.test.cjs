/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Astra Mid-Turn Steering Mailbox
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.FRIDAY_RUNTIME = 'v2';

const {
  SteeringMailbox,
  STEERING_TYPES
} = require('../agent/runtime/steering_mailbox.cjs');

test('SteeringMailbox: Injects and drains steering directives per taskId', () => {
  const mailbox = new SteeringMailbox({ logger: { log: () => {} } });
  const taskId = 'task_steer_123';

  assert.equal(mailbox.peek(taskId).length, 0);

  const item1 = mailbox.steer(taskId, 'Do not migrate PostgreSQL; use SQLite instead.');
  assert.equal(item1.type, STEERING_TYPES.STEER);
  assert.equal(item1.text, 'Do not migrate PostgreSQL; use SQLite instead.');

  const item2 = mailbox.steer(taskId, 'Also add a backup step.');
  assert.equal(mailbox.peek(taskId).length, 2);

  const drained = mailbox.drain(taskId);
  assert.equal(drained.length, 2);
  assert.equal(drained[0].text, 'Do not migrate PostgreSQL; use SQLite instead.');
  assert.equal(drained[1].text, 'Also add a backup step.');

  // Subsequent drain returns empty array
  assert.equal(mailbox.drain(taskId).length, 0);
  mailbox.cleanup(taskId);
});

test('SteeringMailbox: Pause and Resume control lifecycle', async () => {
  const mailbox = new SteeringMailbox({ logger: { log: () => {} } });
  const taskId = 'task_pause_456';

  assert.equal(mailbox.isPaused(taskId), false);
  mailbox.pause(taskId, 'User inspecting UI');
  assert.equal(mailbox.isPaused(taskId), true);

  let resumed = false;
  const waitPromise = mailbox.waitIfPaused(taskId).then(() => {
    resumed = true;
  });

  // Ensure it waits while paused
  await new Promise(r => setTimeout(r, 50));
  assert.equal(resumed, false, 'Should remain suspended while paused');

  // Resume
  mailbox.resume(taskId);
  await waitPromise;
  assert.equal(resumed, true, 'Should continue after resume()');
  assert.equal(mailbox.isPaused(taskId), false);

  mailbox.cleanup(taskId);
});

test('SteeringMailbox: Abort breaks wait and marks task aborted', async () => {
  const mailbox = new SteeringMailbox({ logger: { log: () => {} } });
  const taskId = 'task_abort_789';

  mailbox.pause(taskId);
  assert.equal(mailbox.isPaused(taskId), true);

  const waitPromise = mailbox.waitIfPaused(taskId);
  mailbox.abort(taskId, 'Emergency stop');

  assert.equal(mailbox.isAborted(taskId), true);
  await assert.rejects(waitPromise, /aborted/);

  mailbox.cleanup(taskId);
});
