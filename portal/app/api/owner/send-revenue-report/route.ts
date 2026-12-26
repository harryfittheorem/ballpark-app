import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { getTenantName } from '@/lib/supabase/ownerQueries';
import { buildEmailSender, getEmailPalette, renderEmailLayout, resolveEmailBranding, sendResendEmail } from '@/lib/email';

type Body = {
  eftTotal: number;
  otcTotal: number;
  transactionCount: number;
  startDate: string;
  endDate: string;
};

function fmt(n: number) {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtK(n: number) {
  if (n >= 1000) return `$${(n / 1000).toFixed(1)}K`;
  return fmt(n);
}

async function onPOST(req: Request) {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();

  if (!session) {
    return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
  }

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'super_admin' && !agentTarget(session?.user?.id)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json() as Partial<Body>;
  const { eftTotal = 0, otcTotal = 0, transactionCount = 0, startDate = '', endDate = '' } = body;

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session) ?? '';
  const tenantName = await getTenantName(supabase, tenantId);
  const ownerEmail = session.user.email ?? '';

  if (!ownerEmail) {
    return NextResponse.json({ error: 'No email address on your account' }, { status: 400 });
  }

  const resendKey = process.env.RESEND_API_KEY;

  if (!resendKey) {
    console.warn('[send-revenue-report] RESEND_API_KEY not configured — skipping email');
    return NextResponse.json({ skipped: true });
  }

  const totalRevenue = eftTotal + otcTotal;
  const eftPct = totalRevenue > 0 ? Math.round((eftTotal / totalRevenue) * 100) : 0;
  const otcPct = 100 - eftPct;

  const branding = await resolveEmailBranding(createServiceClient(), {
    tenantId,
    businessNameOverride: tenantName,
  });
  const palette = getEmailPalette(branding.theme);

  const dateLabel = startDate && endDate ? `${startDate} – ${endDate}` : 'Last 12 Months';
  const subject = `Revenue Report — ${branding.businessName} — ${dateLabel}`;

  const kpiHtml = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin-bottom:20px;">
      <tr>
        <td style="width:32%;padding:16px 12px;background-color:${palette.surface2};border:1px solid ${palette.border};border-radius:10px;text-align:center;vertical-align:top;">
          <div style="font-size:12px;color:${palette.accent};font-weight:700;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:6px;">Total Revenue</div>
          <div style="font-size:24px;font-weight:800;color:${palette.textBright};line-height:1.1;">${fmtK(totalRevenue)}</div>
        </td>
        <td style="width:2%;"></td>
        <td style="width:32%;padding:16px 12px;background-color:${palette.surface2};border:1px solid ${palette.border};border-radius:10px;text-align:center;vertical-align:top;">
          <div style="font-size:12px;color:${palette.success};font-weight:700;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:6px;">EFT · Recurring</div>
          <div style="font-size:24px;font-weight:800;color:${palette.textBright};line-height:1.1;">${fmtK(eftTotal)}</div>
          <div style="font-size:12px;color:${palette.textMuted};margin-top:6px;">${eftPct}% of total</div>
        </td>
        <td style="width:2%;"></td>
        <td style="width:32%;padding:16px 12px;background-color:${palette.surface2};border:1px solid ${palette.border};border-radius:10px;text-align:center;vertical-align:top;">
          <div style="font-size:12px;color:${palette.warning};font-weight:700;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:6px;">OTC · Upfront</div>
          <div style="font-size:24px;font-weight:800;color:${palette.textBright};line-height:1.1;">${fmtK(otcTotal)}</div>
          <div style="font-size:12px;color:${palette.textMuted};margin-top:6px;">${otcPct}% of total</div>
        </td>
      </tr>
    </table>
  `;

  const html = renderEmailLayout({
    theme: branding.theme,
    businessName: branding.businessName,
    logoUrl: branding.logoUrl,
    eyebrow: 'Revenue Report',
    heading: dateLabel,
    bodyHtml: kpiHtml,
    callout: {
      text: `${transactionCount} payment transaction${transactionCount !== 1 ? 's' : ''} recorded in this period.`,
      tone: 'accent',
    },
    paragraphs: [
      'This report was generated on request from the owner portal. Log in to view the full Revenue Reports page, filter by date, and export transactions as CSV.',
    ],
  });

  const text = [
    `Revenue Report — ${branding.businessName} (${dateLabel})`,
    `Total Revenue: ${fmt(totalRevenue)}`,
    `EFT Recurring: ${fmt(eftTotal)} (${eftPct}%)`,
    `OTC Upfront: ${fmt(otcTotal)} (${otcPct}%)`,
    `Transactions: ${transactionCount}`,
  ].join('\n');

  const sender = buildEmailSender({ businessName: branding.businessName });
  const result = await sendResendEmail({ to: ownerEmail, subject, text, html, ...sender });

  if (!result.ok) {
    return NextResponse.json({ error: `Email delivery failed: ${result.error}` }, { status: 502 });
  }

  return NextResponse.json({ success: true, sentTo: ownerEmail });
}

export const POST = ownerRoute(onPOST);
