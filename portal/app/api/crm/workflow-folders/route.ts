import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from "next/server";
import { crmContext } from "@/lib/crm/context";
import { createServiceClient } from "@/lib/supabase/serviceClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type WorkflowFolder = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
};

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function loadFolderState(locationId: string) {
  const db = await createServiceClient();
  const [foldersRes, workflowsRes] = await Promise.all([
    db
      .from("crm_workflow_folders")
      .select("id, name, created_at, updated_at")
      .eq("location_id", locationId)
      .order("name", { ascending: true }),
    db
      .from("crm_suite_records")
      .select("id, data")
      .eq("location_id", locationId)
      .eq("kind", "workflow"),
  ]);

  if (foldersRes.error) throw new Error(foldersRes.error.message);
  if (workflowsRes.error) throw new Error(workflowsRes.error.message);

  const folders: WorkflowFolder[] = (foldersRes.data || []).map(row => ({
    id: String(row.id),
    name: String(row.name),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  }));
  const validFolderIds = new Set(folders.map(f => f.id));

  const assignments: Record<string, string> = {};
  for (const row of workflowsRes.data || []) {
    const data = (row.data && typeof row.data === "object" ? row.data : {}) as Record<string, unknown>;
    const fid = typeof data.folder_id === "string" ? data.folder_id : "";
    if (fid && validFolderIds.has(fid)) {
      assignments[String(row.id)] = fid;
    }
  }

  return { folders, assignments };
}

async function onGET(request: Request) {
  try {
    const ctx = await crmContext(request);
    const locationId = new URL(request.url).searchParams.get("location_id") || "";
    if (!UUID_RE.test(locationId)) return fail("Valid location_id is required.", 400);
    if (!ctx.locations.some(l => l.id === locationId)) return fail("Location not authorized.", 403);

    const state = await loadFolderState(locationId);
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not load workflow folders.";
    const status = /sign-in/i.test(msg) ? 401 : /authorized/i.test(msg) ? 403 : 400;
    return fail(msg, status);
  }
}

