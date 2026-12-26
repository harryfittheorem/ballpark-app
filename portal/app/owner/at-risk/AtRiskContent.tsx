'use client';
import { PlayerLink } from '@/components/owner/PlayerLink';
import { BulkFollowUpEmailButton } from '@/components/owner/BulkFollowUpEmailButton';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { brand, fonts, typography, withAlpha } from '@/lib/ownerBrandTokens';
import { OButton, PageHeader, OCard, Chip, FlashToast, OOverlay } from '@/components/owner/ui';
import { ConfirmDialog } from '@/components/ui';
import { Send, Phone, Mail, Gift, Sparkles, CheckCircle2, Loader2, AlertCircle, Smartphone, Trophy } from 'lucide-react';
import type { OwnerMember } from '@/lib/supabase/ownerQueries';
import { getRecurringMemberMrr } from '@/lib/memberDirectoryUtils';

interface CampaignLimitStatus {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
  lastTriggeredAt: string | null;
  nextAllowedAt: string | null;
}

type PendingConfirm =
  | { kind: 'campaign'; recipients: OwnerMember[] }
  | { kind: 'single'; member: OwnerMember; type: 'email' | 'free_session' };

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Never (this session)';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch {
    return iso;
  }
}

type Props = { members: OwnerMember[] };


type LoadingKey = `${string}-email` | `${string}-free_session`;

type CampaignState =
  | { status: 'idle' }
  | { status: 'sending'; sent: number; total: number }
  | { status: 'done'; succeeded: number; skipped: number; failed: number; notConfigured: boolean };

// ── Component ──────────────────────────────────────────────────────────────

type GameStatsForm = {
  kidId: string;
  kidName: string;
  gameDate: string;
  opponent: string;
  result: '' | 'win' | 'loss' | 'tie' | 'scrimmage';
  atBats: string;
  hits: string;
  homeRuns: string;
  rbi: string;
  avgExitVelo: string;
  peakExitVelo: string;
  notes: string;
};

