const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

describe('Screen Share & Vision Performance (Zero Mouse Lag)', () => {
  const mainPath = path.join(__dirname, '../resources/app/electron/main.cjs');
  const indexPath = path.join(__dirname, '../resources/app/dist/index.html');
  const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');

  it('main.cjs does not use { forward: true } for screen overlay mouse events to prevent WH_MOUSE_LL lag', () => {
    const mainContent = fs.readFileSync(mainPath, 'utf8');
    // Ensure no setIgnoreMouseEvents(true, { forward: true }) exists in main.cjs
    assert.doesNotMatch(mainContent, /setIgnoreMouseEvents\s*\(\s*true\s*,\s*\{\s*forward:\s*true\s*\}\s*\)/);
  });

  it('main.cjs setDisplayMediaRequestHandler uses types: [\"screen\"] with zero thumbnail size to avoid window enumeration freezes', () => {
    const mainContent = fs.readFileSync(mainPath, 'utf8');
    assert.match(mainContent, /setDisplayMediaRequestHandler/);
    assert.match(mainContent, /types:\s*\[\s*['"]screen['"]\s*\]/);
    assert.match(mainContent, /thumbnailSize:\s*\{\s*width:\s*0,\s*height:\s*0\s*\}/);
  });

  it('index.html limits getDisplayMedia frame rate to ideal: 1, max: 2 for low CPU/GPU load', () => {
    const indexContent = fs.readFileSync(indexPath, 'utf8');
    assert.match(indexContent, /frameRate:\s*\{\s*ideal:\s*1,\s*max:\s*2\s*\}/);
  });

  it('server.cjs captureDesktopScreenshotDetailed uses non-blocking async execFile instead of execFileSync', () => {
    const serverContent = fs.readFileSync(serverPath, 'utf8');
    assert.doesNotMatch(serverContent, /import_child_process\.execFileSync\(FAST_SCREENCAP_EXE/);
  });
});
