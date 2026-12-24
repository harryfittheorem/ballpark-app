'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { Phone, Mail, MessageSquare, Users, Plus, Check, Clock, ChevronDown, ChevronUp } from 'lucide-react';

type NoteType = 'call' | 'email' | 'sms' | 'meeting';
type Outcome = 'interested' | 'not_interested' | 'follow_up' | 'no_answer' | null;

interface CallNote {
  id: string;
  note_type: NoteType;
  body: string;
  outcome: Outcome;
  created_at: string;
}

interface ActionItem {
  id: string;
  title: string;
  due_date: string | null;
  completed: boolean;
  completed_at: string | null;
  created_at: string;
}

const NOTE_ICONS: Record<NoteType, React.ElementType> = {
  call: Phone,
  email: Mail,
  sms: MessageSquare,
  meeting: Users,
};

const OUTCOME_LABELS: Record<string, string> = {
  interested: 'Interested',
  not_interested: 'Not Interested',
  follow_up: 'Follow Up',
  no_answer: 'No Answer',
};

const OUTCOME_COLORS: Record<string, string> = {
  interested: brand.success,
  not_interested: brand.danger,
  follow_up: brand.warning,
  no_answer: brand.textMuted,
};

function formatDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function CallNotesPanel({ contactId, locationId }: { contactId: string; locationId: string }) {
  const supabase = createClient();
  const [tenantId, setTenantId] = useState<string | null>(null);
  const [notes, setNotes] = useState<CallNote[]>([]);
  const [actions, setActions] = useState<ActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [addingNote, setAddingNote] = useState(false);
  const [addingTask, setAddingTask] = useState(false);
  const [noteForm, setNoteForm] = useState<{ type: NoteType; outcome: Outcome; body: string }>({ type: 'call', outcome: null, body: '' });
  const [taskForm, setTaskForm] = useState<{ title: string; dueDate: string }>({ title: '', dueDate: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (tid: string) => {
    const [notesRes, actionsRes] = await Promise.all([
      supabase.from('crm_lead_notes').select('*').eq('tenant_id', tid).eq('contact_id', contactId).order('created_at', { ascending: false }),
      supabase.from('crm_action_items').select('*').eq('tenant_id', tid).eq('contact_id', contactId).order('completed').order('due_date', { ascending: true, nullsFirst: false }),
    ]);
    if (notesRes.error || actionsRes.error) setError('Call notes and tasks could not be loaded. Check that your account has access to this location, then try again.');
    else setError(null);
    setNotes((notesRes.data ?? []) as CallNote[]);
    setActions((actionsRes.data ?? []) as ActionItem[]);
    setLoading(false);
  }, [supabase, contactId]);

  useEffect(() => {
    supabase.from('locations').select('tenant_id').eq('id', locationId).single().then(({ data, error: lookupError }) => {
      if (data?.tenant_id) { setTenantId(data.tenant_id); void load(data.tenant_id); }
      else {
        if (lookupError) setError('Call notes and tasks could not be loaded. Check that your account has access to this location, then try again.');
        setLoading(false);
      }
    });
  }, [supabase, locationId, load]);

  async function saveNote() {
    if (!tenantId || !noteForm.body.trim()) return;
    setSaving(true);
    const { data: { user } } = await supabase.auth.getUser();
    const { error: insertError } = await supabase.from('crm_lead_notes').insert({
      tenant_id: tenantId, contact_id: contactId,
      note_type: noteForm.type, body: noteForm.body.trim(), outcome: noteForm.outcome,
      created_by: user?.id ?? null,
    });
    setSaving(false);
    if (insertError) { setError('The note was not saved. Check that your account has access to this location, then try again.'); return; }
    setNoteForm({ type: 'call', outcome: null, body: '' });
    setAddingNote(false);
    void load(tenantId);
  }

  async function saveTask() {
    if (!tenantId || !taskForm.title.trim()) return;
    setSaving(true);
    const { data: { user } } = await supabase.auth.getUser();
    const { error: insertError } = await supabase.from('crm_action_items').insert({
      tenant_id: tenantId, contact_id: contactId,
      title: taskForm.title.trim(), due_date: taskForm.dueDate || null,
      created_by: user?.id ?? null,
    });
    setSaving(false);
    if (insertError) { setError('The task was not saved. Check that your account has access to this location, then try again.'); return; }
    setTaskForm({ title: '', dueDate: '' });
    setAddingTask(false);
    void load(tenantId);
  }

  async function toggleTask(item: ActionItem) {
    if (!tenantId) return;
    const { error: updateError } = await supabase.from('crm_action_items').update({
      completed: !item.completed,
      completed_at: !item.completed ? new Date().toISOString() : null,
    }).eq('id', item.id);
    if (updateError) { setError('The task was not updated. Check that your account has access to this location, then try again.'); return; }
    void load(tenantId);
  }

  if (loading) return <div style={{ padding: 24, color: brand.textMuted, fontSize: 13 }}>Loading…</div>;

  return (
    <div style={{ padding: '16px 20px' }}>
      {error && <div role="alert" style={{ marginBottom: 16, padding: '10px 12px', borderRadius: 8, border: `1px solid ${brand.danger}`, color: brand.danger, fontSize: 13 }}>{error}</div>}
      {/* Call Notes */}
      <div style={{ marginBottom: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.8, fontFamily: fonts.display }}>
            Call Notes ({notes.length})
          </div>
          <button
            onClick={() => setAddingNote(v => !v)}
            style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 6, border: `1px solid ${brand.border}`, background: brand.surface, color: brand.gold, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: fonts.display }}
          >
            {addingNote ? <ChevronUp size={12} /> : <Plus size={12} />}
            {addingNote ? 'Cancel' : 'Log Call'}
          </button>
        </div>

        {addingNote && (
          <div style={{ background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, padding: 14, marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
              <div style={{ flex: 1 }}>
                <label style={labelStyle}>Type</label>
                <select value={noteForm.type} onChange={e => setNoteForm(f => ({ ...f, type: e.target.value as NoteType }))} style={selectStyle}>
                  <option value="call">Call</option>
                  <option value="email">Email</option>
                  <option value="sms">SMS</option>
                  <option value="meeting">Meeting</option>
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label style={labelStyle}>Outcome</label>
                <select value={noteForm.outcome ?? ''} onChange={e => setNoteForm(f => ({ ...f, outcome: (e.target.value || null) as Outcome }))} style={selectStyle}>
                  <option value="">No outcome</option>
                  <option value="interested">Interested</option>
                  <option value="not_interested">Not Interested</option>
                  <option value="follow_up">Follow Up</option>
                  <option value="no_answer">No Answer</option>
                </select>
              </div>
            </div>
            <label style={labelStyle}>Notes</label>
            <textarea
              value={noteForm.body}
              onChange={e => setNoteForm(f => ({ ...f, body: e.target.value }))}
              placeholder="What was discussed…"
              rows={3}
              style={{ ...selectStyle, resize: 'vertical', width: '100%', boxSizing: 'border-box' }}
            />
            <button
              onClick={saveNote}
              disabled={saving || !noteForm.body.trim()}
              style={{ marginTop: 8, padding: '6px 14px', borderRadius: 6, border: 'none', background: brand.goldDeep, color: brand.darker, fontSize: 12, fontWeight: 700, cursor: 'pointer', opacity: saving || !noteForm.body.trim() ? 0.5 : 1 }}
            >
              {saving ? 'Saving…' : 'Save Note'}
            </button>
          </div>
        )}

        {notes.length === 0 ? (
          <div style={{ padding: '16px 0', color: brand.textMuted, fontSize: 12 }}>No call notes yet. Log a call above.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {notes.map(note => {
              const Icon = NOTE_ICONS[note.note_type];
              return (
                <div key={note.id} style={{ background: brand.surface, border: `1px solid ${brand.border}`, borderRadius: 8, padding: '10px 14px', display: 'flex', gap: 10 }}>
                  <div style={{ width: 28, height: 28, borderRadius: 6, background: `${withAlpha(brand.gold, '15')}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <Icon size={13} color={brand.goldDeep} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 3 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'capitalize' }}>{note.note_type}</span>
                      {note.outcome && (
                        <span style={{ fontSize: 12, fontWeight: 700, padding: '1px 6px', borderRadius: 10, background: `${withAlpha(OUTCOME_COLORS[note.outcome] ?? brand.textMuted, '20')}`, color: OUTCOME_COLORS[note.outcome] ?? brand.textMuted }}>
                          {OUTCOME_LABELS[note.outcome] ?? note.outcome}
                        </span>
                      )}
                      <span style={{ fontSize: 12, color: brand.textMuted, marginLeft: 'auto' }}>{formatDate(note.created_at)}</span>
                    </div>
                    <div style={{ fontSize: 12, color: brand.text, lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{note.body}</div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Action Items */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.8, fontFamily: fonts.display }}>
            Tasks ({actions.filter(a => !a.completed).length} open)
          </div>
          <button
            onClick={() => setAddingTask(v => !v)}
            style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 6, border: `1px solid ${brand.border}`, background: brand.surface, color: brand.gold, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: fonts.display }}
          >
            {addingTask ? <ChevronUp size={12} /> : <Plus size={12} />}
            {addingTask ? 'Cancel' : 'Add Task'}
          </button>
        </div>

        {addingTask && (
          <div style={{ background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, padding: 14, marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
              <div style={{ flex: 2 }}>
                <label style={labelStyle}>Task</label>
                <input
                  value={taskForm.title}
                  onChange={e => setTaskForm(f => ({ ...f, title: e.target.value }))}
                  placeholder="e.g. Send follow-up email"
                  style={{ ...selectStyle, width: '100%', boxSizing: 'border-box' }}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={labelStyle}>Due Date</label>
                <input type="date" value={taskForm.dueDate} onChange={e => setTaskForm(f => ({ ...f, dueDate: e.target.value }))} style={{ ...selectStyle, width: '100%', boxSizing: 'border-box' }} />
              </div>
            </div>
            <button
              onClick={saveTask}
              disabled={saving || !taskForm.title.trim()}
              style={{ padding: '6px 14px', borderRadius: 6, border: 'none', background: brand.goldDeep, color: brand.darker, fontSize: 12, fontWeight: 700, cursor: 'pointer', opacity: saving || !taskForm.title.trim() ? 0.5 : 1 }}
            >
              {saving ? 'Saving…' : 'Add Task'}
            </button>
          </div>
        )}

        {actions.length === 0 ? (
          <div style={{ padding: '16px 0', color: brand.textMuted, fontSize: 12 }}>No tasks yet. Add one above.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {actions.map(item => (
              <div key={item.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 12px', background: brand.surface, border: `1px solid ${brand.border}`, borderRadius: 7, opacity: item.completed ? 0.6 : 1 }}>
                <button
                  onClick={() => toggleTask(item)}
                  style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${item.completed ? brand.success : brand.border}`, background: item.completed ? brand.success : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0, marginTop: 1 }}
                >
                  {item.completed && <Check size={10} color="#fff" />}
                </button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: brand.text, textDecoration: item.completed ? 'line-through' : 'none' }}>{item.title}</div>
                  {item.due_date && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 2, fontSize: 12, color: brand.textMuted }}>
                      <Clock size={10} />
                      Due {new Date(item.due_date + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const labelStyle: React.CSSProperties = { display: 'block', fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 4, fontFamily: fonts.display };
const selectStyle: React.CSSProperties = { padding: '6px 8px', borderRadius: 6, border: `1px solid ${brand.border}`, background: brand.surface, color: brand.text, fontSize: 12, fontFamily: fonts.body, width: '100%' };
