import { Router, type IRouter, type Request } from "express";
import { and, desc, eq } from "drizzle-orm";
import { db, advisoriesTable, chatMessagesTable, feedbackTable, profilesTable } from "@workspace/db";
import {
  CreateCropRecommendationBody,
  CreateFertilizerBody,
  CreateGovernmentSchemesBody,
  CreateIrrigationBody,
  CreateMarketTimingBody,
  CreatePestDiagnosisBody,
  CreateSoilHealthBody,
  GetAdvisoryParams,
  ListAdvisoriesQueryParams,
  SendChatBody,
  SubmitFeedbackBody,
  UpdateProfileBody,
  GetProfileResponse,
  UpdateProfileResponse,
  GetDashboardResponse,
  ListAdvisoriesResponse,
  GetAdvisoryResponse,
  CreateCropRecommendationResponse,
  CreateSoilHealthResponse,
  CreatePestDiagnosisResponse,
  CreateIrrigationResponse,
  CreateFertilizerResponse,
  CreateMarketTimingResponse,
  CreateGovernmentSchemesResponse,
  SubmitFeedbackResponse,
  GetChatResponse,
  SendChatResponse,
} from "@workspace/api-zod";
import { logger } from "../lib/logger";
import { generateAdvisoryResult, generateChatReply } from "../lib/gemini";

const router: IRouter = Router();
const defaultUser = "demo-farmer";

function userId(req: Request): string {
  const header = req.header("x-user-id");
  return header?.trim() || defaultUser;
}

const nowIso = () => new Date().toISOString();

type AdvisoryResult = Record<string, unknown>;

function profileView(profile: typeof profilesTable.$inferSelect) {
  const completionFields = [
    profile.fullName,
    profile.state,
    profile.district,
    profile.soilType,
    profile.landSizeAcres,
    profile.preferredLanguage,
  ];
  const completion = Math.round((completionFields.filter(Boolean).length / completionFields.length) * 100);
  return {
    id: profile.id,
    fullName: profile.fullName,
    phone: profile.phone,
    state: profile.state,
    district: profile.district,
    village: profile.village,
    soilType: profile.soilType,
    landSizeAcres: Number(profile.landSizeAcres),
    preferredLanguage: profile.preferredLanguage,
    completion,
  };
}

async function ensureProfile(id: string) {
  const [existing] = await db.select().from(profilesTable).where(eq(profilesTable.id, id)).limit(1);
  if (existing) return existing;
  const [created] = await db.insert(profilesTable).values({
    id,
    fullName: "Ravi Kumar",
    state: "Telangana",
    district: "Warangal",
    village: "Kothapally",
    soilType: "black",
    landSizeAcres: "4.5",
    preferredLanguage: "en",
  }).returning();
  return created;
}

function advisoryTitle(category: string): string {
  const titles: Record<string, string> = {
    crop_recommendation: "Crop recommendation",
    soil_health: "Soil health plan",
    pest_disease_diagnosis: "Pest & disease check",
    irrigation: "Irrigation plan",
    fertilizer: "Fertilizer plan",
    market_timing: "Market timing",
    government_schemes: "Government schemes",
  };
  return titles[category] ?? "Farm advisory";
}

