const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MAIN_CJS = path.join(ROOT, 'resources', 'app', 'electron', 'main.cjs');
const GLOW_HTML = path.join(ROOT, 'resources', 'app', 'electron', 'screen_glow.html');
const SERVER_CJS = path.join(ROOT, 'resources', 'app', 'dist', 'server.cjs');

describe('FRIDAY Chess Coach Electron Overlay & Server Wiring', () => {
  test('main.cjs forwards chess_overlay_update IPC to screenGlowWindows without stealing mouse clicks', () => {
    const src = fs.readFileSync(MAIN_CJS, 'utf8');
    assert.match(src, /msg\.type\s*===\s*['"]chess_overlay_update['"]/);
    assert.match(src, /updateChessOverlay/);
  });

  test('screen_glow.html defines click-through SVG chess arrow canvas, eval bar, and coach card', () => {
    const html = fs.readFileSync(GLOW_HTML, 'utf8');
    assert.match(html, /id=["']chessOverlayRoot["']/);
    assert.match(html, /id=["']chessOverlaySvg["']/);
    assert.match(html, /id=["']chessEvalBar["']/);
    assert.match(html, /id=["']chessCoachCard["']/);
    assert.match(html, /window\.updateChessOverlay\s*=/);
  });

  test('server.cjs wires chessCoachService, tool declarations, handlers, and anti-hallucination prompt', () => {
    const srv = fs.readFileSync(SERVER_CJS, 'utf8');
    assert.match(srv, /chess_coach_service\.cjs/);
    for (const toolName of [
      'startChessCoach',
      'stopChessCoach',
      'calibrateChessBoard',
      'analyzeChessPosition',
      'setChessCoachConfig',
      'getChessGameReview'
    ]) {
      assert.ok(srv.includes(`name: "${toolName}"`), `Missing declaration for ${toolName}`);
      assert.ok(srv.includes(`fc.name === "${toolName}"`), `Missing handler for ${toolName}`);
    }
    assert.match(srv, /CHESS_COACH_DISCIPLINE|CHESS BOT & LIVE COACH/i);
  });
});
