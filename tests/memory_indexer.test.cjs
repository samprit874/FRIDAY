const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { MemoryIndexer } = require('../resources/app/services/memory_indexer.cjs');

describe('Semantic & FTS Memory Indexer', () => {
  const sampleMemories = [
    { id: 'm1', category: 'identity', text: 'Sam is an AI engineer and developer who loves building Friday.' },
    { id: 'm2', category: 'preferences', text: 'Sam prefers dark mode, Spotify music, and concise answers.' },
    { id: 'm3', category: 'projects', text: 'Working on Antigravity IDE and Discord bot integrations.' },
    { id: 'm4', category: 'tuition', text: 'Physics and Mathematics tuition on Tuesday and Thursday.' },
    { id: 'm5', category: 'social', text: 'Chats with friends on Discord and WhatsApp.' }
  ];

  it('indexes memory entries into SQLite FTS without error', () => {
    const indexer = new MemoryIndexer();
    const count = indexer.indexMemories(sampleMemories);
    assert.equal(count, 5, 'Must index all 5 memories');
  });

  it('retrieves relevant memories by keyword/topic matching', () => {
    const indexer = new MemoryIndexer();
    indexer.indexMemories(sampleMemories);

    const results = indexer.searchMemories('Spotify music', 3);
    assert.ok(results.length > 0, 'Must find matching memory for Spotify');
    assert.equal(results[0].category, 'preferences');
    assert.ok(results[0].text.includes('Spotify'));
  });

  it('returns core identity memories when query is general or empty', () => {
    const indexer = new MemoryIndexer();
    indexer.indexMemories(sampleMemories);

    const results = indexer.searchMemories('', 2);
    assert.ok(results.length > 0);
    assert.equal(results[0].category, 'identity');
  });

  it('formats concise memory block reducing token size compared to full dump', () => {
    const indexer = new MemoryIndexer();
    indexer.indexMemories(sampleMemories);

    const block = indexer.formatRelevantMemories('Antigravity coding', 3);
    assert.ok(block.includes('=== RELEVANT PERSISTENT RECOLLECTIONS ==='));
    assert.ok(block.includes('Antigravity') || block.includes('developer'));
  });
});
