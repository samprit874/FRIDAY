'use strict';

const fs = require('fs');
const path = require('path');

// Ensure FRIDAY_DATA_DIR is set to a temp folder for testing
process.env.FRIDAY_DATA_DIR = path.join(__dirname, 'temp_data');
if (!fs.existsSync(process.env.FRIDAY_DATA_DIR)) {
  fs.mkdirSync(process.env.FRIDAY_DATA_DIR, { recursive: true });
}

const { InteractionMemory } = require('../agent/world/interaction_memory.cjs');
const { TeachingController } = require('../agent/world/teaching_controller.cjs');
const { Grounder } = require('../agent/world/grounder.cjs');

async function run() {
  console.log('Testing InteractionMemory instantiation...');
  const mem = new InteractionMemory();
  
  console.log('Testing teach()...');
  const context = {
    absX: 500,
    absY: 300,
    relX: 100,
    relY: 50,
    normX: 0.25,
    normY: 0.15,
    application: 'chrome.exe',
    windowTitle: 'Instagram - Google Chrome'
  };
  
  const id = mem.teach('Instagram First Chat', context);
  console.log('Taught target with ID:', id);
  
  console.log('Testing resolve()...');
  const resolved = mem.resolve('Instagram First Chat');
  if (resolved && resolved.absX === 500) {
    console.log('✅ Resolve successful');
  } else {
    throw new Error('Resolve failed');
  }
  
  console.log('Testing validate() success...');
  const valid = mem.validate(resolved, { activeWindow: { processName: 'chrome.exe', bounds: { x: 400, y: 250, w: 1000, h: 800 } } });
  if (valid && valid.valid && valid.projectedX === 500) {
    console.log('✅ Validation successful');
  } else {
    console.log(valid);
    throw new Error('Validation failed');
  }

  console.log('Testing validate() relative projection...');
  const movedWindow = mem.validate(resolved, { activeWindow: { processName: 'chrome.exe', bounds: { x: 1000, y: 500, w: 1000, h: 800 } } });
  if (movedWindow && movedWindow.valid && movedWindow.projectedX === 1100 && movedWindow.projectedY === 550) {
    console.log('✅ Validation relative projection successful');
  } else {
    throw new Error('Validation relative projection failed');
  }
  
  console.log('Testing list()...');
  const list = mem.list();
  if (list.length === 1) {
    console.log('✅ List successful');
  } else {
    throw new Error('List failed');
  }

  console.log('Testing Grounder initialization...');
  const grounder = new Grounder({ interactionMemory: mem });
  console.log('✅ Grounder initialized');

  console.log('All tests passed!');
  process.exit(0);
}

run().catch(console.error);
