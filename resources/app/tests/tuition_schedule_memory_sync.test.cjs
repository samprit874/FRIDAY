'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const tuitionScheduler = require('../services/tuition_scheduler.cjs');
const SERVER_FILE = path.join(__dirname, '..', 'dist', 'server.cjs');
const DISCORD_BOT_FILE = path.join(__dirname, '..', '..', '..', 'friday-discord-bot', 'index.js');

test('TuitionScheduler parses weekly schedule from natural language memory text', () => {
  const memoryText = "Sam's weekly tuition schedule is Sunday (Chemistry at 8:00 AM, English at 11:00 AM, Mathematics at 5:30 PM), Monday (Computer Science at 7:30 AM, Bengali at 8:00 PM), Tuesday (Computer Science at 7:30 AM, Mathematics at 5:30 PM), Wednesday (Physics at 7:30 AM), Thursday (Free - no tuition), Friday (Bengali at 8:00 PM), and Saturday (Physics at 7:00 AM, Computer Science at 3:00 PM).";

  assert.equal(typeof tuitionScheduler.parseScheduleFromMemoryText, 'function', 'TuitionScheduler must expose parseScheduleFromMemoryText');
  const parsed = tuitionScheduler.parseScheduleFromMemoryText(memoryText);
  assert.ok(parsed, 'Parsed schedule must not be null');

  // Verify Friday has ONLY Bengali at 8:00 PM
  assert.equal(parsed.Friday.length, 1, 'Friday should only have 1 class');
  assert.equal(parsed.Friday[0].subject, 'Bengali');
  assert.equal(parsed.Friday[0].hour, 20);
  assert.equal(parsed.Friday[0].minute, 0);

  // Verify Wednesday has Physics at 7:30 AM
  assert.equal(parsed.Wednesday.length, 1);
  assert.equal(parsed.Wednesday[0].subject, 'Physics');
  assert.equal(parsed.Wednesday[0].hour, 7);
  assert.equal(parsed.Wednesday[0].minute, 30);

  // Verify Thursday is free
  assert.equal(parsed.Thursday.length, 0, 'Thursday should be free (0 classes)');

  // Verify Saturday has Physics at 7:00 AM and Computer Science at 3:00 PM
  assert.equal(parsed.Saturday.length, 2);
  assert.equal(parsed.Saturday[0].subject, 'Physics');
  assert.equal(parsed.Saturday[0].hour, 7);
  assert.equal(parsed.Saturday[0].minute, 0);
  assert.equal(parsed.Saturday[1].subject, 'Computer Science');
  assert.equal(parsed.Saturday[1].hour, 15);
  assert.equal(parsed.Saturday[1].minute, 0);
});

test('TuitionScheduler.syncFromMemories updates schedule and formatted text dynamically', () => {
  assert.equal(typeof tuitionScheduler.syncFromMemories, 'function', 'TuitionScheduler must expose syncFromMemories');
  assert.equal(typeof tuitionScheduler.getTuitionsForDay, 'function', 'TuitionScheduler must expose getTuitionsForDay');

  const memories = [
    {
      id: '1nnw0juzw',
      category: 'goal',
      text: "Sam's weekly tuition schedule is Sunday (Chemistry at 8:00 AM, English at 11:00 AM, Mathematics at 5:30 PM), Monday (Computer Science at 7:30 AM, Bengali at 8:00 PM), Tuesday (Computer Science at 7:30 AM, Mathematics at 5:30 PM), Wednesday (Physics at 7:30 AM), Thursday (Free - no tuition), Friday (Bengali at 8:00 PM), and Saturday (Physics at 7:00 AM, Computer Science at 3:00 PM)."
    }
  ];

  const updated = tuitionScheduler.syncFromMemories(memories);
  assert.ok(updated, 'syncFromMemories should return true when updated');

  const fridayClasses = tuitionScheduler.getTuitionsForDay('Friday');
  assert.equal(fridayClasses.length, 1);
  assert.equal(fridayClasses[0].subject, 'Bengali');
  assert.equal(fridayClasses[0].time, '8:00 PM');

  const formatted = tuitionScheduler.getFormattedScheduleText();
  assert.match(formatted, /Friday: Bengali at 8:00 PM/i);
  assert.doesNotMatch(formatted, /Friday: Chemistry at 7:30 AM/i, 'Formatted text must not contain old Friday chemistry');
});

test('server.cjs Rule 39 generates dynamic tuition schedule and handles day queries', () => {
  const serverContent = fs.readFileSync(SERVER_FILE, 'utf-8');

  // Rule 39 must use tuitionScheduler to generate the schedule text dynamically
  assert.match(
    serverContent,
    /tuitionScheduler\.getFormattedScheduleText\(\)/,
    'server.cjs must call tuitionScheduler.getFormattedScheduleText() in Rule 39'
  );

  // getTuitionSchedule tool handler must support querying specific days (e.g. friday, sunday)
  assert.match(
    serverContent,
    /tuitionScheduler\.getTuitionsForDay/,
    'server.cjs getTuitionSchedule tool handler must call tuitionScheduler.getTuitionsForDay'
  );
});

test('friday-discord-bot index.js dynamically parses schedule from memories', () => {
  const botContent = fs.readFileSync(DISCORD_BOT_FILE, 'utf-8');
  assert.match(
    botContent,
    /getTuitionScheduleFromMemories|parseTuitionSchedule/i,
    'friday-discord-bot must dynamically extract tuition schedule from memories'
  );
});
