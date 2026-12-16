import { auth } from "@/lib/auth";
import { getProfileForUser } from "@/lib/profile-service";
import { effectiveTimeZone } from "@/lib/time-zone";
import { requireOrganizationPermission, organizationErrorResponse } from "@/lib/organization-authorization";
import { getAIConfiguration } from "@/lib/ai/config";
import { chatFailureFor, streamFailureEvent } from "@/lib/ai/chat-failure";
import { checkAIRateLimit } from "@/lib/ai/rate-limit";
import { executeAITool, getAITools } from "@/lib/ai/tools";
import type { AIAgentContext } from "@/lib/ai/types";
import { displayNameFor } from "@/lib/user-identity";
import { aiChatRequestSchema } from "@/lib/ai/request-validation";
import { isRecordDraft } from "@/lib/ai/draft-model";
import { AI_STREAM_PING_MS, encodeStreamEvent, type AIStreamEvent } from "@/lib/ai/agent-events";
import { hasProductPermission } from "@/lib/product-authorization";
import { appendExchange, loadConversationForChat, ConversationError } from "@/lib/ai-conversation-service";
import { historyForContext } from "@/lib/ai-conversation-model";
import { runIntelligenceTurn } from "@/lib/intelligence-client";
import { AI_CONSENT_REQUIRED, hasAiConsent } from "@/lib/ai-consent-service";
import { privateJson } from "@/lib/private-api-response";
import { featureRefusal } from "@/lib/feature-access";
import { getProductConfig } from "@/lib/product-config";
import { michaelDailyRefusal } from "@/lib/plan-service";
import { isMichaelPaused, MICHAEL_PAUSED_MESSAGE } from "@/lib/admin/platform-settings";
import { isMichaelOverBudget, MICHAEL_BUDGET_MESSAGE, michaelRuntime } from "@/lib/ai-config";

function error(status: number, code: string, message: string, headers?: HeadersInit) {
  return Response.json({ error: message, code }, { status, headers });
}

