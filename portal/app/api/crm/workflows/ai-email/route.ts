import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from "@/lib/crm/context";
import { applicationOrigin } from "@/lib/crm/connections";
import { assertUUID } from "@/lib/crm/local";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AI_EMAIL_MODEL = "claude-sonnet-5-5";

async function onPOST(request: Request) {
  try {
    if (
      request.headers.get("origin") !== applicationOrigin(request) ||
      !request.headers.get("content-type")?.includes("application/json")
    ) {
      return Response.json(
        { ok: false, error: "Same-origin JSON request required." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const ctx = await crmContext(request);
    const query = new URL(request.url).searchParams;
    const locationId = assertUUID(query.get("location_id") || ctx.locations[0]?.id || "");
    if (!ctx.locations.some(l => l.id === locationId)) {
      return Response.json(
        { ok: false, error: "Location not authorized." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      prompt?: string;
      subject?: string;
      location_name?: string;
    };

    const prompt = String(body.prompt || "").trim();
    if (!prompt || prompt.length > 600) {
      return Response.json(
        { ok: false, error: "Describe the email you want to write (1–600 characters)." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const locationName = String(body.location_name || ctx.locations.find(l => l.id === locationId)?.name || "Clubhouse").trim();
    const apiKey = process.env.CRM_ANTHROPIC_API_KEY || "";

    if (!apiKey) {
      return Response.json(
        { ok: false, error: "AI writing is not configured for this environment (CRM_ANTHROPIC_API_KEY is missing)." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }

    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(25000),
      headers: {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
        "x-api-key": apiKey,
      },
      body: JSON.stringify({
        model: AI_EMAIL_MODEL,
        max_tokens: 900,
        system:
          "You write concise, warm, high-converting CRM emails for a youth baseball/softball training facility. " +
          "Return ONLY valid JSON with keys `subject` (single line, <= 120 chars), `preheader` (optional <= 120 chars), and `body_html` (clean semantic HTML using <p>, <strong>, <ul>/<li>, <br /> — no <html>/<head>/<body> wrapper). " +
          "You may use merge tokens {{contact.first_name}} and {{location.name}} where natural.",
        messages: [
          {
            role: "user",
            content: `Location: ${locationName}\nCurrent subject (if any): ${body.subject || "(none)"}\nGoal: ${prompt}`,
          },
        ],
      }),
    });

    if (!response.ok) {
      const errData = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      return Response.json(
        { ok: false, error: errData.error?.message || `AI draft failed (${response.status}).` },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }

    const data = (await response.json()) as { content?: Array<{ type: string; text?: string }> };
    const rawText = (data.content || [])
      .filter(c => c.type === "text" && c.text)
      .map(c => c.text)
      .join("\n")
      .trim();

    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return Response.json(
        { ok: true, body_html: `<p>${rawText.replace(/\n+/g, "</p><p>")}</p>` },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const parsed = JSON.parse(jsonMatch[0]) as {
      subject?: string;
      preheader?: string;
      body_html?: string;
    };
    return Response.json(
      {
        ok: true,
        subject: typeof parsed.subject === "string" ? parsed.subject.trim() : undefined,
        preheader: typeof parsed.preheader === "string" ? parsed.preheader.trim() : undefined,
        body_html: typeof parsed.body_html === "string" ? parsed.body_html.trim() : "",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not generate email draft.";
    const status = /sign-in|permission|authorized|denied/i.test(message) ? 403 : 500;
    return Response.json(
      { ok: false, error: message },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export const POST = ownerRoute(onPOST, { crm: true });
