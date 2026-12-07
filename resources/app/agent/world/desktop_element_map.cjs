/* ===========================================================================
 * FRIDAY 2.0 — World Model: Desktop Element Map
 * ---------------------------------------------------------------------------
 * High-precision visual element mapping and spatial grounding engine.
 * Maps visible interactable elements on screen (images, links, buttons, inputs,
 * thumbnails, result cards) into a queryable geometric registry.
 *
 * Capabilities:
 *   - Semantic & ordinal element grounding ("2nd image", "Wikipedia link", "Submit button").
 *   - Visual confirmation of element types (image vs link vs button).
 *   - Normalized 0-1000 bounding box to physical screen pixel translation.
 *   - Geometric reading-order sorting (top-to-bottom, left-to-right).
 * ========================================================================= */

'use strict';

class DesktopElement {
  constructor(data = {}) {
    this.id = data.id || `elem_${Math.random().toString(36).substring(2, 8)}`;
    this.type = String(data.type || 'other').toLowerCase().trim();
    this.label = String(data.label || data.text || data.title || '').trim();
    this.description = String(data.description || '').trim();
    this.box_2d = Array.isArray(data.box_2d) ? data.box_2d.map(Number) : [0, 0, 0, 0];
    this.confidence = typeof data.confidence === 'number' ? data.confidence : 0.9;
    this.ordinal = typeof data.ordinal === 'number' ? data.ordinal : null;

    // Physical pixel coordinates
    this.cx = Math.round(Number(data.cx) || 0);
    this.cy = Math.round(Number(data.cy) || 0);
    this.bounds = data.bounds || {
      x: this.cx,
      y: this.cy,
      width: Math.round(Number(data.width) || 0),
      height: Math.round(Number(data.height) || 0)
    };
  }

  get normalizedBox() {
    return this.box_2d;
  }
}

class DesktopElementMap {
  constructor(options = {}) {
    this.elements = [];
    this.timestamp = Date.now();
    this.screenWidth = options.screenWidth || 1920;
    this.screenHeight = options.screenHeight || 1080;
    this.logger = options.logger || console;
    this.targetHint = options.targetHint || '';
  }

  /**
   * Clears the current element registry.
   */
  clear() {
    this.elements = [];
    this.timestamp = Date.now();
  }

  /**
   * Adds an element to the map, computing physical pixel coordinates if needed.
   */
  addElement(raw = {}) {
    let cx = raw.cx;
    let cy = raw.cy;
    let bounds = raw.bounds;

    if ((cx === undefined || cy === undefined) && Array.isArray(raw.box_2d) && raw.box_2d.length >= 4) {
      const [ymin, xmin, ymax, xmax] = raw.box_2d;
      const normCx = (xmin + xmax) / 2;
      const normCy = (ymin + ymax) / 2;
      cx = Math.round((normCx / 1000) * this.screenWidth);
      cy = Math.round((normCy / 1000) * this.screenHeight);

      const x = Math.round((xmin / 1000) * this.screenWidth);
      const y = Math.round((ymin / 1000) * this.screenHeight);
      const width = Math.max(1, Math.round(((xmax - xmin) / 1000) * this.screenWidth));
      const height = Math.max(1, Math.round(((ymax - ymin) / 1000) * this.screenHeight));
      bounds = { x, y, width, height };
    }

    const elem = new DesktopElement({
      ...raw,
      cx,
      cy,
      bounds
    });

    this.elements.push(elem);
    return elem;
  }

  /**
   * Re-indexes ordinals for each element type in geometric reading order
   * (top-to-bottom, left-to-right).
   */
  reindexOrdinals() {
    const typeGroups = new Map();
    for (const el of this.elements) {
      const canonicalType = this.canonicalizeType(el.type);
      if (!typeGroups.has(canonicalType)) {
        typeGroups.set(canonicalType, []);
      }
      typeGroups.get(canonicalType).push(el);
    }

    for (const [_, group] of typeGroups.entries()) {
      group.sort((a, b) => {
        // Tolerant row clustering (within 25px consider same row)
        const rowDiff = Math.abs(a.cy - b.cy);
        if (rowDiff > 25) {
          return a.cy - b.cy;
        }
        return a.cx - b.cx;
      });

      group.forEach((el, idx) => {
        el.ordinal = idx + 1;
      });
    }
  }