function makeResult(category: string, input: Record<string, unknown>): { summary: string; result: AdvisoryResult } {
  if (category === "crop_recommendation") {
    const season = String(input.season);
    const crops = season === "rabi"
      ? [["Chickpea", 91, "Performs well in black soil with moderate water."], ["Safflower", 84, "Tolerates a drier finish and suits a lower irrigation plan."], ["Wheat", 78, "A good option where assured irrigation is available."]]
      : [["Cotton", 89, "A strong fit for black soil and the warm growing window."], ["Red gram", 86, "Adds a resilient pulse option with a longer harvest window."], ["Maize", 80, "Works well when water is reliable and early weed control is planned."]];
    const recommendations = crops.map(([crop_name, suitability_score, rationale]) => ({
      crop_name,
      suitability_score,
      rationale,
      expected_yield_range: crop_name === "Cotton" ? "7–10 quintals / acre" : "5–9 quintals / acre",
      top_risk_factor: "Watch rainfall timing and keep a simple weekly pest check.",
    }));
    return {
      summary: `${recommendations[0].crop_name} looks like the strongest fit for this season and field conditions.`,
      result: {
        recommendations,
        general_notes: "Use this as a starting point and confirm seed availability and local extension guidance before planting.",
      },
    };
  }
  if (category === "soil_health") {
    return {
      summary: "Your soil plan prioritizes organic matter first, then measured nutrients.",
      result: {
        soil_reading: "The available information suggests building soil structure before increasing fertilizer.",
        amendments: ["Add well-decomposed farmyard manure or compost before the next sowing.", "Keep crop residue on the field where practical to reduce moisture loss.", "A soil test will make the pH and NPK plan more precise."],
        fertilizer_schedule: [{ stage: "Before sowing", instructions: "Apply compost evenly and incorporate it into the topsoil." }, { stage: "Early growth", instructions: "Use a measured nitrogen application only after checking crop colour and growth." }],
        watch_for: "Hard-setting soil after irrigation or pale new leaves.",
      },
    };
  }
  if (category === "pest_disease_diagnosis") {
    return {
      summary: "The photo flow is ready for a field check; use the result as a likely diagnosis, not a lab confirmation.",
      result: {
        is_diagnosable: Boolean(input.imageName),
        diagnosis: {
          condition_name: "Possible sucking-pest stress",
          confidence_level: "medium",
          description: "Leaf curling, stippling, or sticky residue can be consistent with a sucking pest. A closer photo of the underside of the leaf will improve confidence.",
          organic_treatment: ["Remove heavily affected leaves where practical.", "Use a neem-based product according to its label and spray in cooler hours.", "Encourage beneficial insects by avoiding unnecessary broad-spectrum sprays."],
          chemical_treatment: ["Ask a local agriculture officer to confirm the pest before using a registered product.", "Follow the label, pre-harvest interval, and protective equipment guidance exactly."],
          prevention_tips: ["Inspect the underside of leaves twice a week.", "Avoid excess nitrogen, which can make tender growth more attractive to pests."],
        },
        clarification_needed: input.imageName ? "" : "Add a well-lit close photo showing both sides of the affected leaf.",
      },
    };
  }
  if (category === "irrigation") {
    return {
      summary: "A steady, early-morning irrigation rhythm will help protect roots and reduce water loss.",
      result: {
        frequency: "Check the top 5–7 cm of soil before irrigating; adjust after rainfall.",
        volume_guidance: "Prefer a slow, deep watering that reaches the root zone instead of frequent surface splashes.",
        schedule: [{ stage: "Vegetative", instructions: "Water when the root zone begins to dry; keep the interval shorter on sandy patches." }, { stage: "Flowering", instructions: "Avoid moisture stress during flowering and keep drainage open after heavy rain." }],
        weather_risks: ["Pause irrigation before forecast rain.", "Watch for standing water after storms, especially in heavier soil."],
      },
    };
  }
  if (category === "fertilizer") {
    return {
      summary: "Use split applications so the crop receives nutrients when it can use them.",
      result: {
        npk_plan: { nitrogen_kg_per_acre: 32, phosphorus_kg_per_acre: 16, potassium_kg_per_acre: 16 },
        application_timeline: [{ stage: "Basal", instructions: "Apply the phosphorus and potassium portion near the seed line without touching seed directly." }, { stage: "Active growth", instructions: "Split nitrogen into two light applications and irrigate after application." }, { stage: "Flowering", instructions: "Review crop colour and soil test guidance before any additional dose." }],
        additional_notes: "These are general starting quantities, not a replacement for a soil test or local crop recommendation.",
      },
    };
  }
  if (category === "market_timing") {
    return {
      summary: "Monitor before selling: compare two nearby mandis and avoid rushing the full harvest to one buyer.",
      result: {
        recommendation: "monitor",
        reasoning: "A staggered sale can reduce the risk of accepting one day's low offer, while storage and quality need to be considered.",
        general_price_trend_note: "Prices can move quickly with arrivals, quality, and local demand. Treat this as general guidance, not a live quote.",
        suggested_next_check_in_days: 3,
      },
    };
  }
  return {
    summary: "You may be eligible for schemes that support small and marginal farmers; verify current rules locally.",
    result: {
      schemes: [
        { scheme_name: "PM-KISAN", eligibility_summary: "Income-support eligibility depends on land records and current government rules.", benefit_summary: "Periodic income support may be available to eligible farmer families.", next_step: "Check your land record and ask the local agriculture office or official portal to confirm status." },
        { scheme_name: "State agriculture support programs", eligibility_summary: "States often provide seasonal input or equipment assistance with category-specific criteria.", benefit_summary: "Support may include seed, equipment, irrigation, or soil-health services.", next_step: "Visit the nearest agriculture extension office before the seasonal application deadline." },
      ],
      disclaimer: "This is an informational summary, not an official eligibility decision. Confirm every detail with the local agriculture office before acting.",
    },
  };
}

