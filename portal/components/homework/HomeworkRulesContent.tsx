'use client';

import { useState } from 'react';
import { BookOpen, Edit2, Plus, RotateCcw, Sparkles, Trash2, Video, X } from 'lucide-react';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { Chip, FlashToast, OButton, OCard, OOverlay, PageHeader } from '@/components/owner/ui';
import type {
  HomeworkPromptDrill,
  HomeworkPromptOption,
  HomeworkPromptType,
  HomeworkRulesPayload,
  HomeworkSessionRule,
} from '@/lib/homeworkRules';

type TabKey = 'sessions' | 'worked_on' | 'struggling_with';

type SessionRuleForm = {
  id: string | null;
  session_number: string;
  title: string;
  description: string;
  duration_estimate_minutes: string;
  point_reward: string;
  training_video_id: string;
  is_active: boolean;
};

type PromptOptionForm = {
  id: string | null;
  prompt_type: HomeworkPromptType;
  label: string;
  is_active: boolean;
};

type PromptDrillForm = {
  id: string | null;
  option_id: string;
  option_label: string;
  title: string;
  description: string;
  duration_estimate_minutes: string;
  point_reward: string;
  training_video_id: string;
  is_active: boolean;
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '9px 12px',
  border: `1px solid ${brand.border}`,
  borderRadius: 7,
  fontSize: 13,
  color: brand.text,
  background: brand.surface,
  fontFamily: fonts.body,
  outline: 'none',
  boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: brand.textMuted,
  letterSpacing: 0.5,
  textTransform: 'uppercase',
  marginBottom: 5,
  display: 'block',
};

function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <OOverlay zIndex={200} onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 520,
          maxWidth: '94vw',
          background: brand.surface,
          borderRadius: 12,
          border: `1px solid ${brand.border}`,
          boxShadow: '0 16px 48px rgba(0,0,0,0.22)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '16px 22px',
            borderBottom: `1px solid ${brand.border}`,
          }}
        >
          <div style={{ fontSize: 16, fontWeight: 700, fontFamily: fonts.display }}>{title}</div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}
          >
            <X size={16} color={brand.textMuted} />
          </button>
        </div>
        {children}
      </div>
    </OOverlay>
  );
}

function Toggle({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      title={active ? 'Active — click to pause' : 'Paused — click to activate'}
      style={{
        width: 40,
        height: 22,
        borderRadius: 11,
        border: 'none',
        background: active ? brand.success : brand.border,
        position: 'relative',
        cursor: 'pointer',
        flexShrink: 0,
        transition: 'background 0.18s',
      }}
    >
      <span
        style={{
          position: 'absolute',
          top: 2,
          left: active ? 20 : 2,
          width: 18,
          height: 18,
          borderRadius: 9,
          background: brand.white,
          boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
          transition: 'left 0.18s',
        }}
      />
    </button>
  );
}

