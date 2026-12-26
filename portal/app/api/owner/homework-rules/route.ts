import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import {
  cleanTrimmedText,
  isValidPromptType,
  loadHomeworkRulesForTenant,
  parseBoundedInt,
  resolveHomeworkStaffContext,
} from '@/lib/homeworkRules';

async function onGET() {
  try {
    const ctx = await resolveHomeworkStaffContext();
    if (!ctx.ok) {
      return NextResponse.json({ error: ctx.error }, { status: ctx.status });
    }
    const service = createServiceClient() as unknown as SupabaseClient;
    const payload = await loadHomeworkRulesForTenant(service, ctx.tenantId);
    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load homework rules' },
      { status: 500 },
    );
  }
}

async function onPOST(req: NextRequest) {
  try {
    const ctx = await resolveHomeworkStaffContext();
    if (!ctx.ok) {
      return NextResponse.json({ error: ctx.error }, { status: ctx.status });
    }

    const body = (await req.json()) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : '';
    const service = createServiceClient() as unknown as SupabaseClient;

    switch (action) {
      case 'create_session_rule': {
        const sessionNumber = parseBoundedInt(body.session_number, 1, 500, null);
        const title = cleanTrimmedText(body.title, 120);
        if (!sessionNumber) {
          return NextResponse.json({ error: 'Session number must be between 1 and 500' }, { status: 400 });
        }
        if (!title) {
          return NextResponse.json({ error: 'Drill title is required' }, { status: 400 });
        }
        const description = cleanTrimmedText(body.description, 2000);
        const duration = parseBoundedInt(body.duration_estimate_minutes, 1, 240, null);
        const pointReward = parseBoundedInt(body.point_reward, 0, 1000, 25);
        if (pointReward === null) {
          return NextResponse.json({ error: 'Point reward must be between 0 and 1000' }, { status: 400 });
        }
        const trainingVideoId = cleanTrimmedText(body.training_video_id, 64);

        const { error } = await service.from('homework_session_rules').insert({
          tenant_id: ctx.tenantId,
          session_number: sessionNumber,
          title,
          description,
          duration_estimate_minutes: duration,
          point_reward: pointReward,
          training_video_id: trainingVideoId,
          is_active: body.is_active !== false,
        });
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        break;
      }

      case 'update_session_rule': {
        const id = cleanTrimmedText(body.id, 64);
        if (!id) return NextResponse.json({ error: 'Rule ID is required' }, { status: 400 });

        const patch: Record<string, unknown> = {};
        if (body.session_number !== undefined) {
          const n = parseBoundedInt(body.session_number, 1, 500, null);
          if (!n) return NextResponse.json({ error: 'Session number must be between 1 and 500' }, { status: 400 });
          patch.session_number = n;
        }
        if (body.title !== undefined) {
          const t = cleanTrimmedText(body.title, 120);
          if (!t) return NextResponse.json({ error: 'Drill title is required' }, { status: 400 });
          patch.title = t;
        }
        if (body.description !== undefined) {
          patch.description = cleanTrimmedText(body.description, 2000);
        }
        if (body.duration_estimate_minutes !== undefined) {
          patch.duration_estimate_minutes = parseBoundedInt(body.duration_estimate_minutes, 1, 240, null);
        }
        if (body.point_reward !== undefined) {
          const pts = parseBoundedInt(body.point_reward, 0, 1000, null);
          if (pts === null) return NextResponse.json({ error: 'Point reward must be between 0 and 1000' }, { status: 400 });
          patch.point_reward = pts;
        }
        if (body.training_video_id !== undefined) {
          patch.training_video_id = cleanTrimmedText(body.training_video_id, 64);
        }
        if (typeof body.is_active === 'boolean') {
          patch.is_active = body.is_active;
        }

        const { error } = await service
          .from('homework_session_rules')
          .update(patch)
          .eq('id', id)
          .eq('tenant_id', ctx.tenantId);
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        break;
      }

      case 'delete_session_rule': {
        const id = cleanTrimmedText(body.id, 64);
        if (!id) return NextResponse.json({ error: 'Rule ID is required' }, { status: 400 });
        const { error } = await service
          .from('homework_session_rules')
          .delete()
          .eq('id', id)
          .eq('tenant_id', ctx.tenantId);
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        break;
      }

      case 'create_prompt_option': {
        if (!isValidPromptType(body.prompt_type)) {
          return NextResponse.json({ error: 'Invalid prompt type' }, { status: 400 });
        }
        const label = cleanTrimmedText(body.label, 120);
        if (!label) return NextResponse.json({ error: 'Option label is required' }, { status: 400 });
        const sortOrder = parseBoundedInt(body.sort_order, 0, 9999, 0) ?? 0;

        const { error } = await service.from('homework_prompt_options').insert({
          tenant_id: ctx.tenantId,
          prompt_type: body.prompt_type,
          label,
          sort_order: sortOrder,
          is_active: body.is_active !== false,
        });
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        break;
      }

      case 'update_prompt_option': {
        const id = cleanTrimmedText(body.id, 64);
        if (!id) return NextResponse.json({ error: 'Option ID is required' }, { status: 400 });
        const patch: Record<string, unknown> = {};
        if (body.label !== undefined) {
          const l = cleanTrimmedText(body.label, 120);
          if (!l) return NextResponse.json({ error: 'Option label is required' }, { status: 400 });
          patch.label = l;
        }
        if (typeof body.is_active === 'boolean') {
          patch.is_active = body.is_active;
        }
        if (body.sort_order !== undefined) {
          const s = parseBoundedInt(body.sort_order, 0, 9999, 0);
          if (s !== null) patch.sort_order = s;
        }
        const { error } = await service
          .from('homework_prompt_options')
          .update(patch)
          .eq('id', id)
          .eq('tenant_id', ctx.tenantId);
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        break;
      }

      case 'delete_prompt_option': {
        const id = cleanTrimmedText(body.id, 64);
        if (!id) return NextResponse.json({ error: 'Option ID is required' }, { status: 400 });
        const { error } = await service
          .from('homework_prompt_options')
          .delete()
          .eq('id', id)
          .eq('tenant_id', ctx.tenantId);
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        break;
      }

      case 'create_prompt_drill': {
        const optionId = cleanTrimmedText(body.option_id, 64);
        const title = cleanTrimmedText(body.title, 120);
        if (!optionId) return NextResponse.json({ error: 'Option ID is required' }, { status: 400 });
        if (!title) return NextResponse.json({ error: 'Drill title is required' }, { status: 400 });

        // Verify option belongs to caller's tenant.
        const { data: optRow, error: optErr } = await service
          .from('homework_prompt_options')
          .select('id')
          .eq('id', optionId)
          .eq('tenant_id', ctx.tenantId)
          .maybeSingle();
        if (optErr || !optRow) {
          return NextResponse.json({ error: 'Dropdown option not found' }, { status: 404 });
        }

        const description = cleanTrimmedText(body.description, 2000);
        const duration = parseBoundedInt(body.duration_estimate_minutes, 1, 240, null);
        const pointReward = parseBoundedInt(body.point_reward, 0, 1000, 25);
        if (pointReward === null) {
          return NextResponse.json({ error: 'Point reward must be between 0 and 1000' }, { status: 400 });
        }
        const trainingVideoId = cleanTrimmedText(body.training_video_id, 64);

        const { error } = await service.from('homework_prompt_drills').insert({
          tenant_id: ctx.tenantId,
          option_id: optionId,
          title,
          description,
          duration_estimate_minutes: duration,
          point_reward: pointReward,
          training_video_id: trainingVideoId,
          is_active: body.is_active !== false,
        });
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        break;
      }

      case 'update_prompt_drill': {
        const id = cleanTrimmedText(body.id, 64);
        if (!id) return NextResponse.json({ error: 'Drill ID is required' }, { status: 400 });
        const patch: Record<string, unknown> = {};
        if (body.title !== undefined) {
          const t = cleanTrimmedText(body.title, 120);
          if (!t) return NextResponse.json({ error: 'Drill title is required' }, { status: 400 });
          patch.title = t;
        }
        if (body.description !== undefined) {
          patch.description = cleanTrimmedText(body.description, 2000);
        }
        if (body.duration_estimate_minutes !== undefined) {
          patch.duration_estimate_minutes = parseBoundedInt(body.duration_estimate_minutes, 1, 240, null);
        }
        if (body.point_reward !== undefined) {
          const pts = parseBoundedInt(body.point_reward, 0, 1000, null);
          if (pts === null) return NextResponse.json({ error: 'Point reward must be between 0 and 1000' }, { status: 400 });
          patch.point_reward = pts;
        }
        if (body.training_video_id !== undefined) {
          patch.training_video_id = cleanTrimmedText(body.training_video_id, 64);
        }
        if (typeof body.is_active === 'boolean') {
          patch.is_active = body.is_active;
        }

        const { error } = await service
          .from('homework_prompt_drills')
          .update(patch)
          .eq('id', id)
          .eq('tenant_id', ctx.tenantId);
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        break;
      }

      case 'delete_prompt_drill': {
        const id = cleanTrimmedText(body.id, 64);
        if (!id) return NextResponse.json({ error: 'Drill ID is required' }, { status: 400 });
        const { error } = await service
          .from('homework_prompt_drills')
          .delete()
          .eq('id', id)
          .eq('tenant_id', ctx.tenantId);
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        break;
      }

      case 'seed_defaults': {
        const { error } = await service.rpc('seed_default_homework_rules', {
          p_tenant_id: ctx.tenantId,
        });
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        break;
      }

      default:
        return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    }

    const updated = await loadHomeworkRulesForTenant(service, ctx.tenantId);
    return NextResponse.json(updated);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to save homework rule' },
      { status: 500 },
    );
  }
}

export const GET = ownerRoute(onGET, { tenantWide: 'write' });
export const POST = ownerRoute(onPOST, { tenantWide: 'write' });
