/* ===========================================================================
 * FRIDAY 2.0 — Astra Multi-Agent Engine: Shared Blackboard & Event Bus (§25)
 * ---------------------------------------------------------------------------
 * Provides a thread-safe, reactive collaborative state repository ("Blackboard")
 * where primary and specialized subagents publish, query, and synchronize on
 * intermediate discoveries, verified facts, artifacts, and variables.
 *
 * Capabilities:
 *   - Hierarchical Namespaces ('global', 'task:<id>', 'agent:<id>')
 *   - Versioned Entries with Atomic Compare-And-Swap (CAS)
 *   - Asynchronous Event Bus with waitForKey(key, timeoutMs)
 *   - Structured Artifact Publishing and Querying
 *   - Zero external side-effects; AST Capability Boundary compliant
 * ========================================================================= */

'use strict';

const EventEmitter = require('events');

class BlackboardConflictError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'BlackboardConflictError';
    this.code = 'ERR_BLACKBOARD_CONFLICT';
    this.details = details;
  }
}

class BlackboardTimeoutError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'BlackboardTimeoutError';
    this.code = 'ERR_BLACKBOARD_TIMEOUT';
    this.details = details;
  }
}

class AgentBlackboard extends EventEmitter {
  constructor(options = {}) {
    super();
    this.store = new Map(); // fullKey -> { value, version, author, timestamp, metadata }
    this.artifacts = new Map(); // artifactId -> { name, content, type, author, timestamp }
    this.maxHistory = options.maxHistory || 500;
  }

  _formatKey(key, namespace = 'global') {
    if (!key || typeof key !== 'string') {
      throw new TypeError('Blackboard key must be a non-empty string.');
    }
    return `${namespace}:${key}`;
  }

  /**
   * Sets a value in the blackboard with monotonic version increment.
   *
   * @param {string} key - Key name
   * @param {*} value - Value to store
   * @param {object} options - { namespace, author, metadata }
   * @returns {object} { key, namespace, version, timestamp }
   */
  set(key, value, options = {}) {
    const ns = options.namespace || 'global';
    const fullKey = this._formatKey(key, ns);
    const existing = this.store.get(fullKey);
    const version = existing ? existing.version + 1 : 1;
    const author = options.author || 'system';
    const timestamp = Date.now();

    const record = {
      key,
      namespace: ns,
      value: JSON.parse(JSON.stringify(value)), // deep clone
      version,
      author,
      timestamp,
      metadata: options.metadata || {}
    };

    this.store.set(fullKey, record);

    // Emit event for reactive listeners
    this.emit('change', record);
    this.emit(`change:${ns}`, record);
    this.emit(`set:${fullKey}`, record);

    return { key, namespace: ns, version, timestamp };
  }

  /**
   * Gets a record by key and namespace.
   *
   * @param {string} key - Key name
   * @param {string} [namespace='global'] - Namespace
   * @returns {*} Stored value or undefined
   */
  get(key, namespace = 'global') {
    const fullKey = this._formatKey(key, namespace);
    const record = this.store.get(fullKey);
    return record ? JSON.parse(JSON.stringify(record.value)) : undefined;
  }

  /**
   * Retrieves full record metadata (value, version, author, timestamp).
   */
  getRecord(key, namespace = 'global') {
    const fullKey = this._formatKey(key, namespace);
    const record = this.store.get(fullKey);
    return record ? JSON.parse(JSON.stringify(record)) : null;
  }

  /**
   * Checks if key exists.
   */
  has(key, namespace = 'global') {
    const fullKey = this._formatKey(key, namespace);
    return this.store.has(fullKey);
  }

