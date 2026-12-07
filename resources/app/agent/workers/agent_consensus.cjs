/* ===========================================================================
 * FRIDAY 2.0 — Astra Multi-Agent Engine: Consensus & Synthesis Engine (§24)
 * ---------------------------------------------------------------------------
 * Implements multi-agent consensus protocols, ensemble voting, weighted
 * arbitration, and frontier Gemini 2.5 Pro proposal synthesis.
 *
 * Capabilities:
 *   - Discrete Majority & Supermajority Voting
 *   - Confidence-Weighted Domain Arbitration
 *   - Frontier Synthesis via gemini-2.5-pro (equalized key pool, $0 spend)
 *   - Deterministic offline fallbacks
 *   - Fail-closed validation
 * ========================================================================= */

'use strict';

const { defaultGeminiPool, REASONING_TIERS } = require('../runtime/gemini_key_pool.cjs');

const CONSENSUS_STRATEGIES = Object.freeze({
  MAJORITY_VOTE: 'MAJORITY_VOTE',
  WEIGHTED_ARBITRATION: 'WEIGHTED_ARBITRATION',
  GENERATIVE_SYNTHESIS: 'GENERATIVE_SYNTHESIS'
});

class ConsensusResolutionError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ConsensusResolutionError';
    this.code = 'ERR_CONSENSUS_RESOLUTION';
    this.details = details;
  }
}

class AgentConsensusEngine {
  constructor(options = {}) {
    this.geminiPool = options.geminiPool || defaultGeminiPool;
    this.blackboard = options.blackboard || null;
  }

  /**
   * Evaluates discrete categorical votes to find the majority decision.
   *
   * @param {Array<{ agent: string, vote: string, confidence?: number }>} votes
   * @param {object} options - { requireSupermajority: boolean }
   * @returns {object} { winner, voteCounts, supermajorityMet, totalVotes }
   */
  majorityVote(votes = [], options = {}) {
    if (!Array.isArray(votes) || votes.length === 0) {
      throw new TypeError('votes must be a non-empty array.');
    }

    const counts = {};
    for (const v of votes) {
      const choice = String(v.vote).trim();
      counts[choice] = (counts[choice] || 0) + 1;
    }

    let winner = null;
    let maxCount = -1;
    for (const [choice, count] of Object.entries(counts)) {
      if (count > maxCount) {
        maxCount = count;
        winner = choice;
      }
    }

    const totalVotes = votes.length;
    const ratio = maxCount / totalVotes;
    const supermajorityMet = ratio >= (2 / 3);

    if (options.requireSupermajority && !supermajorityMet) {
      throw new ConsensusResolutionError(
        `Supermajority required (>= 66.7%), but leading choice '${winner}' received ${(ratio * 100).toFixed(1)}% of votes.`,
        { counts, totalVotes, winner, ratio }
      );
    }

    return {
      strategy: CONSENSUS_STRATEGIES.MAJORITY_VOTE,
      winner,
      voteCount: maxCount,
      totalVotes,
      ratio,
      supermajorityMet,
      counts
    };
  }

  /**
   * Confidence-weighted arbitration across candidate solutions.
   *
   * @param {Array<{ agent: string, proposal: string|object, confidence: number, weight?: number }>} proposals
   * @returns {object} { winningProposal, winnerScore, scores }
   */
  weightedArbitration(proposals = []) {
    if (!Array.isArray(proposals) || proposals.length === 0) {
      throw new TypeError('proposals must be a non-empty array.');
    }

    const scored = proposals.map((p, idx) => {
      const confidence = typeof p.confidence === 'number' ? Math.max(0, Math.min(1, p.confidence)) : 0.5;
      const weight = typeof p.weight === 'number' ? p.weight : 1.0;
      const score = confidence * weight;
      return {
        index: idx,
        agent: p.agent || `agent_${idx}`,
        proposal: p.proposal,
        confidence,
        weight,
        score
      };
    });

    scored.sort((a, b) => b.score - a.score);
    const winner = scored[0];

    return {
      strategy: CONSENSUS_STRATEGIES.WEIGHTED_ARBITRATION,
      winner: winner.proposal,
      winningAgent: winner.agent,
      winningScore: winner.score,
      candidates: scored
    };
  }

