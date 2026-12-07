/* ===========================================================================
 * FRIDAY 2.0 — World Model: Optical Character Recognition (OCR) Provider
 * ---------------------------------------------------------------------------
 * Secondary Tier 3 grounding fallback using FastOCR token analysis and fuzzy matching.
 * ========================================================================= */

'use strict';

const perceptionCap = require('../runtime/capabilities/perception.cjs');
const { redactSecrets } = require('../../services/recovery_manager.cjs');

/**
 * Calculates Levenshtein distance for fuzzy matching.
 */
function levenshteinDistance(s1, s2) {
  const a = s1.toLowerCase();
  const b = s2.toLowerCase();
  const matrix = [];

  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1, // substitution
          matrix[i][j - 1] + 1,     // insertion
          matrix[i - 1][j] + 1      // deletion
        );
      }
    }
  }
  return matrix[b.length][a.length];
}

class OcrProvider {
  constructor(cap = perceptionCap) {
    this.cap = cap;
  }

  /**
   * Scans all text tokens currently visible on display.
   */
  async scanTokens() {
    const res = await this.cap.queryOcr('all');
    if (!res || !Array.isArray(res.tokens)) {
      return [];
    }

    const unique = [];
    for (const t of res.tokens) {
      const rawText = String(t.text || '').trim();
      if (!rawText) continue;
      const x = Number(t.x || 0);
      const y = Number(t.y || 0);
      const w = Number(t.w || 0);
      const h = Number(t.h || 0);
      const isDuplicate = unique.some(u => 
        u.rawText === rawText && 
        Math.abs(u.x - x) <= 4 && 
        Math.abs(u.y - y) <= 4
      );
      if (!isDuplicate) {
        unique.push({
          text: redactSecrets(rawText),
          rawText,
          x,
          y,
          w,
          h,
          cx: t.cx !== undefined ? Number(t.cx) : Math.round(x + w / 2),
          cy: t.cy !== undefined ? Number(t.cy) : Math.round(y + h / 2)
        });
      }
    }
    return unique;
  }

  /**
   * Clusters horizontal tokens that belong to the same text line or sentence
   */
  clusterTokensIntoLines(tokenList) {
    if (!tokenList || tokenList.length === 0) return [];
    // Sort top-to-bottom, left-to-right
    const sorted = [...tokenList].sort((a, b) => {
      const yDiff = a.y - b.y;
      if (Math.abs(yDiff) > 8) return yDiff;
      return a.x - b.x;
    });

    const lines = [];
    let currentLine = null;

    for (const t of sorted) {
      if (!currentLine) {
        currentLine = {
          tokens: [t],
          minY: t.y,
          maxY: t.y + t.h,
          minX: t.x,
          maxX: t.x + t.w
        };
        continue;
      }

      // Check vertical alignment (same row) and horizontal proximity
      const avgY = (currentLine.minY + currentLine.maxY) / 2;
      const tCenterY = t.y + t.h / 2;
      const verticalMatch = Math.abs(avgY - tCenterY) <= 12 || Math.abs(currentLine.minY - t.y) <= 8;
      const horizontalClose = t.x - currentLine.maxX <= 35 && t.x >= currentLine.minX - 10;

      if (verticalMatch && horizontalClose) {
        currentLine.tokens.push(t);
        currentLine.minY = Math.min(currentLine.minY, t.y);
        currentLine.maxY = Math.max(currentLine.maxY, t.y + t.h);
        currentLine.minX = Math.min(currentLine.minX, t.x);
        currentLine.maxX = Math.max(currentLine.maxX, t.x + t.w);
      } else {
        lines.push(this._finalizeLine(currentLine));
        currentLine = {
          tokens: [t],
          minY: t.y,
          maxY: t.y + t.h,
          minX: t.x,
          maxX: t.x + t.w
        };
      }
    }

    if (currentLine) {
      lines.push(this._finalizeLine(currentLine));
    }

    return lines;
  }

  _finalizeLine(lineObj) {
    // Sort tokens strictly left to right
    const lineTokens = lineObj.tokens.sort((a, b) => a.x - b.x);
    const joinedText = lineTokens.map(t => t.rawText).join(' ').trim();
    const w = lineObj.maxX - lineObj.minX;
    const h = lineObj.maxY - lineObj.minY;
    return {
      rawText: joinedText,
      text: redactSecrets(joinedText),
      x: lineObj.minX,
      y: lineObj.minY,
      w,
      h,
      cx: Math.round(lineObj.minX + w / 2),
      cy: Math.round(lineObj.minY + h / 2),
      tokens: lineTokens
    };
  }