  /**
   * Normalizes element types to standard categories:
   * image, link, button, input, video, card, tab, text, other.
   */
  canonicalizeType(rawType = '') {
    const t = String(rawType).toLowerCase().trim();
    if (/\b(?:image|photo|picture|wallpaper|thumbnail|pic|img)\b/.test(t)) return 'image';
    if (/\b(?:link|anchor|url|hyperlink|result_link)\b/.test(t)) return 'link';
    if (/\b(?:button|btn|toggle|switch|checkbox)\b/.test(t)) return 'button';
    if (/\b(?:input|search|searchbox|typebox|textbox|field)\b/.test(t)) return 'input';
    if (/\b(?:video|player|stream|clip)\b/.test(t)) return 'video';
    if (/\b(?:card|result_card|product|listing|item)\b/.test(t)) return 'card';
    if (/\b(?:tab|menu|menuitem|nav|header)\b/.test(t)) return 'tab';
    return t || 'other';
  }

  /**
   * Filters elements by canonical type.
   */
  getElementsByType(targetType) {
    const canon = this.canonicalizeType(targetType);
    return this.elements.filter(el => this.canonicalizeType(el.type) === canon);
  }

  /**
   * Finds an element by ordinal and type (e.g. 1st image, 2nd link, 3rd result).
   */
  findByOrdinal(targetType, ordinal = 1) {
    const canon = this.canonicalizeType(targetType);
    const matches = this.getElementsByType(canon);
    if (matches.length === 0) return null;

    // Sort geometrically top-to-bottom, left-to-right
    matches.sort((a, b) => {
      const rowDiff = Math.abs(a.cy - b.cy);
      if (rowDiff > 30) return a.cy - b.cy;
      return a.cx - b.cx;
    });

    const index = Math.max(0, ordinal - 1);
    return matches[index] || null;
  }

  /**
   * Semantic and fuzzy search for an element matching a query.
   */
  findBySemanticMatch(query, options = {}) {
    if (!query || typeof query !== 'string') return null;
    const cleanQ = query.toLowerCase().replace(/[^\w\s]/g, ' ').trim();
    const queryTokens = cleanQ.split(/\s+/).filter(w => w.length > 1);

    if (queryTokens.length === 0 || this.elements.length === 0) return null;

    let bestElem = null;
    let bestScore = -1;

    const preferredCanon = options.preferredType ? this.canonicalizeType(options.preferredType) : null;

    for (const el of this.elements) {
      let score = 0;
      const elLabel = (el.label || '').toLowerCase();
      const elDesc = (el.description || '').toLowerCase();
      const elCanon = this.canonicalizeType(el.type);

      // Exact substring match
      if (elLabel.includes(cleanQ)) score += 50;
      if (elDesc.includes(cleanQ)) score += 30;

      // Token match
      for (const token of queryTokens) {
        if (elLabel.includes(token)) score += 15;
        if (elDesc.includes(token)) score += 8;
        if (elCanon.includes(token)) score += 10;
      }

      // Bonus if element type matches requested preferred type
      if (preferredCanon && elCanon === preferredCanon) {
        score += 25;
      }

      // Proximity to center or top of screen slight bias
      if (el.confidence) {
        score += el.confidence * 10;
      }

      if (score > bestScore && score >= 15) {
        bestScore = score;
        bestElem = el;
      }
    }

    return bestElem ? { element: bestElem, score: bestScore } : null;
  }

