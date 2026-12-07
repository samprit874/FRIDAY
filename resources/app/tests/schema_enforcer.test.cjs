'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SchemaEnforcer, SchemaValidationError, defaultSchemaEnforcer } = require('../agent/runtime/schema_enforcer.cjs');

test('SchemaEnforcer: repairJson strips markdown fences and parses clean JSON', () => {
  const enforcer = new SchemaEnforcer();
  const raw = '```json\n{"action": "click", "x": 100, "y": 200}\n```';
  const parsed = enforcer.repairJson(raw);
  assert.deepEqual(parsed, { action: 'click', x: 100, y: 200 });
});

test('SchemaEnforcer: repairJson heals trailing commas and single quotes', () => {
  const enforcer = new SchemaEnforcer();
  const raw = `{'action': 'type', 'target': 'notepad', 'count': 5,}`;
  const parsed = enforcer.repairJson(raw);
  assert.equal(parsed.action, 'type');
  assert.equal(parsed.target, 'notepad');
  assert.equal(parsed.count, 5);
});

test('SchemaEnforcer: repairJson auto-closes truncated brackets and braces', () => {
  const enforcer = new SchemaEnforcer();
  const truncated = '{"thought": "Opening browser", "steps": [{"action": "click", "id": 1';
  const parsed = enforcer.repairJson(truncated);
  assert.equal(parsed.thought, 'Opening browser');
  assert.equal(parsed.steps[0].action, 'click');
  assert.equal(parsed.steps[0].id, 1);
});

test('SchemaEnforcer: enforceSchema validates types and coerces primitives', () => {
  const enforcer = new SchemaEnforcer();
  const schema = {
    type: 'object',
    required: ['x', 'y', 'enabled'],
    properties: {
      x: { type: 'number' },
      y: { type: 'integer' },
      enabled: { type: 'boolean' },
      mode: { type: 'string', enum: ['fast', 'slow'] }
    }
  };

  const input = {
    x: '150.5',
    y: '200',
    enabled: 'true',
    mode: 'fast'
  };

  const result = enforcer.enforceSchema(input, schema, { coerce: true });
  assert.strictEqual(result.x, 150.5);
  assert.strictEqual(result.y, 200);
  assert.strictEqual(result.enabled, true);
  assert.strictEqual(result.mode, 'fast');
});

test('SchemaEnforcer: enforceSchema throws SchemaValidationError on missing required fields or invalid enum', () => {
  const enforcer = new SchemaEnforcer();
  const schema = {
    type: 'object',
    required: ['target'],
    properties: {
      target: { type: 'string' },
      mode: { type: 'string', enum: ['read', 'write'] }
    }
  };

  // Missing required field
  assert.throws(() => {
    enforcer.enforceSchema({}, schema);
  }, SchemaValidationError);

  // Invalid enum
  assert.throws(() => {
    enforcer.enforceSchema({ target: 'file.txt', mode: 'delete' }, schema);
  }, SchemaValidationError);
});

test('SchemaEnforcer: toGeminiFunctionDeclarations converts tool parameters to uppercase Gemini schema', () => {
  const enforcer = new SchemaEnforcer();
  const tool = {
    name: 'test_tool',
    description: 'A test tool description',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'search query' },
        limit: { type: 'number' }
      },
      required: ['query']
    }
  };

  const declarations = enforcer.toGeminiFunctionDeclarations(tool);
  assert.equal(declarations.length, 1);
  assert.equal(declarations[0].name, 'test_tool');
  assert.equal(declarations[0].parameters.type, 'OBJECT');
  assert.equal(declarations[0].parameters.properties.query.type, 'STRING');
  assert.equal(declarations[0].parameters.properties.limit.type, 'NUMBER');
  assert.deepEqual(declarations[0].parameters.required, ['query']);
});
