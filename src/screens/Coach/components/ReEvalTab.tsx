import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { createReEvaluation, listReEvaluationsForKid, type ReEvaluation } from '@/api/reEvaluations';
import { useCoach } from '@/hooks/useCoach';
import { colors } from '@/theme';

import styles from './ReEvalTab.styles';

interface Props {
  kidId: string;
  locationId: string;
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function formatDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function ImprovementBadge({ evals }: { evals: ReEvaluation[] }) {
  if (evals.length < 2) return null;
  const latest = evals[0]?.avg_exit_velocity;
  const first  = evals[evals.length - 1]?.avg_exit_velocity;
  if (latest == null || first == null) return null;
  const delta = latest - first;
  const sign  = delta >= 0 ? '+' : '';
  return (
    <Text style={delta >= 0 ? styles.improvement : styles.decline}>
      {sign}{delta.toFixed(1)} mph avg EV since first eval
    </Text>
  );
}

export default function ReEvalTab({ kidId, locationId }: Props) {
  const { coach } = useCoach();
  const qc = useQueryClient();

  const { data: evals, isPending, isError, refetch, isFetching } = useQuery({
    queryKey: ['re-evaluations', kidId],
    queryFn: () => listReEvaluationsForKid(kidId),
    enabled: !!kidId,
  });

  const [showForm, setShowForm] = useState(false);
  const [evalDate, setEvalDate] = useState(today());
  const [avgEv, setAvgEv] = useState('');
  const [peakEv, setPeakEv] = useState('');
  const [notes, setNotes] = useState('');
  const [nextDate, setNextDate] = useState('');
  const [formError, setFormError] = useState('');

  const { mutate: save, isPending: saving } = useMutation({
    mutationFn: () => {
      if (!coach?.tenant_id) throw new Error('Coach profile not loaded.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(evalDate) || isNaN(Date.parse(`${evalDate}T00:00:00`))) {
        throw new Error('Enter a valid date (YYYY-MM-DD).');
      }
      return createReEvaluation({
        tenant_id: coach.tenant_id,
        kid_id: kidId,
        location_id: locationId,
        evaluated_on: evalDate,
        avg_exit_velocity: avgEv.trim() ? Number(avgEv) : null,
        peak_exit_velocity: peakEv.trim() ? Number(peakEv) : null,
        notes: notes.trim() || null,
        next_evaluation_date: nextDate.trim() && /^\d{4}-\d{2}-\d{2}$/.test(nextDate.trim()) ? nextDate.trim() : null,
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['re-evaluations', kidId] });
      setShowForm(false);
      setEvalDate(today());
      setAvgEv('');
      setPeakEv('');
      setNotes('');
      setNextDate('');
      setFormError('');
    },
    onError: (err: Error) => {
      setFormError(err.message);
    },
  });

  const count = evals?.length ?? 0;
  const latest = evals?.[0] ?? null;

  if (isPending) {
    return (
      <View style={styles.skeletonStack}>
        <View style={styles.skeleton} />
        <View style={styles.skeleton} />
      </View>
    );
  }

  if (isError) {
    return (
      <Pressable onPress={() => void refetch()} disabled={isFetching} style={styles.retry}>
        <Text style={styles.retryText}>Re-evaluations unavailable · Retry</Text>
      </Pressable>
    );
  }

  return (
    <View>
      <Text style={styles.count}>{count} RE-EVALUATION{count !== 1 ? 'S' : ''} ON FILE</Text>

      {count >= 2 && <ImprovementBadge evals={evals!} />}

      {latest?.next_evaluation_date && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>NEXT EVAL: {formatDate(latest.next_evaluation_date)}</Text>
        </View>
      )}

      {count > 0 && (
        <>
          <Text style={styles.section}>History</Text>
          {evals!.map((e) => (
            <View key={e.id} style={styles.card}>
              <Text style={styles.cardTitle}>{formatDate(e.evaluated_on)}</Text>
              {(e.avg_exit_velocity != null || e.peak_exit_velocity != null) && (
                <Text style={styles.cardMeta}>
                  {e.avg_exit_velocity != null ? `Avg EV: ${e.avg_exit_velocity} mph` : ''}
                  {e.avg_exit_velocity != null && e.peak_exit_velocity != null ? '  ·  ' : ''}
                  {e.peak_exit_velocity != null ? `Peak EV: ${e.peak_exit_velocity} mph` : ''}
                </Text>
              )}
              {e.notes ? <Text style={styles.cardMeta}>{e.notes}</Text> : null}
              {e.next_evaluation_date ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>NEXT: {formatDate(e.next_evaluation_date)}</Text>
                </View>
              ) : null}
            </View>
          ))}
        </>
      )}