async function onPOST(request: Request) {
  try {
    const ctx = await crmContext(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return fail("Invalid JSON body.", 400);

    const locationId = typeof body.location_id === "string" ? body.location_id : "";
    const action = typeof body.action === "string" ? body.action : "";
    if (!UUID_RE.test(locationId)) return fail("Valid location_id is required.", 400);
    if (!ctx.locations.some(l => l.id === locationId)) return fail("Location not authorized.", 403);

    const db = await createServiceClient();

    if (action === "create") {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 120) return fail("Folder name must be 1–120 characters.", 400);

      const { data: created, error } = await db
        .from("crm_workflow_folders")
        .insert({
          tenant_id: ctx.tenantId,
          location_id: locationId,
          name,
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);

      const initialWorkflowIds = Array.isArray(body.workflow_ids)
        ? body.workflow_ids.filter((id): id is string => typeof id === "string" && UUID_RE.test(id))
        : [];

      if (initialWorkflowIds.length > 0 && created?.id) {
        const { data: rows, error: loadErr } = await db
          .from("crm_suite_records")
          .select("id, data")
          .eq("location_id", locationId)
          .eq("kind", "workflow")
          .in("id", initialWorkflowIds);
        if (loadErr) throw new Error(loadErr.message);

        for (const row of rows || []) {
          const nextData = {
            ...((row.data && typeof row.data === "object" ? row.data : {}) as Record<string, unknown>),
            folder_id: created.id,
          };
          const { error: updErr } = await db
            .from("crm_suite_records")
            .update({ data: nextData, updated_at: new Date().toISOString() })
            .eq("id", row.id)
            .eq("location_id", locationId);
          if (updErr) throw new Error(updErr.message);
        }
      }

      const state = await loadFolderState(locationId);
      return NextResponse.json({ ...state, created_id: created?.id ?? null }, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "rename") {
      const folderId = typeof body.folder_id === "string" ? body.folder_id : "";
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!UUID_RE.test(folderId)) return fail("Valid folder_id is required.", 400);
      if (!name || name.length > 120) return fail("Folder name must be 1–120 characters.", 400);

      const { error } = await db
        .from("crm_workflow_folders")
        .update({ name, updated_at: new Date().toISOString() })
        .eq("id", folderId)
        .eq("location_id", locationId);
      if (error) throw new Error(error.message);

      const state = await loadFolderState(locationId);
      return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "clear" || action === "delete") {
      const folderId = typeof body.folder_id === "string" ? body.folder_id : "";
      if (!UUID_RE.test(folderId)) return fail("Valid folder_id is required.", 400);

      const { data: rows, error: loadErr } = await db
        .from("crm_suite_records")
        .select("id, data")
        .eq("location_id", locationId)
        .eq("kind", "workflow");
      if (loadErr) throw new Error(loadErr.message);

      const nowIso = new Date().toISOString();
      for (const row of rows || []) {
        const data = (row.data && typeof row.data === "object" ? row.data : {}) as Record<string, unknown>;
        if (data.folder_id === folderId) {
          const rest = { ...data };
          delete rest.folder_id;
          const { error: updErr } = await db
            .from("crm_suite_records")
            .update({ data: rest, updated_at: nowIso })
            .eq("id", row.id)
            .eq("location_id", locationId);
          if (updErr) throw new Error(updErr.message);
        }
      }

      if (action === "delete") {
        const { error: delErr } = await db
          .from("crm_workflow_folders")
          .delete()
          .eq("id", folderId)
          .eq("location_id", locationId);
        if (delErr) throw new Error(delErr.message);
      } else {
        await db
          .from("crm_workflow_folders")
          .update({ updated_at: nowIso })
          .eq("id", folderId)
          .eq("location_id", locationId);
      }

      const state = await loadFolderState(locationId);
      return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "assign") {
      const folderId = body.folder_id === null || body.folder_id === "" ? null : typeof body.folder_id === "string" ? body.folder_id : "";
      if (folderId !== null && !UUID_RE.test(folderId)) return fail("Valid folder_id or null is required.", 400);

      const workflowIds = Array.isArray(body.workflow_ids)
        ? body.workflow_ids.filter((id): id is string => typeof id === "string" && UUID_RE.test(id))
        : [];
      if (workflowIds.length === 0) return fail("Select at least one workflow.", 400);

      if (folderId !== null) {
        const { data: exists, error: chkErr } = await db
          .from("crm_workflow_folders")
          .select("id")
          .eq("id", folderId)
          .eq("location_id", locationId)
          .maybeSingle();
        if (chkErr) throw new Error(chkErr.message);
        if (!exists) return fail("Folder not found.", 404);
      }

      const { data: rows, error: loadErr } = await db
        .from("crm_suite_records")
        .select("id, data")
        .eq("location_id", locationId)
        .eq("kind", "workflow")
        .in("id", workflowIds);
      if (loadErr) throw new Error(loadErr.message);

      const nowIso = new Date().toISOString();
      for (const row of rows || []) {
        const data = { ...((row.data && typeof row.data === "object" ? row.data : {}) as Record<string, unknown>) };
        if (folderId === null) {
          delete data.folder_id;
        } else {
          data.folder_id = folderId;
        }
        const { error: updErr } = await db
          .from("crm_suite_records")
          .update({ data, updated_at: nowIso })
          .eq("id", row.id)
          .eq("location_id", locationId);
        if (updErr) throw new Error(updErr.message);
      }

      if (folderId !== null) {
        await db
          .from("crm_workflow_folders")
          .update({ updated_at: nowIso })
          .eq("id", folderId)
          .eq("location_id", locationId);
      }

      const state = await loadFolderState(locationId);
      return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
    }

    return fail("Unsupported folder action.", 400);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not update workflow folders.";
    const status = /sign-in/i.test(msg) ? 401 : /authorized/i.test(msg) ? 403 : 400;
    return fail(msg, status);
  }
}

export const GET = ownerRoute(onGET, { crm: true });
export const POST = ownerRoute(onPOST, { crm: true });
