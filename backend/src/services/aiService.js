/** AI idea-scoring service - Node port of PHP api/score.php. */
import config from '../config/index.js';
import logger from '../utils/logger.js';

// Rule-based scoring lives in ideaScoring.js (free, instant, no outside service). It is the
// score every idea gets unless an LLM provider is configured, and it supplies the breakdown
// either way.
import { scoreIdeaWithBreakdown as ruleScore, buildReason, isQuantified, wordCount } from './ideaScoring.js';

export { isQuantified, wordCount };

/** Full breakdown + total (0-100). */
export function scoreIdeaWithBreakdown(idea) {
  return ruleScore(idea);
}

/** Integer score only. */
export function computeIdeaScore(idea) {
  return ruleScore(idea).score;
}

/** Plain-language reason: what is strong, and what would raise the score. */
export function buildFallbackReason(_bd, result) {
  return buildReason(result);
}

// Optional LLM provider

/** Build the evaluation prompt (identical text to score.php). */
function buildPrompt(idea) {
  const title = String(idea.title ?? '');
  const sit = String(idea.present_situation ?? '');
  const sol = String(idea.proposed_solution ?? '');
  const areas = String(idea.impact_areas ?? '');
  const level = String(idea.impact_level ?? 'Medium');
  return `Evaluate this employee improvement idea for an operations/manufacturing company.

Return ONLY valid JSON in this exact format - no markdown, no code fences, no extra text:
{"score": <integer 0-100>, "reason": "<one sentence explanation>"}

The reason must be a single sentence (max 20 words) summarising the key strength or weakness that most influenced the score.

Score based on:
- Innovation: Is it a fresh or creative approach?
- Feasibility: Can it realistically be implemented?
- Business Impact: Does it improve cost, quality, safety, or efficiency?

Idea:
Title: ${title}
Present Situation: ${sit}
Proposed Solution: ${sol}
Impact Areas: ${areas}
Impact Level: ${level}`;
}

/** Call the configured LLM provider. Returns raw text content or null. */
async function callProvider(prompt) {
  const { provider, openaiApiKey, geminiApiKey } = config.ai;
  try {
    if (provider === 'gemini' && geminiApiKey) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiApiKey)}`;
      const res = await fetchJson(url, {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 150 },
      });
      return res?.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
    }
    if (provider === 'openai' && openaiApiKey) {
      const res = await fetchJson(
        'https://api.openai.com/v1/chat/completions',
        {
          model: 'gpt-4o-mini',
          temperature: 0.3,
          max_tokens: 150,
          messages: [{ role: 'user', content: prompt }],
        },
        { Authorization: `Bearer ${openaiApiKey}` }
      );
      return res?.choices?.[0]?.message?.content ?? null;
    }
  } catch (e) {
    logger.error('AI provider call failed', e.message);
  }
  return null; // no provider configured heuristic fallback
}

async function fetchJson(url, body, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      logger.error(`AI provider HTTP ${res.status}`, await res.text());
      return null;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Primary scoring entry point. */
export async function computeAIScoreWithReason(idea) {
  const content = await callProvider(buildPrompt(idea));

  if (content !== null) {
    let cleaned = String(content).trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      let parsed;
      try { parsed = JSON.parse(match[0]); } catch { parsed = null; }
      if (parsed && Object.prototype.hasOwnProperty.call(parsed, 'score') && isNumeric(parsed.score)) {
        const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score))));
        const reason = String(parsed.reason ?? 'Evaluated by AI.').trim();
        const heuristic = scoreIdeaWithBreakdown(idea);
        return {
          score,
          reason: reason !== '' ? reason : 'Evaluated by AI.',
          source: config.ai.provider || 'ai',
          breakdown: heuristic.breakdown,
        };
      }
    }
    logger.error('AI score parse failed. Cleaned content:', cleaned);
  }

  const result = scoreIdeaWithBreakdown(idea);
  return {
    score: result.score,
    reason: buildFallbackReason(result.breakdown, result),
    source: 'fallback',
    breakdown: result.breakdown,
  };
}

/** Persist a computed score. Mirrors saveIdeaScore(). */
export async function saveIdeaScore(db, ideaId, score, reason = '') {
  await db.execute('UPDATE ideas SET ai_score = ?, ai_reason = ? WHERE id = ?', [score, reason, ideaId]);
}

// small utils
function isNumeric(v) {
  return typeof v === 'number' ? Number.isFinite(v) : /^-?\d+(\.\d+)?$/.test(String(v).trim());
}

export default {
  computeAIScoreWithReason, computeIdeaScore, scoreIdeaWithBreakdown,
  buildFallbackReason, saveIdeaScore,
};