      {count === 0 && !showForm && (
        <Text style={styles.helper}>No re-evaluations recorded for this athlete yet.</Text>
      )}

      {!showForm && (
        <Pressable
          style={styles.ghost}
          onPress={() => setShowForm(true)}
          accessibilityRole="button"
          accessibilityLabel="Add new re-evaluation"
        >
          <Text style={styles.ghostText}>+ New Re-Evaluation</Text>
        </Pressable>
      )}

      {showForm && (
        <View>
          <View style={styles.divider} />
          <Text style={styles.section}>New Re-Evaluation</Text>

          <Text style={styles.formSection}>DATE</Text>
          <TextInput
            value={evalDate}
            onChangeText={setEvalDate}
            editable={!saving}
            maxLength={10}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={colors.textMuted}
            style={styles.input}
            accessibilityLabel="Evaluation date"
          />

          <View style={styles.inline}>
            <View style={styles.half}>
              <Text style={styles.formSection}>AVG EV (MPH)</Text>
              <TextInput
                value={avgEv}
                onChangeText={setAvgEv}
                editable={!saving}
                maxLength={8}
                keyboardType="decimal-pad"
                placeholder="e.g. 72.5"
                placeholderTextColor={colors.textMuted}
                style={styles.input}
                accessibilityLabel="Average exit velocity"
              />
            </View>
            <View style={styles.half}>
              <Text style={styles.formSection}>PEAK EV (MPH)</Text>
              <TextInput
                value={peakEv}
                onChangeText={setPeakEv}
                editable={!saving}
                maxLength={8}
                keyboardType="decimal-pad"
                placeholder="e.g. 84.0"
                placeholderTextColor={colors.textMuted}
                style={styles.input}
                accessibilityLabel="Peak exit velocity"
              />
            </View>
          </View>

          <Text style={styles.formSection}>NOTES (OPTIONAL)</Text>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            editable={!saving}
            maxLength={5000}
            placeholder="Coaching observations"
            placeholderTextColor={colors.textMuted}
            multiline
            style={[styles.input, styles.multiline]}
            accessibilityLabel="Notes"
          />

          <Text style={styles.formSection}>NEXT EVAL DATE (OPTIONAL)</Text>
          <TextInput
            value={nextDate}
            onChangeText={setNextDate}
            editable={!saving}
            maxLength={10}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={colors.textMuted}
            style={styles.input}
            accessibilityLabel="Next evaluation date"
          />

          {!!formError && (
            <Text accessibilityRole="alert" style={styles.error}>{formError}</Text>
          )}

          <Pressable
            style={[styles.primary, saving && styles.disabled]}
            disabled={saving}
            onPress={() => { setFormError(''); save(); }}
            accessibilityRole="button"
          >
            <Text style={styles.primaryText}>{saving ? 'Saving…' : 'Save Re-Evaluation'}</Text>
          </Pressable>

          <Pressable
            style={styles.ghost}
            disabled={saving}
            onPress={() => { setShowForm(false); setFormError(''); }}
            accessibilityRole="button"
          >
            <Text style={styles.ghostText}>Cancel</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
