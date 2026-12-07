/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Structured Output Enforcement & Schema Validator
 * ---------------------------------------------------------------------------
 * Implements Astra §11 & §12:
 *   - Resilient JSON Repair: Strips markdown, heals trailing commas, fixes single
 *     quotes, and balances unclosed brackets from truncated model streams.
 *   - Schema Validation & Coercion: Enforces parameter contracts, required fields,
 *     and safe primitive type coercion.
 *   - Gemini Function Declaration Translation: Bridges internal tool schemas to
 *     Google Gemini functionDeclarations format.
 * ========================================================================= */

'use strict';

class SchemaValidationError extends Error {
  constructor(message, path = '', expected = '', received = '') {
    super(message);
    this.name = 'SchemaValidationError';
    this.path = path;
    this.expected = expected;
    this.received = received;
  }
}

class SchemaEnforcer {
  /**
   * Resiliently cleans, repairs, and parses JSON output from LLM responses.
   * Handles markdown codeblocks, trailing commas, single quotes, and truncated braces.
   *
   * @param {string} rawText
   * @returns {any} Parsed JavaScript object/array
   */
  repairJson(rawText) {
    if (typeof rawText !== 'string') {
      throw new TypeError('repairJson requires a string input.');
    }

    let text = rawText.trim();

    // 1. Remove markdown backticks (e.g. ```json ... ``` or ``` ... ```)
    if (text.startsWith('```')) {
      text = text.replace(/^```(?:json)?\s*/i, '');
      text = text.replace(/\s*```$/, '');
      text = text.trim();
    }

    // 2. Extract substring between first { or [ and matching last } or ]
    const firstBrace = text.indexOf('{');
    const firstBracket = text.indexOf('[');

    let startIdx = -1;
    let isObject = false;

    if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
      startIdx = firstBrace;
      isObject = true;
    } else if (firstBracket !== -1) {
      startIdx = firstBracket;
      isObject = false;
    }

    if (startIdx !== -1) {
      const endChar = isObject ? '}' : ']';
      const lastIdx = text.lastIndexOf(endChar);
      if (lastIdx > startIdx) {
        text = text.substring(startIdx, lastIdx + 1);
      } else {
        // Truncated payload: keep from startIdx to end of text
        text = text.substring(startIdx);
      }
    }

    // Fast path: standard JSON.parse
    try {
      return JSON.parse(text);
    } catch (initialErr) {
      // Proceed to repair transformations
    }

    let cleaned = text;

