const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { NotificationMonitor, PRIORITY } = require('../resources/app/services/notification_monitor.cjs');

describe('Task 1: Proactive Windows Notification Triage', () => {
  test('PRIORITY enum is defined with High, Normal, Low', () => {
    assert.equal(PRIORITY.HIGH, 'HIGH');
    assert.equal(PRIORITY.NORMAL, 'NORMAL');
    assert.equal(PRIORITY.LOW, 'LOW');
  });

  test('classifyPriority ranks communications and alerts as HIGH', () => {
    const monitor = new NotificationMonitor();
    assert.equal(monitor.classifyPriority({ app: 'Discord', title: 'Alex', message: 'Urgent ping' }), PRIORITY.HIGH);
    assert.equal(monitor.classifyPriority({ app: 'WhatsApp', title: 'Mom', message: 'Call me' }), PRIORITY.HIGH);
    assert.equal(monitor.classifyPriority({ app: 'Slack', title: 'Team', message: 'Build broken' }), PRIORITY.HIGH);
    assert.equal(monitor.classifyPriority({ app: 'Calendar', title: 'Meeting in 5m', message: 'Standup' }), PRIORITY.HIGH);
  });

  test('classifyPriority ranks marketing and spam notifications as LOW', () => {
    const monitor = new NotificationMonitor();
    assert.equal(monitor.classifyPriority({ app: 'Edge', title: 'Sale 50% off', message: 'Buy now' }), PRIORITY.LOW);
    assert.equal(monitor.classifyPriority({ app: 'Windows Shell Experience', title: 'Tips', message: 'Try Office' }), PRIORITY.LOW);
    assert.equal(monitor.classifyPriority({ app: 'Spotify', title: 'Upgrade', message: 'Premium deal' }), PRIORITY.LOW);
  });

  test('addNotification queues pending priority alerts and deduplicates', () => {
    const monitor = new NotificationMonitor();
    monitor.addNotification({ id: 'msg-1', app: 'Discord', title: 'Sarah', message: 'Server deployment failed' });
    monitor.addNotification({ id: 'msg-1', app: 'Discord', title: 'Sarah', message: 'Server deployment failed' }); // duplicate
    monitor.addNotification({ id: 'msg-2', app: 'Edge', title: 'Tip', message: 'Check new features' }); // LOW priority

    const pending = monitor.getPendingPriorityAlerts();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].id, 'msg-1');
    assert.equal(pending[0].app, 'Discord');
  });

  test('formatVoiceBriefing creates human-like proactive speech', () => {
    const monitor = new NotificationMonitor();
    monitor.addNotification({ id: 'msg-1', app: 'Discord', title: 'Sarah', message: 'The deployment is ready' });
    const briefing = monitor.formatVoiceBriefing();
    assert.match(briefing, /Sarah/);
    assert.match(briefing, /Discord/);
    assert.match(briefing, /deployment is ready/);

    // After briefing, mark as spoken/read
    monitor.markSpoken('msg-1');
    assert.equal(monitor.getPendingPriorityAlerts().length, 0);
  });
});
