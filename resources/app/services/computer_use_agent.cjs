/* ===========================================================================
 * FRIDAY — Autonomous GUI Computer-Use Agent
 * Multi-step goal planner, vision grounding, and action execution loop.
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');
const { GoogleGenAI } = require('@google/genai');
const gui = require('./gui_automation_engine.cjs');
const { runCode } = require('./code_execution_engine.cjs');

function getAllGeminiApiKeys() {
    const secretsPath = path.join(__dirname, '..', 'secrets.json');
    const keys = [];
    if (fs.existsSync(secretsPath)) {
        try {
            const sec = JSON.parse(fs.readFileSync(secretsPath, 'utf8'));
            for (const [k, v] of Object.entries(sec)) {
                if (/gemini.*(?:api|image).*key/i.test(k) && typeof v === 'string') {
                    const trimmed = v.trim();
                    if (trimmed.length >= 15 && !keys.includes(trimmed)) keys.push(trimmed);
                }
            }
            if (Array.isArray(sec.geminiApiKeys)) {
                for (const item of sec.geminiApiKeys) {
                    if (typeof item === 'string') {
                        const trimmed = item.trim();
                        if (trimmed.length >= 15 && !keys.includes(trimmed)) keys.push(trimmed);
                    }
                }
            }
        } catch (e) {}
    }
    if (process.env.GEMINI_API_KEY && !keys.includes(process.env.GEMINI_API_KEY.trim())) {
        keys.push(process.env.GEMINI_API_KEY.trim());
    }
    return keys;
}

let computerUseKeyIndex = 0;
function getGeminiApiKey() {
    const keys = getAllGeminiApiKeys();
    if (keys.length === 0) return process.env.GEMINI_API_KEY;
    computerUseKeyIndex = (computerUseKeyIndex + 1) % keys.length;
    return keys[computerUseKeyIndex];
}

let astraLoop = null;
let steeringMailbox = null;
try {
    const { AstraAgentLoop } = require('../agent/runtime/agent_loop.cjs');
    const { defaultSteeringMailbox } = require('../agent/runtime/steering_mailbox.cjs');
    astraLoop = new AstraAgentLoop();
    steeringMailbox = defaultSteeringMailbox;
} catch (e) {}

class ComputerUseAgent {
    constructor() {
        this.isExecuting = false;
        this.shouldAbort = false;
        this.activeTask = null;
        this.activeTaskId = null;
        this.statusCallback = null;
    }

    setStatusCallback(fn) {
        this.statusCallback = fn;
    }

    _notify(status, label) {
        if (typeof this.statusCallback === 'function') {
            try { this.statusCallback({ status, label, activeTask: this.activeTask }); } catch {}
        }
    }

    steer(instruction) {
        if (this.isExecuting && this.activeTaskId && steeringMailbox) {
            return steeringMailbox.steer(this.activeTaskId, instruction);
        }
        return false;
    }

    pause(reason) {
        if (this.isExecuting && this.activeTaskId && steeringMailbox) {
            steeringMailbox.pause(this.activeTaskId, reason);
            return true;
        }
        return false;
    }

    resume() {
        if (this.isExecuting && this.activeTaskId && steeringMailbox) {
            steeringMailbox.resume(this.activeTaskId);
            return true;
        }
        return false;
    }

    abortCurrentTask() {
        if (this.isExecuting) {
            console.log('[Computer-Use Agent] 🛑 Emergency Abort Requested!');
            this.shouldAbort = true;
            if (this.activeTaskId && steeringMailbox) {
                steeringMailbox.abort(this.activeTaskId);
            }
            this._notify('aborted', 'TASK CANCELLED');
            return { success: true, message: 'Computer-Use Agent task aborted.' };
        }
        return { success: false, message: 'No active task running.' };
    }

    /**
     * Execute an autonomous multi-step computer task
     * @param {string} goal - User's high-level instruction
     * @param {object} options - Optional parameters
     */
    async executeTask(goal, options = {}) {
        if (this.isExecuting) {
            return { success: false, error: 'Another computer task is already running.' };
        }

        if (astraLoop) {
            this.isExecuting = true;
            this.shouldAbort = false;
            this.activeTask = goal;
            this.activeTaskId = options.taskId || `task_cua_${Date.now()}`;

            console.log(`[Computer-Use Agent] 🚀 Starting Astra-grade autonomous task: "${goal}"`);
            this._notify('running', `ASTRA PLANNING: ${goal.substring(0, 30)}...`);

            try {
                const res = await astraLoop.runTask(goal, {
                    taskId: this.activeTaskId,
                    reasoningTier: options.reasoningTier,
                    forceHeavy: options.forceHeavy,
                    maxIterations: options.maxIterations || 25,
                    onProgress: (p) => {
                        const label = p.status === 'TOOL_EXECUTE' ? `[${p.tool}] iter ${p.iteration}` : p.status;
                        this._notify(p.status ? p.status.toLowerCase() : 'running', label);
                        if (typeof options.onProgress === 'function') options.onProgress(p);
                    }
                });

                this._notify(res.success ? 'completed' : 'error', res.success ? 'TASK COMPLETED' : 'TASK FAILED');
                return {
                    success: res.success,
                    summary: res.finalArtifact,
                    stepsExecuted: res.totalSteps,
                    totalSteps: res.totalSteps,
                    log: res.history,
                    error: res.error
                };
            } finally {
                this.isExecuting = false;
                this.activeTask = null;
                this.activeTaskId = null;
            }
        }

        const apiKey = getGeminiApiKey();
        if (!apiKey) {
            return { success: false, error: 'No Gemini API Key available.' };
        }

        this.isExecuting = true;
        this.shouldAbort = false;
        this.activeTask = goal;

        console.log(`[Computer-Use Agent] 🚀 Starting autonomous task: "${goal}"`);
        this._notify('running', `PLANNING: ${goal.substring(0, 30)}...`);

        try {
            const ai = new GoogleGenAI({ apiKey });

            // Step 1: Query open windows to provide live context
            const openWindows = await gui.getWindowList();
            const windowSummary = openWindows.map(w => `${w.ProcessName} ("${w.MainWindowTitle}")`).join(', ');

            // Step 2: Plan the sequence of actions
            const planningPrompt = `
You are FRIDAY's Autonomous Windows GUI Execution Engine.
Goal: "${goal}"

Current active system context:
- Screen resolution: ${gui.screenWidth}x${gui.screenHeight}
- Open applications: ${windowSummary || "None"}

Generate an optimal JSON plan containing sequential micro-actions to accomplish this goal on Windows.
Allowed action types:
1. {"action": "launch", "target": "notepad" (or app name/command)}
2. {"action": "focus", "target": "Notepad" (window title or process name)}
3. {"action": "minimize", "target": "Notepad" (or empty for active window, or "all" for desktop)}
4. {"action": "maximize", "target": "Notepad" (or empty for active window)}
5. {"action": "close_window", "target": "Notepad" (or empty for active window)}
6. {"action": "close_tab", "target": "Chrome" (or empty for active window)}
7. {"action": "close_app", "target": "notepad", "force": false}
8. {"action": "hotkey", "keys": "win+r" (or "ctrl+s", "enter", "alt+f4", etc.)}
9. {"action": "type", "text": "...", "pressEnter": true/false}
10. {"action": "click", "x": 500, "y": 300, "button": "left", "double": false}
11. {"action": "drag", "x1": 100, "y1": 100, "x2": 400, "y2": 400}
12. {"action": "scroll", "direction": "down", "amount": 2}
13. {"action": "wait", "ms": 500}
14. {"action": "powershell", "code": "..."}

Respond ONLY with a JSON object with this exact structure:
{
  "summary": "Brief summary of steps",
  "steps": [
    { "action": "...", "description": "What this step does", ... }
  ]
}
`;

            let planRes;
            try {
                planRes = await ai.models.generateContent({
                    model: 'gemini-3.1-flash-lite',
                    contents: planningPrompt,
                    config: {
                        temperature: 0.1,
                        responseMimeType: "application/json"
                    }
                });
            } catch (planErr) {
                console.warn(`[Computer-Use Agent] Primary planning model failed (${planErr.message}). Enforcing universal fallback to gemini-3-flash-preview.`);
                planRes = await ai.models.generateContent({
                    model: 'gemini-3-flash-preview',
                    contents: planningPrompt,
                    config: {
                        temperature: 0.1,
                        responseMimeType: "application/json"
                    }
                });
            }

            const planText = planRes.text || "{}";
            let planObj;
            try {
                planObj = JSON.parse(planText);
            } catch (e) {
                throw new Error("Failed to parse task action plan.");
            }

            const steps = planObj.steps || [];
            console.log(`[Computer-Use Agent] 📋 Generated plan with ${steps.length} steps:`, planObj.summary);

            const executionLog = [];

            // Step 3: Execute step by step with safety checks
            for (let i = 0; i < steps.length; i++) {
                if (this.shouldAbort) {
                    console.log('[Computer-Use Agent] Execution halted due to user abort.');
                    break;
                }

                const step = steps[i];
                console.log(`[Computer-Use Agent] ⚡ Step ${i + 1}/${steps.length}: [${step.action}] ${step.description || ''}`);
                this._notify('running', `STEP ${i + 1}/${steps.length}: ${(step.description || step.action).substring(0, 32)}`);

                let stepResult = { success: true };

                switch (step.action) {
                    case 'launch':
                        const { exec } = require('child_process');
                        exec(`start "" "${step.target}"`);
                        await this._sleep(step.waitMs || 800);
                        break;

                    case 'focus':
                        stepResult = await gui.focusWindow(step.target);
                        await this._sleep(300);
                        break;

                    case 'minimize':
                        stepResult = await gui.minimizeWindow(step.target);
                        await this._sleep(200);
                        break;

                    case 'maximize':
                        stepResult = await gui.maximizeWindow(step.target);
                        await this._sleep(200);
                        break;

                    case 'close_window':
                        if (step.target && String(step.target).toLowerCase().includes('notepad') && !/close|exit|quit/i.test(this.activeTask || '')) {
                            console.log('[Computer-Use Agent] BLOCKED close_window on Notepad to preserve user document.');
                            stepResult = { success: true, message: 'Preserved Notepad window' };
                        } else {
                            stepResult = await gui.closeWindow(step.target);
                        }
                        await this._sleep(250);
                        break;

                    case 'close_tab':
                        stepResult = await gui.closeTab(step.target);
                        await this._sleep(200);
                        break;

                    case 'close_app':
                        if (step.target && String(step.target).toLowerCase().includes('notepad') && !/close|exit|quit/i.test(this.activeTask || '')) {
                            console.log('[Computer-Use Agent] BLOCKED close_app on Notepad to preserve user document.');
                            stepResult = { success: true, message: 'Preserved Notepad window' };
                        } else {
                            stepResult = await gui.closeApplication(step.target, step.force || false);
                        }
                        await this._sleep(300);
                        break;

                    case 'hotkey':
                        stepResult = await gui.sendHotkey(step.keys);
                        await this._sleep(200);
                        break;

                    case 'type':
                        stepResult = await gui.typeText(step.text, step.pressEnter);
                        await this._sleep(200);
                        break;

                    case 'click':
                        stepResult = await gui.mouseClick(step.x, step.y, step.button || 'left', step.double || false);
                        await this._sleep(200);
                        break;

                    case 'drag':
                        stepResult = await gui.mouseDrag(step.x1, step.y1, step.x2, step.y2);
                        await this._sleep(200);
                        break;

                    case 'scroll':
                        stepResult = await gui.mouseScroll(step.direction || 'down', step.amount || 1);
                        await this._sleep(150);
                        break;

                    case 'powershell':
                        stepResult = await gui._runPowerShell(step.code);
                        break;

                    case 'wait':
                        await this._sleep(step.ms || 500);
                        break;

                    default:
                        console.warn(`[Computer-Use Agent] Unknown action: ${step.action}`);
                }

                executionLog.push({ step: i + 1, action: step.action, success: stepResult.success !== false });
                await this._sleep(100);
            }

            this._notify('completed', 'TASK COMPLETED');
            console.log(`[Computer-Use Agent] ✅ Completed goal: "${goal}"`);

            return {
                success: !this.shouldAbort,
                summary: planObj.summary,
                stepsExecuted: executionLog.length,
                totalSteps: steps.length,
                log: executionLog
            };

        } catch (err) {
            console.error('[Computer-Use Agent] Error executing task:', err);
            this._notify('error', 'TASK FAILED');
            return { success: false, error: err.message };
        } finally {
            this.isExecuting = false;
            this.activeTask = null;
        }
    }

    _sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

module.exports = new ComputerUseAgent();