export function HomeworkRulesContent({ initialData }: { initialData: HomeworkRulesPayload }) {
  const [data, setData] = useState<HomeworkRulesPayload>(initialData);
  const [tab, setTab] = useState<TabKey>('sessions');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null);

  const [sessionModal, setSessionModal] = useState<SessionRuleForm | null>(null);
  const [optionModal, setOptionModal] = useState<PromptOptionForm | null>(null);
  const [drillModal, setDrillModal] = useState<PromptDrillForm | null>(null);

  const videoTitleById = new Map(data.trainingVideos.map((v) => [v.id, v.title]));

  function flash(msg: string, kind: 'ok' | 'err' = 'ok') {
    setToast({ msg, kind });
    setTimeout(() => setToast(null), 3200);
  }

  async function mutate(payload: Record<string, unknown>, successMsg: string): Promise<boolean> {
    setBusy(true);
    try {
      const res = await fetch('/api/owner/homework-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as HomeworkRulesPayload & { error?: string };
      if (!res.ok) {
        flash(json.error ?? 'Could not save changes', 'err');
        return false;
      }
      setData(json);
      flash(successMsg, 'ok');
      return true;
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Network error', 'err');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const workedOnOptions = data.promptOptions.filter((o) => o.prompt_type === 'worked_on');
  const strugglingOptions = data.promptOptions.filter((o) => o.prompt_type === 'struggling_with');

  const activePromptType: HomeworkPromptType = tab === 'struggling_with' ? 'struggling_with' : 'worked_on';
  const visibleOptions = tab === 'struggling_with' ? strugglingOptions : workedOnOptions;

  async function handleSaveSessionRule(e: React.FormEvent) {
    e.preventDefault();
    if (!sessionModal) return;
    const ok = await mutate(
      {
        action: sessionModal.id ? 'update_session_rule' : 'create_session_rule',
        id: sessionModal.id ?? undefined,
        session_number: Number(sessionModal.session_number),
        title: sessionModal.title,
        description: sessionModal.description || null,
        duration_estimate_minutes: sessionModal.duration_estimate_minutes
          ? Number(sessionModal.duration_estimate_minutes)
          : null,
        point_reward: Number(sessionModal.point_reward || 0),
        training_video_id: sessionModal.training_video_id || null,
        is_active: sessionModal.is_active,
      },
      sessionModal.id ? 'Session rule updated' : 'Session rule added',
    );
    if (ok) setSessionModal(null);
  }

  async function handleSaveOption(e: React.FormEvent) {
    e.preventDefault();
    if (!optionModal) return;
    const ok = await mutate(
      {
        action: optionModal.id ? 'update_prompt_option' : 'create_prompt_option',
        id: optionModal.id ?? undefined,
        prompt_type: optionModal.prompt_type,
        label: optionModal.label,
        is_active: optionModal.is_active,
      },
      optionModal.id ? 'Dropdown option updated' : 'Dropdown option added',
    );
    if (ok) setOptionModal(null);
  }

  async function handleSaveDrill(e: React.FormEvent) {
    e.preventDefault();
    if (!drillModal) return;
    const ok = await mutate(
      {
        action: drillModal.id ? 'update_prompt_drill' : 'create_prompt_drill',
        id: drillModal.id ?? undefined,
        option_id: drillModal.option_id,
        title: drillModal.title,
        description: drillModal.description || null,
        duration_estimate_minutes: drillModal.duration_estimate_minutes
          ? Number(drillModal.duration_estimate_minutes)
          : null,
        point_reward: Number(drillModal.point_reward || 0),
        training_video_id: drillModal.training_video_id || null,
        is_active: drillModal.is_active,
      },
      drillModal.id ? 'Mapped drill updated' : 'Mapped drill added',
    );
    if (ok) setDrillModal(null);
  }

  function openNewSessionRule() {
    const maxSession = data.sessionRules.reduce((m, r) => Math.max(m, r.session_number), 0);
    setSessionModal({
      id: null,
      session_number: String(maxSession + 1),
      title: '',
      description: '',
      duration_estimate_minutes: '15',
      point_reward: '25',
      training_video_id: '',
      is_active: true,
    });
  }

  function openEditSessionRule(rule: HomeworkSessionRule) {
    setSessionModal({
      id: rule.id,
      session_number: String(rule.session_number),
      title: rule.title,
      description: rule.description ?? '',
      duration_estimate_minutes: rule.duration_estimate_minutes != null ? String(rule.duration_estimate_minutes) : '',
      point_reward: String(rule.point_reward),
      training_video_id: rule.training_video_id ?? '',
      is_active: rule.is_active,
    });
  }

  function openNewOption(promptType: HomeworkPromptType) {
    setOptionModal({
      id: null,
      prompt_type: promptType,
      label: '',
      is_active: true,
    });
  }

  function openEditOption(opt: HomeworkPromptOption) {
    setOptionModal({
      id: opt.id,
      prompt_type: opt.prompt_type,
      label: opt.label,
      is_active: opt.is_active,
    });
  }

  function openNewDrill(opt: HomeworkPromptOption) {
    setDrillModal({
      id: null,
      option_id: opt.id,
      option_label: opt.label,
      title: '',
      description: '',
      duration_estimate_minutes: '15',
      point_reward: '25',
      training_video_id: '',
      is_active: true,
    });
  }

  function openEditDrill(opt: HomeworkPromptOption, drill: HomeworkPromptDrill) {
    setDrillModal({
      id: drill.id,
      option_id: opt.id,
      option_label: opt.label,
      title: drill.title,
      description: drill.description ?? '',
      duration_estimate_minutes: drill.duration_estimate_minutes != null ? String(drill.duration_estimate_minutes) : '',
      point_reward: String(drill.point_reward),
      training_video_id: drill.training_video_id ?? '',
      is_active: drill.is_active,
    });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {toast ? <FlashToast message={toast.msg} tone={toast.kind === 'err' ? 'danger' : 'success'} /> : null}

      <PageHeader
        title="Automated Homework Rules"
        subtitle="Configure drills assigned automatically by completed session number and athlete self-check answers in the Data tab."
        actions={
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <OButton
              variant="secondary"
              size="sm"
              icon={RotateCcw}
              disabled={busy}
              onClick={() => void mutate({ action: 'seed_defaults' }, 'Starter defaults restored where missing')}
            >
              Restore Starter Defaults
            </OButton>
            {tab === 'sessions' ? (
              <OButton variant="primary" size="sm" icon={Plus} disabled={busy} onClick={openNewSessionRule}>
                Add Session Rule
              </OButton>
            ) : (
              <OButton
                variant="primary"
                size="sm"
                icon={Plus}
                disabled={busy}
                onClick={() => openNewOption(activePromptType)}
              >
                Add Dropdown Option
              </OButton>
            )}
          </div>
        }
      />

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {(
          [
            { key: 'sessions', label: `Session Milestones (${data.sessionRules.length})` },
            { key: 'worked_on', label: `What did you work on? (${workedOnOptions.length})` },
            { key: 'struggling_with', label: `What are you struggling with? (${strugglingOptions.length})` },
          ] as { key: TabKey; label: string }[]
        ).map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              style={{
                padding: '9px 16px',
                borderRadius: 999,
                border: `1px solid ${active ? brand.gold : brand.border}`,
                background: active ? withAlpha(brand.gold, '24') : brand.surface,
                color: active ? brand.gold : brand.text,
                fontFamily: fonts.body,
                fontSize: 13,
                fontWeight: active ? 700 : 500,
                cursor: 'pointer',
              }}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Session Milestones Tab */}
      {tab === 'sessions' ? (
        <OCard style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, fontFamily: fonts.display }}>
                Session-Number Drill Assignments
              </div>
              <div style={{ fontSize: 13, color: brand.textMuted, marginTop: 2 }}>
                Athletes automatically receive active drills when their completed session count reaches each milestone.
              </div>
            </div>
          </div>

          {data.sessionRules.length === 0 ? (
            <div style={{ padding: '32px 16px', textAlign: 'center', color: brand.textMuted, fontSize: 13 }}>
              No session rules yet. Add one or click &ldquo;Restore Starter Defaults&rdquo;.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {data.sessionRules.map((rule) => (
                <div
                  key={rule.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                    padding: '14px 16px',
                    borderRadius: 10,
                    border: `1px solid ${brand.border}`,
                    background: rule.is_active ? brand.surface : withAlpha(brand.border, '40'),
                    opacity: rule.is_active ? 1 : 0.7,
                  }}
                >
                  <div
                    style={{
                      minWidth: 84,
                      padding: '6px 10px',
                      borderRadius: 8,
                      background: withAlpha(brand.gold, '24'),
                      border: `1px solid ${withAlpha(brand.gold, '59')}`,
                      textAlign: 'center',
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 700, color: brand.gold, textTransform: 'uppercase' }}>
                      Session
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 800, fontFamily: fonts.display, color: brand.text }}>
                      #{rule.session_number}
                    </div>
                  </div>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 14, fontWeight: 700, color: brand.text }}>{rule.title}</span>
                      {rule.duration_estimate_minutes ? (
                        <Chip color="default">{rule.duration_estimate_minutes} min</Chip>
                      ) : null}
                      <Chip color="gold">+{rule.point_reward} pts</Chip>
                      {rule.training_video_id && videoTitleById.get(rule.training_video_id) ? (
                        <Chip color="info">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Video size={11} />
                            {videoTitleById.get(rule.training_video_id)}
                          </span>
                        </Chip>
                      ) : null}
                    </div>
                    {rule.description ? (
                      <div style={{ fontSize: 12.5, color: brand.textMuted, marginTop: 4, lineHeight: 1.45 }}>
                        {rule.description}
                      </div>
                    ) : null}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Toggle
                      active={rule.is_active}
                      onToggle={() =>
                        void mutate(
                          { action: 'update_session_rule', id: rule.id, is_active: !rule.is_active },
                          rule.is_active ? 'Session rule paused' : 'Session rule activated',
                        )
                      }
                    />
                    <button
                      type="button"
                      onClick={() => openEditSessionRule(rule)}
                      title="Edit session rule"
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6 }}
                    >
                      <Edit2 size={15} color={brand.textMuted} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void mutate({ action: 'delete_session_rule', id: rule.id }, 'Session rule deleted')
                      }
                      title="Delete session rule"
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6 }}
                    >
                      <Trash2 size={15} color={brand.danger} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </OCard>
      ) : (
        /* Prompt Options + Mapped Drills Tabs */
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <OCard style={{ padding: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Sparkles size={18} color={brand.gold} />
              <div>
                <div style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.display }}>
                  {tab === 'worked_on' ? 'Dropdown 1: "What did you work on?"' : 'Dropdown 2: "What are you struggling with?"'}
                </div>
                <div style={{ fontSize: 12.5, color: brand.textMuted }}>
                  When an athlete chooses an option in the mobile Data → Homework tab, all active drills mapped below are surfaced and assigned immediately.
                </div>
              </div>
            </div>
          </OCard>

          {visibleOptions.length === 0 ? (
            <OCard style={{ padding: 32, textAlign: 'center', color: brand.textMuted, fontSize: 13 }}>
              No options configured for this dropdown yet. Add an option or click &ldquo;Restore Starter Defaults&rdquo;.
            </OCard>
          ) : (
            visibleOptions.map((opt) => (
              <OCard key={opt.id} style={{ padding: 18 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    paddingBottom: 12,
                    borderBottom: `1px solid ${brand.border}`,
                    marginBottom: 12,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <BookOpen size={16} color={brand.gold} />
                    <span style={{ fontSize: 15, fontWeight: 700, fontFamily: fonts.display }}>{opt.label}</span>
                    <Chip color={opt.drills.length > 0 ? 'gold' : 'default'}>
                      {opt.drills.length} {opt.drills.length === 1 ? 'drill' : 'drills'}
                    </Chip>
                    {!opt.is_active ? <Chip color="default">Paused</Chip> : null}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <OButton variant="secondary" size="sm" icon={Plus} disabled={busy} onClick={() => openNewDrill(opt)}>
                      Map Drill
                    </OButton>
                    <Toggle
                      active={opt.is_active}
                      onToggle={() =>
                        void mutate(
                          { action: 'update_prompt_option', id: opt.id, is_active: !opt.is_active },
                          opt.is_active ? 'Option paused' : 'Option activated',
                        )
                      }
                    />
                    <button
                      type="button"
                      onClick={() => openEditOption(opt)}
                      title="Edit option"
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6 }}
                    >
                      <Edit2 size={15} color={brand.textMuted} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void mutate({ action: 'delete_prompt_option', id: opt.id }, 'Dropdown option deleted')
                      }
                      title="Delete option"
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6 }}
                    >
                      <Trash2 size={15} color={brand.danger} />
                    </button>
                  </div>
                </div>

                {opt.drills.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: brand.textMuted, padding: '8px 4px' }}>
                    No drills mapped to this option yet. Click &ldquo;Map Drill&rdquo; to attach homework.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {opt.drills.map((drill) => (
                      <div
                        key={drill.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          padding: '10px 12px',
                          borderRadius: 8,
                          background: withAlpha(brand.border, '33'),
                          opacity: drill.is_active ? 1 : 0.65,
                        }}
                      >
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 13.5, fontWeight: 600, color: brand.text }}>{drill.title}</span>
                            {drill.duration_estimate_minutes ? (
                              <Chip color="default">{drill.duration_estimate_minutes} min</Chip>
                            ) : null}
                            <Chip color="gold">+{drill.point_reward} pts</Chip>
                            {drill.training_video_id && videoTitleById.get(drill.training_video_id) ? (
                              <Chip color="info">
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                  <Video size={11} />
                                  {videoTitleById.get(drill.training_video_id)}
                                </span>
                              </Chip>
                            ) : null}
                          </div>
                          {drill.description ? (
                            <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 3 }}>{drill.description}</div>
                          ) : null}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <Toggle
                            active={drill.is_active}
                            onToggle={() =>
                              void mutate(
                                { action: 'update_prompt_drill', id: drill.id, is_active: !drill.is_active },
                                drill.is_active ? 'Mapped drill paused' : 'Mapped drill activated',
                              )
                            }
                          />
                          <button
                            type="button"
                            onClick={() => openEditDrill(opt, drill)}
                            title="Edit drill"
                            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 5 }}
                          >
                            <Edit2 size={14} color={brand.textMuted} />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void mutate({ action: 'delete_prompt_drill', id: drill.id }, 'Mapped drill deleted')
                            }
                            title="Delete drill"
                            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 5 }}
                          >
                            <Trash2 size={14} color={brand.danger} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </OCard>
            ))
          )}
        </div>
      )}

      {/* Session Rule Modal */}
      {sessionModal ? (
        <ModalShell
          title={sessionModal.id ? 'Edit Session Milestone Rule' : 'Add Session Milestone Rule'}
          onClose={() => setSessionModal(null)}
        >
          <form onSubmit={handleSaveSessionRule} style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12 }}>
              <div>
                <label style={labelStyle}>Session #</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  required
                  style={inputStyle}
                  value={sessionModal.session_number}
                  onChange={(e) => setSessionModal({ ...sessionModal, session_number: e.target.value })}
                />
              </div>
              <div>
                <label style={labelStyle}>Drill Title</label>
                <input
                  type="text"
                  maxLength={120}
                  required
                  placeholder="e.g. Inside-Out Bat Path Drill"
                  style={inputStyle}
                  value={sessionModal.title}
                  onChange={(e) => setSessionModal({ ...sessionModal, title: e.target.value })}
                />
              </div>
            </div>

            <div>
              <label style={labelStyle}>Instructions / Description</label>
              <textarea
                rows={3}
                placeholder="Reps, cues, and focus points for the athlete..."
                style={{ ...inputStyle, resize: 'vertical' }}
                value={sessionModal.description}
                onChange={(e) => setSessionModal({ ...sessionModal, description: e.target.value })}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <label style={labelStyle}>Est. Minutes</label>
                <input
                  type="number"
                  min={1}
                  max={240}
                  placeholder="15"
                  style={inputStyle}
                  value={sessionModal.duration_estimate_minutes}
                  onChange={(e) => setSessionModal({ ...sessionModal, duration_estimate_minutes: e.target.value })}
                />
              </div>
              <div>
                <label style={labelStyle}>Point Reward</label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  required
                  style={inputStyle}
                  value={sessionModal.point_reward}
                  onChange={(e) => setSessionModal({ ...sessionModal, point_reward: e.target.value })}
                />
              </div>
            </div>

            {data.trainingVideos.length > 0 ? (
              <div>
                <label style={labelStyle}>Linked Drill Video (Optional)</label>
                <select
                  style={inputStyle}
                  value={sessionModal.training_video_id}
                  onChange={(e) => setSessionModal({ ...sessionModal, training_video_id: e.target.value })}
                >
                  <option value="">None</option>
                  {data.trainingVideos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title} ({v.category})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
              <OButton variant="secondary" size="sm" onClick={() => setSessionModal(null)}>
                Cancel
              </OButton>
              <OButton variant="primary" size="sm" type="submit" disabled={busy}>
                {sessionModal.id ? 'Save Rule' : 'Add Rule'}
              </OButton>
            </div>
          </form>
        </ModalShell>
      ) : null}

      {/* Prompt Option Modal */}
      {optionModal ? (
        <ModalShell
          title={optionModal.id ? 'Edit Dropdown Option' : 'Add Dropdown Option'}
          onClose={() => setOptionModal(null)}
        >
          <form onSubmit={handleSaveOption} style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label style={labelStyle}>
                {optionModal.prompt_type === 'worked_on'
                  ? 'Topic ("What did you work on?")'
                  : 'Struggle ("What are you struggling with?")'}
              </label>
              <input
                type="text"
                maxLength={120}
                required
                placeholder={
                  optionModal.prompt_type === 'worked_on'
                    ? 'e.g. Opposite Field Hitting'
                    : 'e.g. Rolling Over / Ground Balls'
                }
                style={inputStyle}
                value={optionModal.label}
                onChange={(e) => setOptionModal({ ...optionModal, label: e.target.value })}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
              <OButton variant="secondary" size="sm" onClick={() => setOptionModal(null)}>
                Cancel
              </OButton>
              <OButton variant="primary" size="sm" type="submit" disabled={busy}>
                {optionModal.id ? 'Save Option' : 'Add Option'}
              </OButton>
            </div>
          </form>
        </ModalShell>
      ) : null}

      {/* Mapped Drill Modal */}
      {drillModal ? (
        <ModalShell
          title={`${drillModal.id ? 'Edit' : 'Map'} Drill for "${drillModal.option_label}"`}
          onClose={() => setDrillModal(null)}
        >
          <form onSubmit={handleSaveDrill} style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label style={labelStyle}>Drill Title</label>
              <input
                type="text"
                maxLength={120}
                required
                placeholder="e.g. High-Tee Flat Barrel Path Drill"
                style={inputStyle}
                value={drillModal.title}
                onChange={(e) => setDrillModal({ ...drillModal, title: e.target.value })}
              />
            </div>

            <div>
              <label style={labelStyle}>Instructions / Description</label>
              <textarea
                rows={3}
                placeholder="Reps, cues, and focus points for the athlete..."
                style={{ ...inputStyle, resize: 'vertical' }}
                value={drillModal.description}
                onChange={(e) => setDrillModal({ ...drillModal, description: e.target.value })}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <label style={labelStyle}>Est. Minutes</label>
                <input
                  type="number"
                  min={1}
                  max={240}
                  placeholder="15"
                  style={inputStyle}
                  value={drillModal.duration_estimate_minutes}
                  onChange={(e) => setDrillModal({ ...drillModal, duration_estimate_minutes: e.target.value })}
                />
              </div>
              <div>
                <label style={labelStyle}>Point Reward</label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  required
                  style={inputStyle}
                  value={drillModal.point_reward}
                  onChange={(e) => setDrillModal({ ...drillModal, point_reward: e.target.value })}
                />
              </div>
            </div>

            {data.trainingVideos.length > 0 ? (
              <div>
                <label style={labelStyle}>Linked Drill Video (Optional)</label>
                <select
                  style={inputStyle}
                  value={drillModal.training_video_id}
                  onChange={(e) => setDrillModal({ ...drillModal, training_video_id: e.target.value })}
                >
                  <option value="">None</option>
                  {data.trainingVideos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title} ({v.category})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
              <OButton variant="secondary" size="sm" onClick={() => setDrillModal(null)}>
                Cancel
              </OButton>
              <OButton variant="primary" size="sm" type="submit" disabled={busy}>
                {drillModal.id ? 'Save Drill' : 'Map Drill'}
              </OButton>
            </div>
          </form>
        </ModalShell>
      ) : null}
    </div>
  );
}
