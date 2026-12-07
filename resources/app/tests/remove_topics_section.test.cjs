const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');

test('UI: Topics section is completely removed from dist/assets/index-BQZJz5n6.js', () => {
  const bundlePath = path.join(APP_ROOT, 'dist', 'assets', 'index-BQZJz5n6.js');
  const bundleContent = fs.readFileSync(bundlePath, 'utf8');

  assert.doesNotMatch(
    bundleContent,
    /"TOPICS"/,
    'index-BQZJz5n6.js must not contain "TOPICS" button label'
  );

  assert.doesNotMatch(
    bundleContent,
    /Sway Themes and Info/i,
    'index-BQZJz5n6.js must not contain "Sway Themes and Info" tooltip'
  );

  assert.doesNotMatch(
    bundleContent,
    /PLAYFUL CORE SUGGESTIONS/,
    'index-BQZJz5n6.js must not contain "PLAYFUL CORE SUGGESTIONS" modal'
  );
});