  /**
   * Atomic Compare-And-Swap (CAS).
   * Ensures concurrent subagents do not overwrite each other's mutations.
   *
   * @param {string} key - Key name
   * @param {number} expectedVersion - Expected current version (0 for non-existent)
   * @param {*} newValue - New value
   * @param {object} options - Options
   */
  compareAndSwap(key, expectedVersion, newValue, options = {}) {
    const ns = options.namespace || 'global';
    const fullKey = this._formatKey(key, ns);
    const existing = this.store.get(fullKey);
    const currentVersion = existing ? existing.version : 0;

    if (currentVersion !== expectedVersion) {
      throw new BlackboardConflictError(
        `CAS failed for key '${fullKey}': expected version ${expectedVersion}, but current version is ${currentVersion}.`,
        { key, namespace: ns, expectedVersion, currentVersion }
      );
    }

    return this.set(key, newValue, { ...options, namespace: ns });
  }

  /**
   * Asynchronously awaits a key to be set or updated.
   * Eliminates polling loops across subagents.
   *
   * @param {string} key - Key name
   * @param {number} [timeoutMs=10000] - Timeout in milliseconds
   * @param {string} [namespace='global'] - Namespace
   * @returns {Promise<*>} Resolves with value when available
   */
  async waitForKey(key, timeoutMs = 10000, namespace = 'global') {
    const fullKey = this._formatKey(key, namespace);
    const existing = this.store.get(fullKey);
    if (existing !== undefined) {
      return JSON.parse(JSON.stringify(existing.value));
    }

    return new Promise((resolve, reject) => {
      let timer = null;

      const handler = (record) => {
        if (timer) clearTimeout(timer);
        resolve(JSON.parse(JSON.stringify(record.value)));
      };

      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          this.removeListener(`set:${fullKey}`, handler);
          reject(new BlackboardTimeoutError(
            `Timed out after ${timeoutMs}ms waiting for blackboard key '${fullKey}'.`,
            { key, namespace, timeoutMs }
          ));
        }, timeoutMs);
      }

      this.once(`set:${fullKey}`, handler);
    });
  }

  /**
   * Publishes an artifact to the shared repository.
   *
   * @param {string} name - Artifact title/filename
   * @param {*} content - Text, code, or structured JSON
   * @param {string} type - 'code' | 'doc' | 'diff' | 'test_report' | 'json'
   * @param {object} options - Author, metadata, taskId
   */
  publishArtifact(name, content, type = 'doc', options = {}) {
    if (!name || typeof name !== 'string') {
      throw new TypeError('Artifact name is required.');
    }

    const artifactId = `art_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const artifact = {
      id: artifactId,
      name,
      content,
      type,
      author: options.author || 'agent',
      taskId: options.taskId || null,
      timestamp: Date.now(),
      metadata: options.metadata || {}
    };

    this.artifacts.set(artifactId, artifact);
    this.emit('artifact_published', artifact);
    this.emit(`artifact:${type}`, artifact);

    return artifact;
  }

  /**
   * Queries artifacts by type or name substring.
   */
  queryArtifacts(query = {}) {
    const results = [];
    for (const art of this.artifacts.values()) {
      if (query.type && art.type !== query.type) continue;
      if (query.author && art.author !== query.author) continue;
      if (query.name && !art.name.toLowerCase().includes(query.name.toLowerCase())) continue;
      results.push(JSON.parse(JSON.stringify(art)));
    }
    return results;
  }

  /**
   * Dumps entire state snapshot for context preservation or checkpointing.
   */
  snapshot(namespace = null) {
    const state = {};
    for (const [fullKey, record] of this.store.entries()) {
      if (!namespace || record.namespace === namespace) {
        state[fullKey] = JSON.parse(JSON.stringify(record));
      }
    }
    return {
      store: state,
      artifactsCount: this.artifacts.size,
      timestamp: Date.now()
    };
  }

  /**
   * Clears blackboard entries.
   */
  clear(namespace = null) {
    if (!namespace) {
      this.store.clear();
      this.artifacts.clear();
    } else {
      for (const [k, v] of this.store.entries()) {
        if (v.namespace === namespace) {
          this.store.delete(k);
        }
      }
    }
  }
}

const defaultBlackboard = new AgentBlackboard();

module.exports = {
  AgentBlackboard,
  defaultBlackboard,
  BlackboardConflictError,
  BlackboardTimeoutError
};