function toAdvisory(record: typeof advisoriesTable.$inferSelect, feedback?: typeof feedbackTable.$inferSelect) {
  return {
    id: record.id,
    category: record.category,
    title: record.title,
    summary: record.summary,
    status: record.status as "completed" | "pending" | "failed",
    createdAt: record.createdAt.toISOString(),
    result: record.result,
    input: record.input,
    feedback: feedback?.rating ?? null,
  };
}

async function createAdvisory(req: Request, category: string, input: Record<string, unknown>) {
  const generated = await generateAdvisoryResult(category, input, makeResult(category, input));
  const { summary, result } = generated;
  const [created] = await db.insert(advisoriesTable).values({
    userId: userId(req),
    category,
    title: advisoryTitle(category),
    summary,
    input,
    result,
  }).returning();
  return toAdvisory(created);
}

router.get("/profile", async (req, res): Promise<void> => {
  const profile = await ensureProfile(userId(req));
  res.json(GetProfileResponse.parse(profileView(profile)));
});

router.put("/profile", async (req, res): Promise<void> => {
  const parsed = UpdateProfileBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  await ensureProfile(userId(req));
  const [updated] = await db.update(profilesTable).set({
    ...parsed.data,
    landSizeAcres: String(parsed.data.landSizeAcres),
    updatedAt: new Date(),
  }).where(eq(profilesTable.id, userId(req))).returning();
  res.json(UpdateProfileResponse.parse(profileView(updated)));
});

router.get("/dashboard", async (req, res): Promise<void> => {
  const profile = await ensureProfile(userId(req));
  const records = await db.select().from(advisoriesTable).where(eq(advisoriesTable.userId, userId(req))).orderBy(desc(advisoriesTable.createdAt));
  const recentActivity = records.slice(0, 4).map((record) => ({
    id: record.id,
    category: record.category,
    title: record.title,
    summary: record.summary,
    createdAt: record.createdAt.toISOString(),
  }));
  res.json(GetDashboardResponse.parse({
    profile: profileView(profile),
    totalAdvisories: records.length,
    thisSeasonCount: records.length,
    confidence: records.length ? 88 : 92,
    recentActivity,
  }));
});

router.get("/advisories", async (req, res): Promise<void> => {
  const parsed = ListAdvisoriesQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { category, search, limit = 20 } = parsed.data;
  let records = await db.select().from(advisoriesTable).where(eq(advisoriesTable.userId, userId(req))).orderBy(desc(advisoriesTable.createdAt));
  if (category) records = records.filter((record) => record.category === category);
  if (search) {
    const q = search.toLowerCase();
    records = records.filter((record) => `${record.title} ${record.summary} ${record.category}`.toLowerCase().includes(q));
  }
  const feedback = await db.select().from(feedbackTable).where(eq(feedbackTable.userId, userId(req)));
  const feedbackByAdvisory = new Map(feedback.map((item) => [item.advisoryId, item]));
  res.json(ListAdvisoriesResponse.parse(records.slice(0, limit).map((record) => toAdvisory(record, feedbackByAdvisory.get(record.id)))));
});

router.get("/advisories/:id", async (req, res): Promise<void> => {
  const parsed = GetAdvisoryParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [record] = await db.select().from(advisoriesTable).where(and(eq(advisoriesTable.id, parsed.data.id), eq(advisoriesTable.userId, userId(req)))).limit(1);
  if (!record) {
    res.status(404).json({ error: "Advisory not found" });
    return;
  }
  const [feedback] = await db.select().from(feedbackTable).where(and(eq(feedbackTable.advisoryId, record.id), eq(feedbackTable.userId, userId(req)))).limit(1);
  res.json(GetAdvisoryResponse.parse(toAdvisory(record, feedback)));
});

const bodyRoutes: Array<[string, string, (value: unknown) => { success: boolean; data?: Record<string, unknown>; error?: { message: string } }, (typeof CreateCropRecommendationResponse | typeof CreateSoilHealthResponse | typeof CreatePestDiagnosisResponse | typeof CreateIrrigationResponse | typeof CreateFertilizerResponse | typeof CreateMarketTimingResponse | typeof CreateGovernmentSchemesResponse)]> = [
  ["/advisories/crop-recommendation", "crop_recommendation", CreateCropRecommendationBody.safeParse, CreateCropRecommendationResponse],
  ["/advisories/soil-health", "soil_health", CreateSoilHealthBody.safeParse, CreateSoilHealthResponse],
  ["/advisories/pest-diagnosis", "pest_disease_diagnosis", CreatePestDiagnosisBody.safeParse, CreatePestDiagnosisResponse],
  ["/advisories/irrigation", "irrigation", CreateIrrigationBody.safeParse, CreateIrrigationResponse],
  ["/advisories/fertilizer", "fertilizer", CreateFertilizerBody.safeParse, CreateFertilizerResponse],
  ["/advisories/market-timing", "market_timing", CreateMarketTimingBody.safeParse, CreateMarketTimingResponse],
  ["/advisories/government-schemes", "government_schemes", CreateGovernmentSchemesBody.safeParse, CreateGovernmentSchemesResponse],
];

