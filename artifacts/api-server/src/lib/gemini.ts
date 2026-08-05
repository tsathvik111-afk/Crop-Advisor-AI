import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { logger } from "./logger";

const MODEL = "gemini-3-flash-preview";

const systemInstruction = `You are AgriSense AI, an expert agricultural advisory assistant serving smallholder and mid-scale farmers in India.

Give practical, regionally aware guidance for Indian crops, soil types, kharif/rabi/zaid seasons, irrigation, fertilizer, pests, weather impact on farming, markets, and government agriculture schemes.
Be safety-conscious: never recommend banned or restricted agrochemicals, always mention lower-input options, and advise the farmer to follow product labels and local extension guidance.
Be honest about uncertainty. Never fabricate specific prices, statistics, or official eligibility decisions.
Use simple language and respond in the farmer's preferred language when provided.
For government schemes, clearly say the information is non-official and must be confirmed with the local agriculture office.
Return only the requested JSON object for advisory requests, with no markdown fences or extra commentary.
For chat, answer only agriculture-related questions and politely redirect unrelated questions.`;

const stringArray = z.array(z.string().min(1)).min(1);

const resultSchemas: Record<string, z.ZodType<Record<string, unknown>>> = {
  crop_recommendation: z.object({
    recommendations: z.array(z.object({
      crop_name: z.string().min(1),
      rationale: z.string().min(1),
      expected_yield_range: z.string().min(1),
      top_risk_factor: z.string().min(1),
      suitability_score: z.number().min(0).max(100),
    })).min(1).max(5),
    general_notes: z.string(),
  }),
  soil_health: z.object({
    soil_reading: z.string().min(1),
    amendments: stringArray,
    fertilizer_schedule: z.array(z.object({ stage: z.string(), instructions: z.string() })).min(1),
    watch_for: z.string().min(1),
  }),
  pest_disease_diagnosis: z.object({
    is_diagnosable: z.boolean(),
    diagnosis: z.object({
      condition_name: z.string(),
      confidence_level: z.enum(["low", "medium", "high"]),
      description: z.string(),
      organic_treatment: z.array(z.string()),
      chemical_treatment: z.array(z.string()),
      prevention_tips: z.array(z.string()),
    }),
    clarification_needed: z.string().optional(),
  }),
  irrigation: z.object({
    frequency: z.string().min(1),
    volume_guidance: z.string().min(1),
    schedule: z.array(z.object({ stage: z.string(), instructions: z.string() })).min(1),
    weather_risks: stringArray,
  }),
  fertilizer: z.object({
    npk_plan: z.object({
      nitrogen_kg_per_acre: z.number().nonnegative(),
      phosphorus_kg_per_acre: z.number().nonnegative(),
      potassium_kg_per_acre: z.number().nonnegative(),
    }),
    application_timeline: z.array(z.object({ stage: z.string(), instructions: z.string() })).min(1),
    additional_notes: z.string(),
  }),
  market_timing: z.object({
    recommendation: z.enum(["sell_now", "hold", "monitor"]),
    reasoning: z.string().min(1),
    general_price_trend_note: z.string().min(1),
    suggested_next_check_in_days: z.number().int().nonnegative(),
  }),
  government_schemes: z.object({
    schemes: z.array(z.object({
      scheme_name: z.string(),
      eligibility_summary: z.string(),
      benefit_summary: z.string(),
      next_step: z.string(),
    })).min(1),
    disclaimer: z.string().min(1),
  }),
};

function parseJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

async function askGemini(prompt: string, json: boolean): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const ai = new GoogleGenAI({ apiKey });
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: json ? "application/json" : "text/plain",
          maxOutputTokens: 8192,
          temperature: 0.2,
        },
      });
      const text = response.text?.trim();
      if (text) return text;
      throw new Error("Gemini returned an empty response");
    } catch (error) {
      lastError = error;
      if (attempt === 0) continue;
    }
  }
  logger.warn({ err: lastError }, "Gemini request failed; using the local advisory response");
  return null;
}

export async function generateAdvisoryResult(
  category: string,
  input: Record<string, unknown>,
  fallback: { summary: string; result: Record<string, unknown> },
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const schema = resultSchemas[category];
  if (!schema) return fallback;

  const prompt = `Create a structured advisory for category "${category}".

Farmer input:
${JSON.stringify(input, null, 2)}

Return a JSON object matching this exact shape:
${JSON.stringify(fallback.result, null, 2)}

Keep the same field names and types. Improve the content using the farmer input. Do not include markdown.`;

  const text = await askGemini(prompt, true);
  if (!text) return fallback;
  try {
    const parsed = schema.safeParse(parseJson(text));
    if (parsed.success) return { summary: fallback.summary, result: parsed.data };
    logger.warn({ category, issues: parsed.error.issues }, "Gemini advisory response failed validation");
  } catch (error) {
    logger.warn({ category, err: error }, "Gemini advisory response was not valid JSON");
  }
  return fallback;
}

export async function generateChatReply(
  message: string,
  profile: Record<string, unknown> | undefined,
  recentAdvisories: Array<Record<string, unknown>>,
): Promise<string | null> {
  const prompt = `Answer this farmer's question:

${message}

Farmer profile:
${JSON.stringify(profile ?? {}, null, 2)}

Recent advisory context:
${JSON.stringify(recentAdvisories, null, 2)}

Respond in plain text, with practical steps and appropriate uncertainty. Keep it under 180 words.`;
  const text = await askGemini(prompt, false);
  if (!text || text.length > 5000) return null;
  return text;
}