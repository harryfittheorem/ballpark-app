import { publicFormHandlers } from "@/lib/crm/forms-http";

export const runtime = "nodejs";
const handlers = publicFormHandlers();

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  return handlers.GET(request, slug);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  return handlers.POST(request, slug);
}