    // 3. Remove trailing commas before } or ]
    cleaned = cleaned.replace(/,\s*([\}\]])/g, '$1');

    // 4. Convert single-quoted keys and string values to double quotes
    // Match 'key': or ': 'value' safely
    cleaned = cleaned.replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (match, p1) => {
      // Escape unescaped double quotes inside the string
      const escaped = p1.replace(/"/g, '\\"');
      return `"${escaped}"`;
    });

    // 5. Try parsing again after comma and quote sanitization
    try {
      return JSON.parse(cleaned);
    } catch (e) {
      // 6. Balance unclosed brackets/braces from truncated LLM streams
      cleaned = this._balanceBrackets(cleaned);
      try {
        return JSON.parse(cleaned);
      } catch (finalErr) {
        throw new SchemaValidationError(
          `Failed to parse repaired JSON: ${finalErr.message}. Raw sample: "${rawText.substring(0, 100)}..."`
        );
      }
    }
  }

  /**
   * Helper to balance unclosed braces/brackets for truncated JSON.
   */
  _balanceBrackets(str) {
    let inString = false;
    let escape = false;
    const stack = [];

    for (let i = 0; i < str.length; i++) {
      const char = str[i];
      if (escape) {
        escape = false;
        continue;
      }
      if (char === '\\') {
        escape = true;
        continue;
      }
      if (char === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;

      if (char === '{') stack.push('}');
      else if (char === '[') stack.push(']');
      else if (char === '}' || char === ']') {
        if (stack.length > 0 && stack[stack.length - 1] === char) {
          stack.pop();
        }
      }
    }

    // If string was left open, close it
    let result = inString ? str + '"' : str;

    // Remove any trailing comma at end
    result = result.replace(/,\s*$/, '');

    // Close remaining open brackets in reverse order
    while (stack.length > 0) {
      result += stack.pop();
    }

    return result;
  }

  /**
   * Enforces and validates data against a JSON Schema, with optional type coercion.
   *
   * @param {any} data - Input payload to validate
   * @param {object} schema - JSON schema specification
   * @param {object} options - { coerce: boolean, path: string }
   * @returns {any} Validated (and potentially coerced) data
   */
  enforceSchema(data, schema, options = {}) {
    const coerce = options.coerce !== false;
    const path = options.path || '$';

    if (!schema || typeof schema !== 'object') {
      return data;
    }

    const expectedType = (schema.type || 'any').toLowerCase();

    // Handle null or undefined
    if (data === null || data === undefined) {
      if (schema.default !== undefined) {
        return schema.default;
      }
      return data;
    }

    // Primitive Type Checking & Safe Coercion
    if (expectedType === 'string') {
      if (typeof data !== 'string') {
        if (coerce && (typeof data === 'number' || typeof data === 'boolean')) {
          data = String(data);
        } else {
          throw new SchemaValidationError(`Expected string at ${path}, got ${typeof data}`, path, 'string', typeof data);
        }
      }
      if (Array.isArray(schema.enum) && !schema.enum.includes(data)) {
        throw new SchemaValidationError(
          `Value "${data}" at ${path} is not in enum [${schema.enum.join(', ')}]`,
          path,
          `enum[${schema.enum.join(',')}]`,
          data
        );
      }
      return data;
    }

    if (expectedType === 'number' || expectedType === 'integer') {
      if (typeof data !== 'number') {
        if (coerce && typeof data === 'string' && !isNaN(Number(data)) && data.trim() !== '') {
          data = Number(data);
        } else {
          throw new SchemaValidationError(`Expected number at ${path}, got ${typeof data}`, path, 'number', typeof data);
        }
      }
      if (expectedType === 'integer' && !Number.isInteger(data)) {
        if (coerce) {
          data = Math.round(data);
        } else {
          throw new SchemaValidationError(`Expected integer at ${path}, got float ${data}`, path, 'integer', 'float');
        }
      }
      if (typeof schema.minimum === 'number' && data < schema.minimum) {
        throw new SchemaValidationError(`Value ${data} at ${path} is less than minimum ${schema.minimum}`, path);
      }
      if (typeof schema.maximum === 'number' && data > schema.maximum) {
        throw new SchemaValidationError(`Value ${data} at ${path} is greater than maximum ${schema.maximum}`, path);
      }
      return data;
    }

    if (expectedType === 'boolean') {
      if (typeof data !== 'boolean') {
        if (coerce && (data === 'true' || data === '1' || data === 1)) return true;
        if (coerce && (data === 'false' || data === '0' || data === 0)) return false;
        throw new SchemaValidationError(`Expected boolean at ${path}, got ${typeof data}`, path, 'boolean', typeof data);
      }
      return data;
    }

    if (expectedType === 'array') {
      if (!Array.isArray(data)) {
        if (coerce && typeof data === 'string') {
          // Attempt comma-separated or single element coercion
          try {
            const parsed = JSON.parse(data);
            if (Array.isArray(parsed)) data = parsed;
            else data = [data];
          } catch {
            data = data.includes(',') ? data.split(',').map(s => s.trim()) : [data];
          }
        } else {
          throw new SchemaValidationError(`Expected array at ${path}, got ${typeof data}`, path, 'array', typeof data);
        }
      }

      if (schema.items) {
        return data.map((item, idx) =>
          this.enforceSchema(item, schema.items, { coerce, path: `${path}[${idx}]` })
        );
      }
      return data;
    }

    if (expectedType === 'object') {
      if (typeof data !== 'object' || Array.isArray(data) || data === null) {
        throw new SchemaValidationError(`Expected object at ${path}, got ${typeof data}`, path, 'object', typeof data);
      }

      const result = { ...data };

      // Check required fields
      if (Array.isArray(schema.required)) {
        for (const req of schema.required) {
          if (result[req] === undefined || result[req] === null) {
            throw new SchemaValidationError(`Required field "${req}" is missing at ${path}`, `${path}.${req}`, 'defined', 'undefined');
          }
        }
      }

      // Validate defined properties
      if (schema.properties && typeof schema.properties === 'object') {
        for (const [propName, propSchema] of Object.entries(schema.properties)) {
          if (result[propName] !== undefined) {
            result[propName] = this.enforceSchema(result[propName], propSchema, {
              coerce,
              path: `${path}.${propName}`
            });
          } else if (propSchema.default !== undefined) {
            result[propName] = propSchema.default;
          }
        }
      }

      return result;
    }

    return data;
  }

  /**
   * Converts FRIDAY tool definitions into Gemini API functionDeclarations format.
   *
   * @param {Array<object>|object} tools - Tool definitions
   * @returns {Array<object>} Gemini function declarations
   */
  toGeminiFunctionDeclarations(tools) {
    const toolList = Array.isArray(tools) ? tools : [tools];

    return toolList.map(t => {
      const name = String(t.name || 'unnamed_tool');
      const description = String(t.description || '');
      const rawParams = t.parameters || {};

      return {
        name,
        description,
        parameters: this._normalizeGeminiSchema(rawParams)
      };
    });
  }

  /**
   * Normalizes internal schema types to uppercase Gemini types.
   */
  _normalizeGeminiSchema(schema) {
    if (!schema || typeof schema !== 'object') {
      return { type: 'OBJECT', properties: {} };
    }

    const type = String(schema.type || 'OBJECT').toUpperCase();
    const result = { type };

    if (schema.description) result.description = String(schema.description);
    if (Array.isArray(schema.required)) result.required = schema.required;
    if (Array.isArray(schema.enum)) result.enum = schema.enum;

    if (schema.properties && typeof schema.properties === 'object') {
      result.properties = {};
      for (const [key, val] of Object.entries(schema.properties)) {
        result.properties[key] = this._normalizeGeminiSchema(val);
      }
    }

    if (schema.items) {
      result.items = this._normalizeGeminiSchema(schema.items);
    }

    return result;
  }
}

const defaultSchemaEnforcer = new SchemaEnforcer();

module.exports = {
  SchemaEnforcer,
  SchemaValidationError,
  defaultSchemaEnforcer
};