export function AtRiskContent({ members: rawMembers }: Props) {
  const router = useRouter();
  const [toast, setToast] = useState<string | null>(null);
  const [loading, setLoading] = useState<Set<LoadingKey>>(new Set());
  const [campaign, setCampaign] = useState<CampaignState>({ status: 'idle' });
  const [campaignLimit, setCampaignLimit] = useState<CampaignLimitStatus | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [gameStatsModal, setGameStatsModal] = useState<null | GameStatsForm>(null);
  const [gameStatsSaving, setGameStatsSaving] = useState(false);
  const campaignLockRef = useRef(false);
  const singleLocksRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (toast) { const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t); }
  }, [toast]);

  const refreshCampaignStatus = () => {
    fetch('/api/owner/send-reengagement', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { campaign?: CampaignLimitStatus } | null) => {
        if (d?.campaign) setCampaignLimit(d.campaign);
      })
      .catch(() => {});
  };

  useEffect(() => { refreshCampaignStatus(); }, []);

  // Same rule as the overview at-risk count and the retention follow-up list.
  const atRisk = rawMembers.filter(m => m.atRisk === true);
  // getOwnerMembers already reports paused, cancelled and pending rows at $0 MRR;
  // active at-risk rows have status 'at-risk', so do not filter on 'active'.
  const totalMrr = atRisk.reduce((s, m) => s + getRecurringMemberMrr(m), 0);

  const requestCampaign = () => {
    if (campaignLockRef.current || campaign.status === 'sending') return;
    const withEmail = atRisk.filter(m => m.parentEmail);
    if (withEmail.length === 0) {
      setToast('No at-risk members have an email address on file');
      return;
    }
    refreshCampaignStatus();
    setPendingConfirm({ kind: 'campaign', recipients: withEmail });
  };

  const executeCampaign = async (withEmail: OwnerMember[]) => {
    if (campaignLockRef.current) return;
    campaignLockRef.current = true;
    setPendingConfirm(null);
    setCampaign({ status: 'sending', sent: 0, total: withEmail.length });

    const campaignId = crypto.randomUUID();
    let succeeded = 0;
    let failed = 0;
    let skipped = 0;
    let notConfigured = false;
    let rateLimitedError: string | null = null;

    try {
      for (let i = 0; i < withEmail.length; i++) {
        const m = withEmail[i];
        setCampaign({ status: 'sending', sent: i, total: withEmail.length });
        try {
          const idemKey = `${campaignId}:${m.id}`;
          const res = await fetch('/api/owner/send-reengagement', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
            body: JSON.stringify({
              parentName: m.parent,
              parentEmail: m.parentEmail,
              kidName: m.name,
              type: 'email',
              campaignId,
              campaignStart: i === 0,
              idempotencyKey: idemKey,
            }),
          });
          const data = await res.json() as {
            success?: boolean;
            skipped?: boolean;
            error?: string;
            rateLimited?: boolean;
            campaign?: CampaignLimitStatus;
          };
          if (data.campaign) setCampaignLimit(data.campaign);
          if (res.status === 429 && i === 0) {
            rateLimitedError = data.error ?? 'Re-engagement campaign is temporarily rate-limited.';
            break;
          }
          if (!res.ok || data.error) {
            failed++;
          } else if (data.skipped) {
            skipped++;
            notConfigured = true;
          } else {
            succeeded++;
          }
        } catch {
          failed++;
        }
      }

      if (rateLimitedError) {
        setCampaign({ status: 'idle' });
        setToast(rateLimitedError);
      } else {
        setCampaign({ status: 'done', succeeded, skipped, failed, notConfigured });
      }
      refreshCampaignStatus();
    } finally {
      campaignLockRef.current = false;
    }
  };

  const dismissCampaignResult = () => setCampaign({ status: 'idle' });

  function requestSingleReengagement(m: OwnerMember, type: 'email' | 'free_session') {
    const key: LoadingKey = `${m.id}-${type}`;
    if (singleLocksRef.current.has(key) || loading.has(key) || campaignLockRef.current) return;
    if (!m.parentEmail) {
      setToast(`No email on file for ${m.parent} — contact them directly`);
      return;
    }
    setPendingConfirm({ kind: 'single', member: m, type });
  }

  async function executeSingleReengagement(m: OwnerMember, type: 'email' | 'free_session') {
    const key: LoadingKey = `${m.id}-${type}`;
    const parentEmail = m.parentEmail;
    if (!parentEmail || singleLocksRef.current.has(key)) return;

    singleLocksRef.current.add(key);
    setPendingConfirm(null);
    setLoading(prev => new Set(prev).add(key));
    const idemKey = crypto.randomUUID();
    try {
      const res = await fetch('/api/owner/send-reengagement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
        body: JSON.stringify({
          parentName: m.parent,
          parentEmail,
          kidName: m.name,
          type,
          idempotencyKey: idemKey,
        }),
      });
      const data = await res.json() as { success?: boolean; skipped?: boolean; error?: string };
      if (!res.ok || data.error) {
        setToast(res.status === 429 ? (data.error ?? 'Recently sent — please wait before resending.') : `Failed to send email: ${data.error ?? 'Unknown error'}`);
      } else if (data.skipped) {
        setToast(`Email not configured — contact your admin to set up Resend (${parentEmail})`);
      } else {
        setToast(type === 'email'
          ? `Re-engagement email sent to ${m.parent} (${parentEmail})`
          : `Free session offer sent to ${m.parent} for ${m.name} (${parentEmail})`);
      }
    } catch {
      setToast('Network error — email not sent');
    } finally {
      singleLocksRef.current.delete(key);
      setLoading(prev => { const s = new Set(prev); s.delete(key); return s; });
    }
  }

  function copyPhone(m: OwnerMember) {
    const phone = m.parentPhone;
    if (!phone) {
      setToast(`No phone number on file for ${m.parent}`);
      return;
    }
    navigator.clipboard.writeText(phone).then(() => {
      setToast(`${m.parent}'s number copied: ${phone}`);
    }).catch(() => {
      setToast(`Phone: ${phone}`);
    });
  }

  function openGameStats(m: OwnerMember) {
    setGameStatsModal({
      kidId: m.kidId ?? m.id,
      kidName: m.name,
      gameDate: new Date().toISOString().slice(0, 10),
      opponent: '', result: '', atBats: '', hits: '', homeRuns: '', rbi: '',
      avgExitVelo: '', peakExitVelo: '', notes: '',
    });
  }

  async function saveGameStats() {
    if (!gameStatsModal) return;
    setGameStatsSaving(true);
    try {
      const res = await fetch('/api/owner/game-stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kidId: gameStatsModal.kidId,
          gameDate: gameStatsModal.gameDate,
          opponent: gameStatsModal.opponent || undefined,
          result: gameStatsModal.result || undefined,
          atBats: gameStatsModal.atBats ? parseInt(gameStatsModal.atBats, 10) : undefined,
          hits: gameStatsModal.hits ? parseInt(gameStatsModal.hits, 10) : undefined,
          homeRuns: gameStatsModal.homeRuns ? parseInt(gameStatsModal.homeRuns, 10) : undefined,
          rbi: gameStatsModal.rbi ? parseInt(gameStatsModal.rbi, 10) : undefined,
          avgExitVelo: gameStatsModal.avgExitVelo ? parseFloat(gameStatsModal.avgExitVelo) : undefined,
          peakExitVelo: gameStatsModal.peakExitVelo ? parseFloat(gameStatsModal.peakExitVelo) : undefined,
          notes: gameStatsModal.notes || undefined,
        }),
      });
      const data = await res.json() as { ok?: boolean; error?: string };
      if (data.ok) {
        setToast(`Game stats logged for ${gameStatsModal.kidName}`);
        setGameStatsModal(null);
      } else {
        setToast(`Error: ${data.error ?? 'Failed to save'}`);
      }
    } catch {
      setToast('Network error — could not save game stats');
    } finally {
      setGameStatsSaving(false);
    }
  }

  const campaignIsSending = campaign.status === 'sending';


  return (
    <div>
      <PageHeader
        title="At-Risk Members"
        subtitle={`${atRisk.length} member${atRisk.length !== 1 ? 's' : ''} flagged · $${totalMrr.toLocaleString()} monthly revenue at risk`}
        actions={
          <BulkFollowUpEmailButton
            category="at_risk"
            buttonLabel="Send Re-engagement Campaign"
            dialogTitle="Send Re-engagement Campaign?"
            dialogDescription="Review recipients and email copy before sending re-engagement outreach to at-risk families."
            recipients={atRisk.map((m) => ({
              id: m.id,
              parentName: m.parent,
              parentEmail: m.parentEmail,
              memberName: m.name,
              amount: m.mrr,
              planName: m.program,
              detail: m.lastSession,
            }))}
            metricLabel="Monthly revenue at risk"
            metricValue={`$${totalMrr.toLocaleString()}`}
          />
        }
      />

      {/* Campaign result banner */}
      {campaign.status === 'done' && (
        <div style={{ margin: '0 24px', padding: '12px 16px', background: campaign.notConfigured ? `${withAlpha(brand.warning, '22')}` : campaign.failed > 0 ? `${withAlpha(brand.danger, '22')}` : `${withAlpha(brand.success, '22')}`, border: `1px solid ${withAlpha(campaign.notConfigured ? brand.warning : campaign.failed > 0 ? brand.danger : brand.success, '44')}`, borderRadius: 8, display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
          {campaign.notConfigured
            ? <AlertCircle size={16} color={brand.warning} />
            : <CheckCircle2 size={16} color={campaign.failed > 0 ? brand.danger : brand.success} />}
          <div style={{ flex: 1, fontSize: typography.bodySm, lineHeight: typography.leadingNormal }}>
            {campaign.notConfigured
              ? <><strong>Email not configured</strong> — contact your admin to set up Resend. {campaign.succeeded} sent, {campaign.skipped} skipped.</>
              : <>Campaign complete — <strong>{campaign.succeeded} sent</strong>{campaign.failed > 0 ? `, ${campaign.failed} failed` : ''}{campaign.skipped > 0 ? `, ${campaign.skipped} skipped (no email)` : ''}.</>}
          </div>
          <button onClick={dismissCampaignResult} style={{ background: 'none', border: 'none', cursor: 'pointer', color: brand.textMuted, fontSize: typography.h3, lineHeight: 1 }}>×</button>
        </div>
      )}

      <div style={{ padding: '12px 24px 0' }}>
        <details style={{ background: brand.surface, border: `1px solid ${brand.border}`, borderRadius: 10, marginBottom: 16 }}>
          <summary style={{ padding: '14px 18px', cursor: 'pointer', fontSize: typography.body, fontWeight: 700, color: brand.gold, fontFamily: fonts.display, letterSpacing: 0.5, lineHeight: typography.leadingSnug, listStyle: 'none', userSelect: 'none' }}>
            At-Risk criteria &amp; triggers
          </summary>
          <div style={{ padding: '0 18px 18px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
            {[
              { label: 'No session in 14+ days', risk: 'High', detail: 'Member has not attended a session for 14 or more calendar days. Contact required within 48 hours.' },
              { label: 'Account paused', risk: 'High', detail: 'Membership is in a pause/hold state. Paused members cancel at a significantly higher rate than active members.' },
              { label: 'No re-evaluation in 30+ days', risk: 'High', detail: 'No progress re-evaluation on record in the past 30 days. Re-evaluations are a key retention touchpoint.' },
              { label: 'No Google review left', risk: 'Medium', detail: 'Member has never left a Google review. Flagged as a retention and referral opportunity.' },
              { label: 'No session in 7–13 days', risk: 'Medium', detail: 'Attendance gap detected. Early outreach before the 14-day threshold can prevent escalation to High.' },
            ].map(c => (
              <div key={c.label} style={{ padding: 14, background: brand.surfaceAlt, borderRadius: 8, borderLeft: `3px solid ${c.risk === 'High' ? brand.danger : brand.warning}` }}>
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
                  <Chip color={c.risk === 'High' ? 'danger' : 'warning'} size="sm">{c.risk.toUpperCase()}</Chip>
                  <span style={{ fontSize: typography.cardTitle, fontWeight: 700, color: brand.text, lineHeight: typography.leadingSnug }}>{c.label}</span>
                </div>
                <p style={{ margin: 0, fontSize: typography.bodySm, color: brand.textMuted, lineHeight: typography.leadingNormal }}>{c.detail}</p>
              </div>
            ))}
          </div>
        </details>
      </div>

      <div style={{ padding: 24 }}>
        {atRisk.length === 0 ? (
          <div style={{ background: brand.surface, border: `1px solid ${brand.border}`, borderRadius: 12, padding: 40, textAlign: 'center' }}>
            <CheckCircle2 size={48} color={brand.success} style={{ margin: '0 auto 12px' }} />
            <div style={{ fontSize: typography.body, fontWeight: 700, fontFamily: fonts.display, lineHeight: typography.leadingSnug }}>No at-risk members — keep it up!</div>
            <div style={{ fontSize: typography.bodySm, color: brand.textMuted, marginTop: 6, lineHeight: typography.leadingNormal }}>Every active member has engaged within the last 21 days and has no failed payments.</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {atRisk.map(m => {
              const emailLoading = loading.has(`${m.id}-email`);
              const freeLoading  = loading.has(`${m.id}-free_session`);
              return (
                <OCard key={m.id} style={{ borderLeft: `4px solid ${m.churnRisk === 'high' ? brand.danger : brand.warning}` }}>
                  <div style={{ display: 'flex', gap: 16 }}>
                    <div style={{ width: 48, height: 48, borderRadius: 24, background: brand.dark, color: brand.gold, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: typography.body, fontFamily: fonts.display, flexShrink: 0 }}>
                      {m.name.charAt(0)}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 10 }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                            <div style={{ fontSize: typography.cardTitle, fontWeight: 700, lineHeight: typography.leadingSnug }}><PlayerLink name={m.name} reference={{ kidId: m.kidId, membershipId: m.id }} /></div>
                            <Chip color={m.churnRisk === 'high' ? 'danger' : 'warning'}>{m.churnRisk.toUpperCase()} RISK</Chip>
                          </div>
                          <div style={{ fontSize: typography.helper, color: brand.textMuted, marginTop: 4, lineHeight: typography.leadingSnug }}>
                            {m.age} · {m.program} · {m.planType === 'otc' ? 'One-time' : `$${m.mrr}/mo`} · LTV ${m.lifetime.toLocaleString()}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: typography.caption, color: brand.textMuted, fontWeight: 700, letterSpacing: 1 }}>LAST SESSION</div>
                          <div style={{ fontSize: typography.bodySm, fontWeight: 700, color: brand.danger, marginTop: 2 }}>{m.lastSession}</div>
                        </div>
                      </div>

                      {/* App Engagement Signal (W21) */}
                      <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
                        <div style={{ flex: 1, padding: '10px 12px', background: brand.surfaceAlt, borderRadius: 8 }}>
                          <div style={{ fontSize: typography.caption, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 4 }}>
                            <Smartphone size={12} /> APP ENGAGEMENT
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div style={{ flex: 1, height: 6, background: brand.border, borderRadius: 3, overflow: 'hidden' }}>
                              <div className="gx-grow-x" style={{ width: `${m.engagementScore}%`, height: '100%', borderRadius: 3, background: m.engagementScore >= 70 ? brand.success : m.engagementScore >= 50 ? brand.warning : brand.danger }} />
                            </div>
                            <span style={{ fontSize: typography.helper, fontWeight: 700, color: m.engagementScore >= 70 ? brand.success : m.engagementScore >= 50 ? brand.warning : brand.danger, minWidth: 36 }}>{m.engagementScore}/100</span>
                          </div>
                        </div>
                      </div>

                      {m.riskReason && (
                        <div style={{ padding: 12, background: brand.surfaceAlt, borderRadius: 8, marginBottom: 12 }}>
                          <div style={{ fontSize: typography.caption, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, marginBottom: 4 }}>WHY FLAGGED</div>
                          <div style={{ fontSize: typography.bodySm, lineHeight: typography.leadingNormal }}>{m.riskReason}</div>
                        </div>
                      )}

                      <div style={{ padding: 12, background: `${withAlpha(brand.gold, '15')}`, borderRadius: 8, marginBottom: 12, border: `1px solid ${withAlpha(brand.goldDeep, '33')}` }}>
                        <div style={{ fontSize: typography.caption, color: brand.goldDeep, fontWeight: 700, letterSpacing: 1, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <Sparkles size={12} /> SUGGESTED ACTION
                        </div>
                        <div style={{ fontSize: typography.bodySm, lineHeight: typography.leadingNormal }}>
                          {m.churnRisk === 'high'
                            ? 'Personal call from coach within 48 hours. Offer a free comeback session to get them back on the field.'
                            : 'Send a targeted message with progress highlights. A personalised check-in now can prevent escalation.'}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <OButton variant="gold" size="sm" icon={Phone} onClick={() => copyPhone(m)}>Call Parent</OButton>
                        <OButton
                          variant="secondary" size="sm"
                          icon={emailLoading ? Loader2 : Mail}
                          onClick={() => requestSingleReengagement(m, 'email')}
                          disabled={emailLoading || campaignIsSending}
                        >
                          {emailLoading ? 'Sending…' : 'Send Email'}
                        </OButton>
                        <OButton
                          variant="secondary" size="sm"
                          icon={freeLoading ? Loader2 : Gift}
                          onClick={() => requestSingleReengagement(m, 'free_session')}
                          disabled={freeLoading || campaignIsSending}
                        >
                          {freeLoading ? 'Sending…' : 'Offer Free Session'}
                        </OButton>
                        <OButton variant="ghost" size="sm" icon={Trophy} onClick={() => openGameStats(m)}>Log Game Stats</OButton>
                        <OButton variant="ghost" size="sm" onClick={() => router.push(`/owner/members/${m.id}`)}>View Profile →</OButton>
                      </div>
                    </div>
                  </div>
                </OCard>
              );
            })}
          </div>
        )}
      </div>

      {/* Game Stats Modal (W21) */}
      <OOverlay open={!!gameStatsModal} zIndex={600}
          onClick={e => { if (e.target === e.currentTarget) setGameStatsModal(null); }}>{gameStatsModal ? (<>
          <div style={{ background: brand.surface, border: `1px solid ${brand.border}`, borderRadius: 14, padding: 24, width: '100%', maxWidth: 520, boxShadow: '0 20px 60px rgba(0,0,0,0.4)' }}>
            <div style={{ fontSize: typography.cardTitle, fontWeight: 800, fontFamily: fonts.display, color: brand.text, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Trophy size={16} color={brand.goldDeep} /> Log Game Stats
            </div>
            <div style={{ fontSize: typography.helper, color: brand.textMuted, marginBottom: 20 }}>{gameStatsModal.kidName}</div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
              {/* Game Date */}
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ display: 'block', fontSize: typography.caption, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, marginBottom: 4 }}>GAME DATE</label>
                <input type="date" value={gameStatsModal.gameDate}
                  onChange={e => setGameStatsModal(p => p ? { ...p, gameDate: e.target.value } : null)}
                  style={{ width: '100%', padding: '8px 10px', background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, color: brand.text, fontSize: typography.bodySm }} />
              </div>
              {/* Opponent */}
              <div>
                <label style={{ display: 'block', fontSize: typography.caption, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, marginBottom: 4 }}>OPPONENT</label>
                <input type="text" placeholder="Team name" value={gameStatsModal.opponent}
                  onChange={e => setGameStatsModal(p => p ? { ...p, opponent: e.target.value } : null)}
                  style={{ width: '100%', padding: '8px 10px', background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, color: brand.text, fontSize: typography.bodySm }} />
              </div>
              {/* Result */}
              <div>
                <label style={{ display: 'block', fontSize: typography.caption, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, marginBottom: 4 }}>RESULT</label>
                <select value={gameStatsModal.result}
                  onChange={e => setGameStatsModal(p => p ? { ...p, result: e.target.value as GameStatsForm['result'] } : null)}
                  style={{ width: '100%', padding: '8px 10px', background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, color: brand.text, fontSize: typography.bodySm }}>
                  <option value="">—</option>
                  <option value="win">Win</option>
                  <option value="loss">Loss</option>
                  <option value="tie">Tie</option>
                  <option value="scrimmage">Scrimmage</option>
                </select>
              </div>
              {/* At Bats / Hits */}
              {(['atBats', 'hits', 'homeRuns', 'rbi'] as const).map(field => (
                <div key={field}>
                  <label style={{ display: 'block', fontSize: typography.caption, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, marginBottom: 4 }}>
                    {field === 'atBats' ? 'AT BATS' : field === 'hits' ? 'HITS' : field === 'homeRuns' ? 'HOME RUNS' : 'RBI'}
                  </label>
                  <input type="number" min="0" placeholder="0" value={gameStatsModal[field]}
                    onChange={e => setGameStatsModal(p => p ? { ...p, [field]: e.target.value } : null)}
                    style={{ width: '100%', padding: '8px 10px', background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, color: brand.text, fontSize: typography.bodySm }} />
                </div>
              ))}
              {/* Exit Velo */}
              <div>
                <label style={{ display: 'block', fontSize: typography.caption, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, marginBottom: 4 }}>AVG EXIT VELO (mph)</label>
                <input type="number" step="0.1" placeholder="e.g. 78.5" value={gameStatsModal.avgExitVelo}
                  onChange={e => setGameStatsModal(p => p ? { ...p, avgExitVelo: e.target.value } : null)}
                  style={{ width: '100%', padding: '8px 10px', background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, color: brand.text, fontSize: typography.bodySm }} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: typography.caption, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, marginBottom: 4 }}>PEAK EXIT VELO (mph)</label>
                <input type="number" step="0.1" placeholder="e.g. 85.0" value={gameStatsModal.peakExitVelo}
                  onChange={e => setGameStatsModal(p => p ? { ...p, peakExitVelo: e.target.value } : null)}
                  style={{ width: '100%', padding: '8px 10px', background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, color: brand.text, fontSize: typography.bodySm }} />
              </div>
              {/* Notes */}
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ display: 'block', fontSize: typography.caption, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, marginBottom: 4 }}>NOTES</label>
                <textarea rows={2} placeholder="Any observations…" value={gameStatsModal.notes}
                  onChange={e => setGameStatsModal(p => p ? { ...p, notes: e.target.value } : null)}
                  style={{ width: '100%', padding: '8px 10px', background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, color: brand.text, fontSize: typography.bodySm, resize: 'vertical' }} />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 20, justifyContent: 'flex-end' }}>
              <OButton variant="ghost" size="sm" onClick={() => setGameStatsModal(null)}>Cancel</OButton>
              <OButton variant="gold" size="sm" icon={gameStatsSaving ? Loader2 : Trophy} disabled={gameStatsSaving || !gameStatsModal.gameDate} onClick={saveGameStats}>
                {gameStatsSaving ? 'Saving…' : 'Save Game Stats'}
              </OButton>
            </div>
          </div>
        </>) : null}</OOverlay>

      <ConfirmDialog
        open={pendingConfirm !== null}
        onClose={() => setPendingConfirm(null)}
        onConfirm={() => {
          if (!pendingConfirm) return;
          if (pendingConfirm.kind === 'campaign') {
            void executeCampaign(pendingConfirm.recipients);
          } else {
            void executeSingleReengagement(pendingConfirm.member, pendingConfirm.type);
          }
        }}
        title={
          pendingConfirm?.kind === 'campaign'
            ? 'Launch Re-engagement Campaign?'
            : pendingConfirm?.type === 'free_session'
              ? 'Send Free Session Offer?'
              : 'Send Re-engagement Email?'
        }
        description={
          pendingConfirm?.kind === 'campaign'
            ? 'Review the recipient count and communication type before emailing families.'
            : 'Confirm recipient details before sending this email.'
        }
        details={
          pendingConfirm?.kind === 'campaign'
            ? [
                { label: 'Recipients', value: `${pendingConfirm.recipients.length} ${pendingConfirm.recipients.length === 1 ? 'family' : 'families'}` },
                { label: 'Communication', value: 'Re-engagement email' },
                { label: 'Last triggered', value: formatTimestamp(campaignLimit?.lastTriggeredAt ?? null) },
                {
                  label: 'Rate limit',
                  value: campaignLimit
                    ? `${campaignLimit.remaining} of ${campaignLimit.limit} sends remaining (10 min)`
                    : 'Max 3 launches per 10 minutes',
                },
              ]
            : pendingConfirm
              ? [
                  { label: 'Parent', value: pendingConfirm.member.parent },
                  { label: 'Email', value: pendingConfirm.member.parentEmail ?? '—' },
                  { label: 'Athlete', value: pendingConfirm.member.name },
                  {
                    label: 'Communication',
                    value: pendingConfirm.type === 'free_session' ? 'Free comeback session offer' : 'Re-engagement email',
                  },
                ]
              : undefined
        }
        warning={
          pendingConfirm?.kind === 'campaign' && campaignLimit && !campaignLimit.allowed
            ? `Campaign limit reached. Next send allowed at ${formatTimestamp(campaignLimit.nextAllowedAt)}.`
            : pendingConfirm?.kind === 'single' && pendingConfirm.type === 'free_session'
              ? 'This email promises a complimentary comeback session to the family and cannot be unsent.'
              : pendingConfirm?.kind === 'campaign'
                ? 'Emails are delivered immediately and cannot be recalled. Recipients emailed in the last 10 minutes are automatically skipped.'
                : undefined
        }
        confirmLabel={
          pendingConfirm?.kind === 'campaign'
            ? `Send to ${pendingConfirm.recipients.length} ${pendingConfirm.recipients.length === 1 ? 'Family' : 'Families'}`
            : pendingConfirm?.type === 'free_session'
              ? 'Send Free Session Offer'
              : 'Send Email'
        }
        confirmDisabled={pendingConfirm?.kind === 'campaign' && campaignLimit !== null && !campaignLimit.allowed}
      />

      <FlashToast message={toast} />
    </div>
  );
}
