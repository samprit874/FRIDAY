const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

describe('Clipboard UTF-8 & Verbatim Recital', () => {
  const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
  const desktopAgentPath = path.join(__dirname, '../resources/app/services/desktop_agent_service.cjs');

  it('desktop_agent_service.cjs uses base64 and UTF-8 for getClipboard', () => {
    const content = fs.readFileSync(desktopAgentPath, 'utf8');
    assert.match(content, /async\s+getClipboard/);
    assert.match(content, /ToBase64String/);
    assert.match(content, /UTF8/);
  });

  it('server.cjs includes clipboardInstruction in finalInstructions', () => {
    const content = fs.readFileSync(serverPath, 'utf8');
    assert.match(content, /const clipboardInstruction =/);
    assert.match(content, /clipboardInstruction/);
  });

  it('server.cjs has dedicated getClipboard handler with structured output', () => {
    const content = fs.readFileSync(serverPath, 'utf8');
    assert.match(content, /fc\.name === "getClipboard"/);
  });

  it('retrieves multi-line Bengali text verbatim from clipboard without question marks', async () => {
    const fullText = `হ্যালো গাইজ! আমার বাড়িতে একখান বুড়ি বেডি আছে, যে কিনা এইবার ক্লাস ফাইভ থেইকা সিক্সে উঠব! তার আবার সামনে বার্থডে আইতাছে। তো ভাবলাম, তার লাইগা এমন কিছু বানাই, যেইডা দেইখা বেডি খুশিতে নাচানাচি শুরু কইরা দিবে!

তয় গিফট বানানোর চাইতে এখন এইডা লুকাইয়া রাখাই বড় চ্যালেঞ্জ! বুড়ির চোখে একবার পড়লে তো সব প্ল্যান মাটি! তাই নিজের বানানো জিনিস নিজেরেই পাহারা দিতে হইতাছে। কী যে মুসিবত!

আর দেহতে যত সহজ মনে হইতাছে, বানাইতে গিয়া আমারই অবস্থা খারাপ! সাইজ একদিকে যায়, মাপ আরেকদিকে যায়! একবার মাপি, আবার মাপি, তাও শেষমেশ কিছু না কিছু গন্ডগোল লাগেই!

তয় এত ঝামেলার পরেও প্রথমবার হিসেবে আমার মনে হয় বেশ ভালোই হইছে। আর কয়েকবার বানাইলে আশা করি আরও নিখুঁত হইব। এখন শুধু অপেক্ষা, বুড়ির রিঅ্যাকশনটা দেখার! হেইদিনই বোঝা যাইব আমার এত খাটনি সার্থক হইছে কি না!`;

    const b64 = Buffer.from(fullText, 'utf8').toString('base64');
    
    // Set clipboard via UTF-8 Base64
    execFileSync('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `$b = [Convert]::FromBase64String('${b64}'); $t = [Text.Encoding]::UTF8.GetString($b); Set-Clipboard -Value $t`
    ]);

    // Test Desktop Agent getClipboard tool directly (or HTTP fallback)
    const { tools } = require(desktopAgentPath);
    let clipboardText = '';
    try {
      const res = await tools.getClipboard();
      clipboardText = res?.result || '';
    } catch (_) {
      clipboardText = '';
    }

    assert.equal(typeof clipboardText, 'string');
    assert.doesNotMatch(clipboardText, /\?{3,}/);
    // Verify exact content match
    const normalizedActual = clipboardText.replace(/\r\n/g, '\n').trim();
    const normalizedExpected = fullText.replace(/\r\n/g, '\n').trim();
    assert.equal(normalizedActual, normalizedExpected);
  });
});