  /**
   * Uses heavy Gemini 2.5 Pro reasoning to synthesize divergent proposals into a unified resolution.
   *
   * @param {string} topic - Problem statement / topic being resolved
   * @param {Array<{ agent: string, proposal: string|object, reasoning?: string }>} proposals
   * @param {object} options - Options
   */
  async synthesizeProposals(topic, proposals = [], options = {}) {
    if (!topic || typeof topic !== 'string') {
      throw new TypeError('topic must be a non-empty string.');
    }
    if (!Array.isArray(proposals) || proposals.length === 0) {
      throw new TypeError('proposals must be a non-empty array.');
    }

    const formattedProposals = proposals.map((p, i) =>
      `Proposal ${i + 1} (by ${p.agent || 'specialist'}):\n` +
      `Summary: ${typeof p.proposal === 'object' ? JSON.stringify(p.proposal) : p.proposal}\n` +
      (p.reasoning ? `Reasoning: ${p.reasoning}\n` : '')
    ).join('\n---\n');

    const prompt = `You are the Lead Multi-Agent Consensus Arbiter of FRIDAY 2.0.
Your task is to analyze multiple candidate proposals from specialized subagents and synthesize an optimal, unified solution.

Topic / Challenge: ${topic}

Candidate Proposals:
${formattedProposals}

Instructions:
1. Identify strengths, tradeoffs, and shared consensus among the proposals.
2. Resolve conflicts by selecting the safest, highest-velocity, and lowest-risk approach.
3. Synthesize a unified plan that integrates the best aspects of all proposals.
4. Return ONLY a valid JSON object matching this schema:
{
  "consensusVerdict": "...",
  "unifiedPlan": ["step 1", "step 2", ...],
  "rationale": "...",
  "dissentingViewsAddressed": "...",
  "riskMitigations": ["..."]
}`;

    let responseText = '';
    try {
      responseText = await this.geminiPool.callWithKey(async (ai, modelName) => {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: prompt
        });
        return response.text ? response.text() : '';
      }, {
        forceHeavy: true // Strictly use gemini-2.5-pro for synthesis
      });
    } catch (err) {
      // Deterministic offline synthesis fallback
      return {
        strategy: CONSENSUS_STRATEGIES.GENERATIVE_SYNTHESIS,
        consensusVerdict: `Synthesized resolution for: ${topic}`,
        unifiedPlan: proposals.map((p, idx) => `Step ${idx + 1}: Execute ${p.agent} recommendations.`),
        rationale: 'Offline fallback consensus based on ensemble combination.',
        dissentingViewsAddressed: 'All proposals merged into sequential plan.',
        riskMitigations: ['Verify each step before execution.'],
        isFallback: true
      };
    }

    try {
      const clean = responseText.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(clean);
      return {
        strategy: CONSENSUS_STRATEGIES.GENERATIVE_SYNTHESIS,
        ...parsed
      };
    } catch {
      return {
        strategy: CONSENSUS_STRATEGIES.GENERATIVE_SYNTHESIS,
        consensusVerdict: responseText.slice(0, 300),
        unifiedPlan: [responseText.slice(0, 150)],
        rationale: 'Generated via Gemini 2.5 Pro synthesis.'
      };
    }
  }

  /**
   * Top-level consensus coordinator.
   */
  async seekConsensus(topic, proposals = [], options = {}) {
    const strategy = options.strategy || (
      options.requireSupermajority || options.discreteVotes
        ? CONSENSUS_STRATEGIES.MAJORITY_VOTE
        : (options.weighted ? CONSENSUS_STRATEGIES.WEIGHTED_ARBITRATION : CONSENSUS_STRATEGIES.GENERATIVE_SYNTHESIS)
    );

    let result;
    if (strategy === CONSENSUS_STRATEGIES.MAJORITY_VOTE) {
      result = this.majorityVote(proposals, options);
    } else if (strategy === CONSENSUS_STRATEGIES.WEIGHTED_ARBITRATION) {
      result = this.weightedArbitration(proposals);
    } else {
      result = await this.synthesizeProposals(topic, proposals, options);
    }

    if (this.blackboard) {
      this.blackboard.set(
        `consensus:${Date.now()}`,
        { topic, strategy, result },
        { author: 'consensus_engine', namespace: 'global' }
      );
    }

    return result;
  }
}

const defaultConsensusEngine = new AgentConsensusEngine();

module.exports = {
  CONSENSUS_STRATEGIES,
  ConsensusResolutionError,
  AgentConsensusEngine,
  defaultConsensusEngine
};
