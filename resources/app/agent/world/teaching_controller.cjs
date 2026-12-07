'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');
const { EnvironmentState } = require('./environment_state.cjs');
const { defaultInteractionMemory } = require('./interaction_memory.cjs');
const desktopCap = require('../runtime/capabilities/desktop.cjs');

const STATES = {
  IDLE: 'IDLE',
  TEACH_REQUESTED: 'TEACH_REQUESTED',
  WAITING_FOR_CLICK: 'WAITING_FOR_CLICK',
  CLICK_CAPTURED: 'CLICK_CAPTURED',
  CAPTURING_CONTEXT: 'CAPTURING_CONTEXT',
  SAVED: 'SAVED',
  FAILED: 'FAILED'
};

class TeachingController {
  constructor(options = {}) {
    this.memory = options.memory || defaultInteractionMemory;
    this.env = options.env || new EnvironmentState();
    this.state = STATES.IDLE;
    this.currentTargetName = null;
    this.hookProcess = null;
  }

  async requestTeach(targetName) {
    if (this.state !== STATES.IDLE && this.state !== STATES.FAILED && this.state !== STATES.SAVED) {
      throw new Error(`Cannot start teaching while in state ${this.state}`);
    }
    
    this.state = STATES.TEACH_REQUESTED;
    this.currentTargetName = targetName;
    
    // We immediately transition to waiting for click
    return this._waitForClick();
  }

  async _waitForClick() {
    this.state = STATES.WAITING_FOR_CLICK;
    
    return new Promise((resolve, reject) => {
      const hookExe = path.join(__dirname, '../../../bin/FastMouseHook.exe');
      // Pass a timeout of 15000ms (15 seconds)
      this.hookProcess = spawn(hookExe, ['15000'], { windowsHide: true });
      
      let output = '';
      
      this.hookProcess.stdout.on('data', (data) => {
        output += data.toString();
      });
      
      this.hookProcess.on('exit', async (code) => {
        this.hookProcess = null;
        
        if (code !== 0) {
          this.state = STATES.FAILED;
          return reject(new Error('Teaching timed out or was cancelled.'));
        }
        
        const coords = output.trim();
        if (!coords || !coords.includes(',')) {
          this.state = STATES.FAILED;
          return reject(new Error('Invalid coordinate format returned from hook.'));
        }
        
        const [xStr, yStr] = coords.split(',');
        const absX = parseInt(xStr, 10);
        const absY = parseInt(yStr, 10);
        
        this.state = STATES.CLICK_CAPTURED;
        try {
          const resultId = await this._captureContextAndSave(absX, absY);
          resolve({ success: true, id: resultId, name: this.currentTargetName, x: absX, y: absY });
        } catch (err) {
          this.state = STATES.FAILED;
          reject(err);
        }
      });
    });
  }

  async saveCurrentPosition(targetName) {
    if (this.state !== STATES.IDLE && this.state !== STATES.FAILED && this.state !== STATES.SAVED) {
      throw new Error(`Cannot start teaching while in state ${this.state}`);
    }
    
    this.state = STATES.TEACH_REQUESTED;
    this.currentTargetName = targetName;
    
    return new Promise((resolve, reject) => {
      const posExe = path.join(__dirname, '../../../bin/FastCursorPos.exe');
      const posProcess = spawn(posExe, [], { windowsHide: true });
      
      let output = '';
      
      posProcess.stdout.on('data', (data) => {
        output += data.toString();
      });
      
      posProcess.on('exit', async (code) => {
        if (code !== 0) {
          this.state = STATES.FAILED;
          return reject(new Error('Failed to get current cursor position.'));
        }
        
        const coords = output.trim();
        if (!coords || !coords.includes(',')) {
          this.state = STATES.FAILED;
          return reject(new Error('Invalid coordinate format returned from FastCursorPos.'));
        }
        
        const [xStr, yStr] = coords.split(',');
        const absX = parseInt(xStr, 10);
        const absY = parseInt(yStr, 10);
        
        this.state = STATES.CLICK_CAPTURED;
        try {
          const resultId = await this._captureContextAndSave(absX, absY);
          resolve({ success: true, id: resultId, name: this.currentTargetName, x: absX, y: absY });
        } catch (err) {
          this.state = STATES.FAILED;
          reject(err);
        }
      });
    });
  }

  async _captureContextAndSave(absX, absY) {
    this.state = STATES.CAPTURING_CONTEXT;
    
    let activeWindow = await this.env.getActiveWindow();
    let relX = null;
    let relY = null;
    let normX = null;
    let normY = null;
    
    const screenRes = desktopCap.getScreenResolution();
    if (screenRes && screenRes.width && screenRes.height) {
      normX = absX / screenRes.width;
      normY = absY / screenRes.height;
    }

    if (activeWindow && activeWindow.bounds) {
      relX = absX - activeWindow.bounds.x;
      relY = absY - activeWindow.bounds.y;
    }

    const context = {
      absX,
      absY,
      relX,
      relY,
      normX,
      normY,
      application: activeWindow ? activeWindow.process : null,
      windowTitle: activeWindow ? activeWindow.title : null
    };

    const id = this.memory.teach(this.currentTargetName, context);
    this.state = STATES.SAVED;
    return id;
  }
  
  cancel() {
    if (this.hookProcess) {
      try {
        this.hookProcess.kill();
      } catch (e) {}
    }
    this.state = STATES.IDLE;
  }
}

const defaultTeachingController = new TeachingController();

module.exports = { TeachingController, defaultTeachingController, STATES };
