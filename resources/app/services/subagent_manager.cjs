const { GoogleGenAI, Type } = require('@google/genai');
const { randomUUID: uuidv4 } = require('crypto');

function getAllGeminiApiKeys() {
    const fs = require('fs');
    const path = require('path');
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

let subAgentKeyIndex = 0;
function getGeminiApiKey() {
    const keys = getAllGeminiApiKeys();
    if (keys.length === 0) return process.env.GEMINI_API_KEY;
    subAgentKeyIndex = (subAgentKeyIndex + 1) % keys.length;
    return keys[subAgentKeyIndex];
}

class SubAgentManager {
    constructor() {
        this.activeAgents = new Map();
    }

    async spawnSubAgent(name, goal, context, tools = []) {
        const agentId = uuidv4();
        const apiKey = getGeminiApiKey();
        if (!apiKey) {
            return { success: false, error: "No Gemini API Key available for subagent." };
        }

        const agentRecord = {
            id: agentId,
            name,
            goal,
            status: 'running',
            startedAt: new Date().toISOString(),
            result: null
        };
        this.activeAgents.set(agentId, agentRecord);

        // Run asynchronously
        this.executeSubAgent(agentRecord, context, apiKey);

        return { success: true, agentId, message: `Sub-agent ${name} started.` };
    }

    async executeSubAgent(agentRecord, context, apiKey) {
        const ai = new GoogleGenAI({ apiKey });
        const systemInstruction = `You are a specialized sub-agent named ${agentRecord.name}. 
Your goal is: ${agentRecord.goal}
Context provided: ${context}
Please analyze this and provide a comprehensive synthesis or result.`;

        try {
            let response;
            try {
                response = await ai.models.generateContent({
                    model: 'gemini-3.1-flash-lite',
                    contents: systemInstruction,
                    config: {
                        temperature: 0.2
                    }
                });
            } catch (mErr) {
                console.warn(`[SubAgentManager] Primary model failed (${mErr.message}). Enforcing universal fallback to gemini-3-flash-preview.`);
                response = await ai.models.generateContent({
                    model: 'gemini-3-flash-preview',
                    contents: systemInstruction,
                    config: {
                        temperature: 0.2
                    }
                });
            }

            agentRecord.status = 'completed';
            agentRecord.result = response.text || "No output generated.";
            agentRecord.completedAt = new Date().toISOString();
        } catch (e) {
            agentRecord.status = 'failed';
            agentRecord.result = e.message;
            agentRecord.completedAt = new Date().toISOString();
        }
    }

    async spawnParallelSubAgents(tasks) {
        const allKeys = getAllGeminiApiKeys();
        if (allKeys.length === 0) throw new Error("No Gemini API Key available.");

        // Distribute concurrent tasks across all 19 keys
        const startKeyIdx = subAgentKeyIndex;
        subAgentKeyIndex = (subAgentKeyIndex + tasks.length + 1) % allKeys.length;

        const promises = tasks.map(async (task, idx) => {
            const taskApiKey = allKeys[(startKeyIdx + idx) % allKeys.length];
            const ai = new GoogleGenAI({ apiKey: taskApiKey });
            const prompt = `You are a specialized sub-agent named ${task.name}. Your goal is: ${task.goal}\nContext: ${task.context}\nProvide a concise and accurate result.`;
            try {
                let res;
                try {
                    res = await ai.models.generateContent({
                        model: 'gemini-3.1-flash-lite',
                        contents: prompt,
                        config: { temperature: 0.2 }
                    });
                } catch (mErr) {
                    console.warn(`[SubAgentManager] Subagent model failed (${mErr.message}). Enforcing universal fallback to gemini-3-flash-preview.`);
                    res = await ai.models.generateContent({
                        model: 'gemini-3-flash-preview',
                        contents: prompt,
                        config: { temperature: 0.2 }
                    });
                }
                return { name: task.name, status: 'success', result: res.text };
            } catch (e) {
                return { name: task.name, status: 'failed', error: e.message };
            }
        });

        const results = await Promise.all(promises);
        
        // Aggregate on a separate key
        const aggApiKey = allKeys[(startKeyIdx + tasks.length) % allKeys.length];
        const synthesisPrompt = `You are the aggregator agent. You spawned multiple parallel subagents to solve a problem.
Here are their results:
${JSON.stringify(results, null, 2)}
Please synthesize these results into a single cohesive final answer.`;

        const ai = new GoogleGenAI({ apiKey: aggApiKey });
        let finalRes;
        try {
            finalRes = await ai.models.generateContent({
                model: 'gemini-3.1-flash-lite',
                contents: synthesisPrompt
            });
        } catch (aggErr) {
            console.warn(`[SubAgentManager] Aggregator model failed (${aggErr.message}). Enforcing universal fallback to gemini-3-flash-preview.`);
            finalRes = await ai.models.generateContent({
                model: 'gemini-3-flash-preview',
                contents: synthesisPrompt
            });
        }

        return { success: true, synthesis: finalRes.text, rawResults: results };
    }

    getSubAgentStatus(id) {
        const record = this.activeAgents.get(id);
        if (!record) return { success: false, error: 'Subagent not found' };
        return { success: true, data: record };
    }

    listSubAgents() {
        return Array.from(this.activeAgents.values());
    }
}

module.exports = new SubAgentManager();
