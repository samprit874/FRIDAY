/**
 * notification_monitor.cjs
 * Proactive Windows Notification Triage Service for FRIDAY.
 * 
 * Filters background notifications, classifies priority, and prepares
 * crisp, non-intrusive voice briefings for high-importance messages.
 */

const { exec } = require('child_process');

const PRIORITY = Object.freeze({
  HIGH: 'HIGH',
  NORMAL: 'NORMAL',
  LOW: 'LOW'
});

const HIGH_PRIORITY_APPS = new Set([
  'discord', 'whatsapp', 'slack', 'teams', 'telegram', 'signal',
  'calendar', 'google calendar', 'outlook', 'gmail', 'mail', 'thunderbird'
]);

const LOW_PRIORITY_APPS = new Set([
  'microsoft edge', 'edge', 'windows shell experience', 'tips', 'cortana',
  'onedrive', 'dropbox', 'spotify', 'steam', 'epic games', 'razer synapse'
]);

const URGENT_KEYWORDS = /\b(urgent|critical|failed|error|broken|emergency|asap|deadline|alert|call me|wake up|immediate)\b/i;
const PROMO_KEYWORDS = /\b(sale|discount|deal|off|upgrade|free|promo|sponsored|subscribe|trial)\b/i;

class NotificationMonitor {
  constructor(options = {}) {
    this.maxHistory = options.maxHistory || 100;
    this.notifications = new Map(); // id -> notification
    this.spokenIds = new Set();
  }

  /**
   * Classify incoming notification into HIGH, NORMAL, or LOW priority.
   */
  classifyPriority(notif) {
    if (!notif) return PRIORITY.LOW;
    const app = (notif.app || '').toLowerCase().trim();
    const title = (notif.title || '').toLowerCase().trim();
    const message = (notif.message || '').toLowerCase().trim();
    const combined = `${app} ${title} ${message}`;

    if (PROMO_KEYWORDS.test(combined)) {
      return PRIORITY.LOW;
    }

    if (HIGH_PRIORITY_APPS.has(app) || URGENT_KEYWORDS.test(combined)) {
      return PRIORITY.HIGH;
    }

    if (LOW_PRIORITY_APPS.has(app)) {
      return PRIORITY.LOW;
    }

    return PRIORITY.NORMAL;
  }

  /**
   * Add a notification to the triage monitor.
   */
  addNotification(rawNotif) {
    if (!rawNotif) return null;
    const id = rawNotif.id || `notif_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    
    // Deduplication check
    if (this.notifications.has(id)) {
      return this.notifications.get(id);
    }

    const priority = rawNotif.priority || this.classifyPriority(rawNotif);
    const notification = {
      id,
      app: rawNotif.app || 'System',
      title: rawNotif.title || '',
      message: rawNotif.message || '',
      timestamp: rawNotif.timestamp || Date.now(),
      priority,
      read: false
    };

    this.notifications.set(id, notification);

    // Evict oldest if exceeding max history
    if (this.notifications.size > this.maxHistory) {
      const oldestKey = this.notifications.keys().next().value;
      this.notifications.delete(oldestKey);
      this.spokenIds.delete(oldestKey);
    }

    return notification;
  }

  /**
   * Return unread high-priority notifications waiting for voice briefing.
   */
  getPendingPriorityAlerts() {
    const pending = [];
    for (const [id, notif] of this.notifications.entries()) {
      if (notif.priority === PRIORITY.HIGH && !this.spokenIds.has(id)) {
        pending.push(notif);
      }
    }
    return pending;
  }

  /**
   * Format human-like voice briefing of pending high-priority notifications.
   */
  formatVoiceBriefing() {
    const alerts = this.getPendingPriorityAlerts();
    if (alerts.length === 0) return '';

    if (alerts.length === 1) {
      const a = alerts[0];
      const sender = a.title ? `${a.title}` : `a message`;
      return `Sam, ${sender} on ${a.app}: "${a.message}".`;
    }

    const summaries = alerts.slice(0, 3).map(a => `${a.title || a.app}: ${a.message}`).join('; ');
    return `Sam, you have ${alerts.length} priority notifications: ${summaries}.`;
  }

  /**
   * Mark notification as spoken/read.
   */
  markSpoken(id) {
    if (id) {
      this.spokenIds.add(id);
      const notif = this.notifications.get(id);
      if (notif) notif.read = true;
    }
  }

  /**
   * Mark all current priority alerts as spoken.
   */
  markAllSpoken() {
    for (const id of this.notifications.keys()) {
      this.spokenIds.add(id);
      const notif = this.notifications.get(id);
      if (notif) notif.read = true;
    }
  }

  /**
   * Optional WinRT query via PowerShell (non-blocking).
   */
  pollSystemNotifications(callback) {
    // Graceful Windows Notification Listener fallback
    const psScript = `
      try {
        [Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
        $listener = [Windows.UI.Notifications.Management.UserNotificationListener]::Current
        if ($listener) {
          $access = $listener.RequestAccessAsync().AsTask().GetAwaiter().GetResult()
          if ($access -eq 'Allowed') {
            $notifs = $listener.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds]::Toast).AsTask().GetAwaiter().GetResult()
            # Return count
            Write-Output "ALLOWED:$($notifs.Count)"
            exit 0
          }
        }
      } catch {
        Write-Output "UNAVAILABLE"
      }
    `;

    exec(`powershell -NoProfile -Command "${psScript.replace(/\r?\n\s*/g, ' ')}"`, (err, stdout) => {
      if (err || !stdout) {
        if (typeof callback === 'function') callback(null, []);
        return;
      }
      if (typeof callback === 'function') callback(null, stdout.trim());
    });
  }
}

const defaultNotificationMonitor = new NotificationMonitor();

module.exports = {
  NotificationMonitor,
  PRIORITY,
  defaultNotificationMonitor
};