  /**
   * Comprehensive grounding resolver:
   * Accepts a user request string (e.g. "click the 2nd image on Google",
   * "open the first link for Wikipedia", "click Submit button", "click that image").
   *
   * Resolves target element, confirms element type, and returns verified physical coordinates.
   */
  ground(userRequest, options = {}) {
    if (!userRequest || typeof userRequest !== 'string') {
      return { found: false, error: 'Empty user request' };
    }

    const clean = userRequest.trim().toLowerCase();

    // 1. Check for ordinal specification: e.g. "1st", "2nd", "3rd", "first", "second", "4th", "5th"
    let ordinal = null;
    const ordMatch = clean.match(/\b(?:(\d+)(?:st|nd|rd|th)?|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b/i);
    if (ordMatch) {
      const w = ordMatch[0].toLowerCase();
      if (/^\d+/.test(w)) {
        ordinal = parseInt(w, 10);
      } else {
        const wordMap = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
        ordinal = wordMap[w] || null;
      }
    }

    // 2. Extract intended element type
    let requestedType = options.preferredType || null;
    if (!requestedType) {
      if (/\b(?:image|photo|picture|wallpaper|thumbnail|pic)\b/i.test(clean)) requestedType = 'image';
      else if (/\b(?:link|url|website|site|result)\b/i.test(clean)) requestedType = 'link';
      else if (/\b(?:video|stream|youtube)\b/i.test(clean)) requestedType = 'video';
      else if (/\b(?:button|btn|tab|icon)\b/i.test(clean)) requestedType = 'button';
      else if (/\b(?:input|search|searchbox|typebox)\b/i.test(clean)) requestedType = 'input';
    }

    // Path A: Ordinal + Element Type match (e.g. "open 2nd image", "click 1st link")
    if (ordinal && requestedType) {
      const el = this.findByOrdinal(requestedType, ordinal);
      if (el) {
        return {
          found: true,
          element: el,
          targetX: el.cx,
          targetY: el.cy,
          confirmedType: el.type,
          label: el.label,
          bounds: el.bounds,
          method: 'ELEMENT_MAP_ORDINAL'
        };
      }
    }

    // Path B: Semantic Match against all mapped elements
    const semanticRes = this.findBySemanticMatch(clean, { preferredType: requestedType });
    if (semanticRes && semanticRes.element) {
      const el = semanticRes.element;
      return {
        found: true,
        element: el,
        targetX: el.cx,
        targetY: el.cy,
        confirmedType: el.type,
        label: el.label,
        bounds: el.bounds,
        score: semanticRes.score,
        method: 'ELEMENT_MAP_SEMANTIC'
      };
    }

    // Path C: Single element fallback if exactly one element of preferred type exists
    if (requestedType) {
      const typeMatches = this.getElementsByType(requestedType);
      if (typeMatches.length === 1) {
        const el = typeMatches[0];
        return {
          found: true,
          element: el,
          targetX: el.cx,
          targetY: el.cy,
          confirmedType: el.type,
          label: el.label,
          bounds: el.bounds,
          method: 'ELEMENT_MAP_SINGLE_TYPE_MATCH'
        };
      }
    }

    return {
      found: false,
      reason: `Could not ground element matching "${userRequest}" in DesktopElementMap.`
    };
  }

  /**
   * Generates a concise debug summary of the element map.
   */
  summarize() {
    return {
      elementCount: this.elements.length,
      screenWidth: this.screenWidth,
      screenHeight: this.screenHeight,
      elements: this.elements.map(e => ({
        id: e.id,
        type: e.type,
        label: e.label,
        ordinal: e.ordinal,
        cx: e.cx,
        cy: e.cy,
        box_2d: e.box_2d
      }))
    };
  }
}

/**
 * Builds a DesktopElementMap by querying Gemini Vision with the captured screen frame.
 * Identifies both the requested target and surrounding interactable elements.
 * Supports flexible/polymorphic invocation styles:
 *   buildDesktopElementMap(frameBase64, screenWidth, screenHeight, options)
 *   buildDesktopElementMap(aiClient, frameBase64, screenWidth, screenHeight, targetQuery, callVisionModelFn)
 *   buildDesktopElementMap({ frameBase64, aiClient, ... })
 */
async function buildDesktopElementMap(arg1, arg2, arg3, arg4, arg5, arg6) {
  let aiClient = null;
  let frameBase64 = null;
  let screenWidth = 1920;
  let screenHeight = 1080;
  let targetQuery = '';
  let callVisionModelFn = null;

  if (typeof arg1 === 'string') {
    // Signature: buildDesktopElementMap(frameBase64, screenWidth, screenHeight, options)
    frameBase64 = arg1;
    screenWidth = typeof arg2 === 'number' ? arg2 : 1920;
    screenHeight = typeof arg3 === 'number' ? arg3 : 1080;
    const opts = (typeof arg4 === 'object' && arg4 !== null) ? arg4 : {};
    aiClient = opts.aiClient || null;
    targetQuery = opts.targetQuery || (typeof arg4 === 'string' ? arg4 : '');
    callVisionModelFn = opts.visionCaller || opts.callVisionModelFn || (typeof arg5 === 'function' ? arg5 : null);
  } else if (arg1 && typeof arg1 === 'object') {
    if (typeof arg2 === 'string') {
      // Signature: buildDesktopElementMap(aiClient, frameBase64, screenWidth, screenHeight, targetQuery, callVisionModelFn)
      aiClient = arg1;
      frameBase64 = arg2;
      screenWidth = typeof arg3 === 'number' ? arg3 : 1920;
      screenHeight = typeof arg4 === 'number' ? arg4 : 1080;
      targetQuery = typeof arg5 === 'string' ? arg5 : '';
      callVisionModelFn = typeof arg6 === 'function' ? arg6 : (typeof arg5 === 'function' ? arg5 : null);
    } else {
      // Signature: buildDesktopElementMap({ frameBase64, aiClient, screenWidth, screenHeight, ... })
      frameBase64 = arg1.frameBase64 || arg1.frame || null;
      aiClient = arg1.aiClient || null;
      screenWidth = typeof arg1.screenWidth === 'number' ? arg1.screenWidth : 1920;
      screenHeight = typeof arg1.screenHeight === 'number' ? arg1.screenHeight : 1080;
      targetQuery = arg1.targetQuery || arg1.query || '';
      callVisionModelFn = arg1.visionCaller || arg1.callVisionModelFn || null;
    }
  }

  const map = new DesktopElementMap({ screenWidth, screenHeight, targetHint: targetQuery });
  if (!frameBase64) return map;

  const prompt = `You are FRIDAY's High-Precision Desktop Element Mapping & Visual Grounding Model.
Current Display: ${screenWidth}x${screenHeight}.
Target to locate & click: "${targetQuery || 'interactive elements on screen'}"

Analyze this single frame of real-time screen imagery and build a Desktop Element Map:
1. Visually identify the specific target requested ("${targetQuery}") on screen.
2. Identify other key interactive elements on screen (links from Google, image thumbnails, buttons, search inputs, result cards).
3. Confirm the element type for each item: "image", "link", "button", "input", "thumbnail", "result_card", "video", or "tab".
4. Determine the normalized 2D bounding box [ymin, xmin, ymax, xmax] (0 to 1000) and label/title for each element.

Return ONLY a valid JSON object matching this schema:
{
  "target_match": {
    "found": true,
    "element_type": "<image | link | button | thumbnail | result_card | input | video | other>",
    "element_label": "<exact title, visible text, or visual description>",
    "confirmed": true,
    "box_2d": [ymin, xmin, ymax, xmax],
    "confidence": 0.95
  },
  "elements": [
    {
      "element_type": "<image | link | button | thumbnail | result_card | input | video | other>",
      "element_label": "<exact title, text, or visual description>",
      "box_2d": [ymin, xmin, ymax, xmax],
      "confidence": 0.95
    }
  ]
}
If target is not visible, set target_match.found = false. Do NOT output markdown code fences or explanatory text.`;

  let rawJson = null;

  if (typeof callVisionModelFn === 'function') {
    rawJson = await callVisionModelFn(prompt, frameBase64, 500, 3500);
  } else if (aiClient && aiClient.models) {
    const candidateModels = ["gemini-3.7-flash", "gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"];
    for (const model of candidateModels) {
      try {
        const resp = await aiClient.models.generateContent({
          model,
          contents: [{
            role: "user",
            parts: [
              { inlineData: { mimeType: "image/jpeg", data: frameBase64 } },
              { text: prompt }
            ]
          }],
          config: { maxOutputTokens: 500 }
        });
        if (resp && resp.text && resp.text.trim()) {
          rawJson = resp.text.trim();
          break;
        }
      } catch (err) {
        console.warn(`[ElementMap Build] Model ${model} failed: ${err.message}. Trying next...`);
      }
    }
  }

  if (rawJson) {
    try {
      const match = rawJson.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);

        // 1. Add primary target match if found
        if (parsed.target_match && parsed.target_match.found && Array.isArray(parsed.target_match.box_2d)) {
          map.addElement({
            id: 'primary_target',
            type: parsed.target_match.type || parsed.target_match.element_type || 'other',
            label: parsed.target_match.label || parsed.target_match.element_label || targetQuery,
            box_2d: parsed.target_match.box_2d,
            confidence: parsed.target_match.confidence || 0.95,
            isPrimaryTarget: true
          });
        }

        // 2. Add all mapped elements
        if (Array.isArray(parsed.elements)) {
          parsed.elements.forEach((item, idx) => {
            if (Array.isArray(item.box_2d) && item.box_2d.length >= 4) {
              map.addElement({
                id: item.id || `elem_${idx + 1}`,
                type: item.type || item.element_type || 'other',
                label: item.label || item.element_label || item.description || `Element ${idx + 1}`,
                description: item.description || '',
                box_2d: item.box_2d,
                confidence: item.confidence || 0.9
              });
            }
          });
        }

        // 3. Compute geometric ordinals (e.g. 1st image, 2nd image, 1st link)
        map.reindexOrdinals();
      }
    } catch (e) {
      console.warn('[DesktopElementMap] JSON parse warning:', e.message);
    }
  }

  return map;
}

module.exports = {
  DesktopElement,
  DesktopElementMap,
  buildDesktopElementMap
};