for (const [path, category, parseBody, parseResponse] of bodyRoutes) {
  router.post(path, async (req, res): Promise<void> => {
    const parsed = parseBody(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error?.message ?? "Invalid request" });
      return;
    }
    const advisory = await createAdvisory(req, category, parsed.data ?? {});
    res.status(201).json(parseResponse.parse(advisory));
  });
}

router.post("/feedback", async (req, res): Promise<void> => {
  const parsed = SubmitFeedbackBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [advisory] = await db.select().from(advisoriesTable).where(and(eq(advisoriesTable.id, parsed.data.advisoryId), eq(advisoriesTable.userId, userId(req)))).limit(1);
  if (!advisory) {
    res.status(404).json({ error: "Advisory not found" });
    return;
  }
  const [existing] = await db.select().from(feedbackTable).where(and(eq(feedbackTable.advisoryId, parsed.data.advisoryId), eq(feedbackTable.userId, userId(req)))).limit(1);
  const saved = existing
    ? (await db.update(feedbackTable).set({ rating: parsed.data.rating, comment: parsed.data.comment }).where(eq(feedbackTable.id, existing.id)).returning())[0]
    : (await db.insert(feedbackTable).values({ advisoryId: parsed.data.advisoryId, userId: userId(req), rating: parsed.data.rating, comment: parsed.data.comment }).returning())[0];
  res.json(SubmitFeedbackResponse.parse({ advisoryId: saved.advisoryId, rating: saved.rating, comment: saved.comment }));
});

router.get("/chat", async (req, res): Promise<void> => {
  const messages = await db.select().from(chatMessagesTable).where(eq(chatMessagesTable.userId, userId(req))).orderBy(chatMessagesTable.createdAt);
  res.json(GetChatResponse.parse(messages.map((message) => ({
    id: message.id,
    role: message.role as "user" | "assistant",
    content: message.content,
    createdAt: message.createdAt.toISOString(),
  }))));
});

router.post("/chat", async (req, res): Promise<void> => {
  const parsed = SendChatBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const content = parsed.data.message.trim();
  const [profile] = await db.select().from(profilesTable).where(eq(profilesTable.id, userId(req))).limit(1);
  const agricultureTerms = /(crop|soil|farm|farmer|seed|sow|irrigat|fertil|pest|disease|weather|rain|market|mandi|harvest|plant|yield|scheme|कृषि|फसल|मिट्टी|बीज)/i;
  const recent = await db.select().from(advisoriesTable).where(eq(advisoriesTable.userId, userId(req))).orderBy(desc(advisoriesTable.createdAt)).limit(3);
  const assistantContent = agricultureTerms.test(content)
    ? (await generateChatReply(content, profile ? profileView(profile) : undefined, recent.map((item) => ({ category: item.category, summary: item.summary, result: item.result }))) ??
      `For your ${profile?.soilType ?? "field"} soil in ${profile?.district ?? "your area"}, start with one small field check before taking action. Keep notes on moisture, crop stage, and any leaf changes. For a precise plan, ask me about your crop, growth stage, and water availability.`)
    : "I can help with crops, soil, irrigation, fertilizer, pests, weather impact on farming, markets, and agriculture schemes. Please ask me a farming-related question.";
  const [savedUser] = await db.insert(chatMessagesTable).values({ userId: userId(req), role: "user", content }).returning();
  const [savedAssistant] = await db.insert(chatMessagesTable).values({ userId: userId(req), role: "assistant", content: assistantContent }).returning();
  res.json(SendChatResponse.parse({
    userMessage: { id: savedUser.id, role: "user", content: savedUser.content, createdAt: savedUser.createdAt.toISOString() },
    assistantMessage: { id: savedAssistant.id, role: "assistant", content: savedAssistant.content, createdAt: savedAssistant.createdAt.toISOString() },
  }));
});

export default router;