export async function POST(request: Request) {
  let body: unknown;
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > 32_000) return error(413, "REQUEST_TOO_LARGE", "Shorten the conversation and try again.");
  try {
    const reader = request.body?.getReader();
    if (!reader) return error(400, "INVALID_JSON", "Send a valid JSON request.");
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32_000) { await reader.cancel(); return error(413, "REQUEST_TOO_LARGE", "Shorten the conversation and try again."); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    body = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch { return error(400, "INVALID_JSON", "Send a valid JSON request."); }
  const parsed = aiChatRequestSchema.safeParse(body);
  if (!parsed.success) return error(400, "INVALID_REQUEST", "Check your message and try again.");
  const input = parsed.data;

  let session;
  try { session = await auth.api.getSession({ headers: request.headers }); }
  catch { return error(401, "UNAUTHENTICATED", "Sign in to use Michael."); }
  if (!session) return error(401, "UNAUTHENTICATED", "Sign in to use Michael.");
  const productPermission = input.product === "lifestyle" ? "LIFESTYLE_OS_ACCESS" : "WORK_OS_ACCESS";
  if (!(await hasProductPermission(session.user.id, productPermission))) return error(403, "PRODUCT_ACCESS_REQUIRED", "You do not have access to this product.");

  // /api/ai serves both products, so the request gate (proxy.ts) cannot judge it by path.
  if (input.product === "lifestyle") {
    const refusal = await featureRefusal("michael", session.user.id);
    if (refusal) return error(503, "FEATURE_UNAVAILABLE", refusal);
  }

  let config;
  try { config = getAIConfiguration(); }
  catch (cause) {
    const code = cause instanceof Error ? cause.message : "AI_CONFIGURATION_ERROR";
    if (code === "AI_UNPAID_TIER_DISABLED") return error(503, "AI_PAID_TIER_REQUIRED", "AI is disabled in production unless the Gemini project is configured for paid-tier data handling.");
    if (code === "AI_LOCAL_PROVIDER_NOT_FOR_PRODUCTION") return error(503, "AI_LOCAL_PROVIDER_NOT_FOR_PRODUCTION", "The local model provider is for development only.");
    return error(503, "AI_CONFIGURATION_ERROR", "The AI service is not configured correctly.");
  }
  if (!config.enabled) return error(503, "AI_DISABLED", "The assistant is currently disabled.");
  if (await isMichaelPaused()) return error(503, "AI_DISABLED", MICHAEL_PAUSED_MESSAGE);
  // The published budget is LifestyleOS's; WorkOS turns are not counted against it.
  if (input.product === "lifestyle" && await isMichaelOverBudget()) return error(503, "AI_DISABLED", MICHAEL_BUDGET_MESSAGE);
  let consented;
  try { consented = await hasAiConsent(session.user.id, config.provider); }
  catch {
    console.error("[ai] AI consent could not be read.");
    return error(503, "AI_CONTEXT_UNAVAILABLE", "Michael is temporarily unavailable. Please try again.");
  }
  if (!consented) return error(403, AI_CONSENT_REQUIRED.code, AI_CONSENT_REQUIRED.message);
  if (config.dataTier === "unpaid" && !input.dataUseAcknowledged) return error(400, "DATA_USE_ACKNOWLEDGEMENT_REQUIRED", "Confirm that you understand this development conversation may be processed under Gemini's unpaid-tier data terms.");
  if (input.message.length > config.maxInputChars) return error(413, "MESSAGE_TOO_LARGE", "Shorten your message and try again.");
  // A named conversation's transcript comes from the database, never from the
  // caller: client-supplied history could otherwise forge what Michael "said".
  // History has its own budget (AI_HISTORY_MAX_CHARS), separate from the limit
  // on the new message, so one long reply cannot erase the conversation.
  let history: Array<{ role: "user" | "assistant"; content: string }>;
  if (input.conversationId) {
    try {
      const loaded = await loadConversationForChat(session.user.id, input.conversationId, input.product, input.organizationId, config.maxHistoryChars);
      history = loaded.history;
    } catch (cause) {
      if (cause instanceof ConversationError) return error(cause.status, cause.code, cause.message);
      return organizationErrorResponse(cause);
    }
  } else {
    history = historyForContext(input.history.map((entry) => ({ role: entry.role === "user" ? "USER" as const : "ASSISTANT" as const, content: entry.content.trim() })), config.maxHistoryChars);
  }
  const limit = checkAIRateLimit(session.user.id, Date.now(), (await getProductConfig()).michaelPerMinute);
  if (!limit.allowed) return error(429, "RATE_LIMITED", "Too many assistant requests. Wait a moment and try again.", { "Retry-After": String(limit.retryAfterSeconds) });

  let context: AIAgentContext;
  if (input.product === "lifestyle") {
    let profile;
    try { profile = await getProfileForUser(session.user.id); }
    catch {
      console.error("[ai] Personal context could not be loaded.");
      return error(503, "AI_CONTEXT_UNAVAILABLE", "Personal context is temporarily unavailable.");
    }
    if (!profile?.onboardingCompleted) return error(403, "LIFESTYLE_SETUP_REQUIRED", "Complete LifestyleOS setup before asking Michael about your personal information.");
    const spent = await michaelDailyRefusal(session.user.id, effectiveTimeZone(profile.timeZone));
    if (spent) return error(403, "PLAN_LIMIT_REACHED", spent);
    // The name only — never the email or anything else from the session.
    const name = displayNameFor({ preferredName: profile.preferredName, fullName: session.user.name });
    context = { product: "lifestyle", userId: session.user.id, timeZone: effectiveTimeZone(profile.timeZone), ...(name.source === "generic" ? {} : { displayName: name.name }) };
  } else {
    try {
      await requireOrganizationPermission(input.organizationId!, "organization.read");
    } catch (cause) { return organizationErrorResponse(cause); }
    context = { product: "work", userId: session.user.id, organizationId: input.organizationId! };
  }

  // One turn, shared by the JSON and SSE paths so streaming cannot drift from
  // non-streaming behaviour: same tools, same persistence, same payloads.
  const runTurn = async (onEvent?: (event: AIStreamEvent) => void) => {
    const runtime = context.product === "lifestyle" ? await michaelRuntime(context.userId) : null;
    // A tool switched off in the admin console is never offered, so the model cannot name it.
    const tools = (await getAITools(context)).filter((tool) => !runtime?.disabledTools.includes(tool.declaration.name));
    const messages = [...history, { role: "user" as const, content: input.message }];
    // Michael's turn runs in services/intelligence; every tool it names runs
    // here, in this request, under the user's own session.
    const result = await runIntelligenceTurn({
      context,
      messages,
      tools,
      executeTool: (tool, args) => executeAITool(context, tool, args),
      expectedProvider: config.provider,
      dataUseAcknowledged: input.dataUseAcknowledged,
      routing: runtime?.routing ?? null,
      ...(onEvent ? { onEvent } : {}),
    });
    // Persist only a completed exchange, so a failed turn leaves no dangling
    // user message in the transcript.
    if (input.conversationId) {
      try {
        await appendExchange(session.user.id, input.conversationId, {
          userMessage: input.message,
          assistantMessage: result.message,
          toolActivity: result.toolActivity,
          usage: result.usage,
        });
      } catch {
        console.error("[ai] Replied, but the conversation could not be saved.");
      }
    }
    // Drafts and the planner proposal are both client payloads; they are
    // separated by kind rather than by position so adding one cannot displace
    // the other.
    const drafts = result.clientPayloads.filter(isRecordDraft);
    const planningProposal = result.clientPayloads.find((payload) => !isRecordDraft(payload));
    return { result, drafts, planningProposal };
  };

  if (input.stream) {
    // Every authorization and configuration check above has already run, so
    // the stream only opens for a request that was going to be served. A
    // refusal is still an ordinary HTTP status, not an event.
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let open = true;
        const send = (event: AIStreamEvent) => {
          if (!open) return;
          try { controller.enqueue(encoder.encode(encodeStreamEvent(event))); }
          catch { open = false; }
        };
        // Keeps the connection alive through proxies that would otherwise drop
        // an idle response while a slow local model is still thinking.
        // Sent before any work so the client has feedback immediately rather
        // than after tool authorization has resolved.
        send({ type: "accepted" });
        const heartbeat = setInterval(() => send({ type: "ping" }), AI_STREAM_PING_MS);
        try {
          const { result, drafts, planningProposal } = await runTurn(send);
          send({
            type: "message",
            content: result.message,
            toolActivity: result.toolActivity,
            usedSavedData: result.toolActivity.some(({ status }) => status === "completed"),
            ...(planningProposal ? { planningProposal } : {}),
            ...(drafts.length > 0 ? { drafts } : {}),
            ...(result.usage ? { usage: result.usage } : {}),
          });
        } catch (cause) {
          // A WorkOS membership revoked mid-turn must surface as the
          // authorization failure, matching the non-streaming path. Exactly
          // one error event is sent either way.
          let organizationAccessLost = false;
          if (input.product === "work") {
            try { await requireOrganizationPermission(input.organizationId!, "organization.read"); }
            catch { organizationAccessLost = true; }
          }
          send(streamFailureEvent(cause, organizationAccessLost));
        } finally {
          clearInterval(heartbeat);
          open = false;
          try { controller.close(); } catch { /* already closed by the client */ }
        }
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        // Rule 5's envelope applied to a stream: a private response must carry
        // both the no-store directive and the matching Vary.
        "Cache-Control": "private, no-store, max-age=0",
        "Vary": "Cookie, Authorization",
        "Connection": "keep-alive",
        // Stops intermediate proxies buffering the stream into one block.
        "X-Accel-Buffering": "no",
      },
    });
  }

  try {
    const { result, drafts, planningProposal } = await runTurn();
    // Rule 5: a private reply carries no-store and the matching Vary.
    return privateJson({ success: true, message: { role: "assistant", content: result.message }, toolActivity: result.toolActivity, usedSavedData: result.toolActivity.some(({ status }) => status === "completed"), ...(planningProposal ? { planningProposal } : {}), ...(drafts.length > 0 ? { drafts } : {}), ...(result.usage ? { usage: result.usage } : {}) });
  } catch (cause) {
    if (input.product === "work") {
      try { await requireOrganizationPermission(input.organizationId!, "organization.read"); }
      catch (authorizationError) { return organizationErrorResponse(authorizationError); }
    }
    const failure = chatFailureFor(cause);
    return error(failure.status, failure.code, failure.message, failure.retryAfterSeconds ? { "Retry-After": String(failure.retryAfterSeconds) } : undefined);
  }
}