  /**
   * Finds the best matching text token or phrase on screen.
   */
  async findToken(targetText, tokens = null) {
    if (!targetText || typeof targetText !== 'string') return null;

    const rawQuery = targetText.trim();
    if (!rawQuery) return null;
    const query = rawQuery.toLowerCase();
    const tokenList = tokens || await this.scanTokens();
    if (tokenList.length === 0) return null;

    // Build phrase lines from adjacent tokens
    const lines = this.clusterTokensIntoLines(tokenList);

    // 1. Exact match on clustered lines (e.g. "Chenmi Pathi", "Antigravity IDE", "New chat")
    for (const l of lines) {
      if (l.rawText.toLowerCase() === query) {
        return {
          match: l,
          score: 1.0,
          confidence: l.tokens.length === 1 ? 'EXACT' : 'EXACT_LINE'
        };
      }
    }

    // 2. Substring match: Clustered line contains the entire query string
    for (const l of lines) {
      const lowerLine = l.rawText.toLowerCase();
      const idx = lowerLine.indexOf(query);
      if (idx !== -1) {
        let matchX = l.x;
        let matchW = l.w;
        if (l.tokens && l.tokens.length > 1) {
          const matchingTokens = l.tokens.filter(tk => {
            const tkLow = tk.rawText.toLowerCase();
            return query.includes(tkLow) || tkLow.includes(query);
          });
          if (matchingTokens.length > 0) {
            const minX = Math.min(...matchingTokens.map(tk => tk.x));
            const maxX = Math.max(...matchingTokens.map(tk => tk.x + tk.w));
            matchX = minX;
            matchW = maxX - minX;
          }
        }
        const targetCx = Math.round(matchX + matchW / 2);
        return {
          match: {
            ...l,
            x: matchX,
            w: matchW,
            cx: targetCx,
            cy: l.cy
          },
          score: 0.95,
          confidence: 'SUBSTRING_LINE'
        };
      }
    }

    // 3. Exact match on single token
    for (const t of tokenList) {
      if (t.rawText.toLowerCase() === query) {
        return {
          match: t,
          score: 0.95,
          confidence: 'EXACT_TOKEN'
        };
      }
    }

    // 4. Token contains the ENTIRE query (e.g. token "SubmitButton" contains query "submit")
    for (const t of tokenList) {
      const lower = t.rawText.toLowerCase();
      if (lower.length >= 3 && lower.includes(query)) {
        return {
          match: t,
          score: 0.90,
          confidence: 'TOKEN_CONTAINS_QUERY'
        };
      }
    }

    // 5. Multi-word phrase matching across line words (all query words present in line)
    const queryWords = query.split(/\s+/).filter(w => w.length > 1);
    if (queryWords.length > 1) {
      for (const l of lines) {
        const lowerLine = l.rawText.toLowerCase();
        const allWordsPresent = queryWords.every(qw => lowerLine.includes(qw));
        if (allWordsPresent) {
          const matchingTokens = l.tokens.filter(tk => {
            const tkLow = tk.rawText.toLowerCase();
            return queryWords.some(qw => tkLow.includes(qw) || qw.includes(tkLow));
          });
          let matchX = l.x, matchW = l.w;
          if (matchingTokens.length > 0) {
            matchX = Math.min(...matchingTokens.map(tk => tk.x));
            matchW = Math.max(...matchingTokens.map(tk => tk.x + tk.w)) - matchX;
          }
          return {
            match: {
              ...l,
              x: matchX,
              w: matchW,
              cx: Math.round(matchX + matchW / 2),
              cy: l.cy
            },
            score: 0.92,
            confidence: 'ALL_WORDS_LINE'
          };
        }
      }
    }

    // 6. Fuzzy Levenshtein match across lines and tokens
    let bestMatch = null;
    let bestScore = 0;

    const candidates = [...lines, ...tokenList];
    for (const item of candidates) {
      const itemLower = item.rawText.toLowerCase();
      if (Math.abs(itemLower.length - query.length) > Math.max(6, query.length * 0.6)) continue;

      const dist = levenshteinDistance(itemLower, query);
      const maxLen = Math.max(itemLower.length, query.length);
      const sim = 1 - (dist / maxLen);

      if (sim > 0.65 && sim > bestScore) {
        bestScore = sim;
        bestMatch = item;
      }
    }

    if (bestMatch && bestScore >= 0.68) {
      return {
        match: bestMatch,
        score: Math.round(bestScore * 100) / 100,
        confidence: 'FUZZY'
      };
    }

    return null;
  }
}

module.exports = { OcrProvider, levenshteinDistance };
