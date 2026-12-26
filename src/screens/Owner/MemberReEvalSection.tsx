import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { formatIsoDateShort, parseIsoDate, toLocalIsoDate } from '@/owner/memberDetail';
import type { MemberMeasurement } from '@/owner/types';
import { fontFamilies } from '@/theme';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';

import { Pill, Sheet } from './chrome';

export function MemberReEvalSection({
  memberName,
  measurements,
  measurementCount,
  daysSinceLastMeasurement,
  bestPeakEv,
  bestDistanceFt,
  saving,
  error,
  onLogReEval,
}: {
  memberName: string;
  measurements: MemberMeasurement[];
  measurementCount: number;
  daysSinceLastMeasurement: number | null;
  bestPeakEv: number | null;
  bestDistanceFt: number | null;
  saving: boolean;
  error: string | null;
  onLogReEval: (payload: {
    recorded_on: string;
    average_ev: number;
    peak_ev: number;
    unit: 'mph' | 'km/h';
    source: 'manual';
    max_distance_ft: number | null;
    notes: string | null;
  }) => Promise<boolean>;
}) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const [modalOpen, setModalOpen] = useState(false);
  const [recordedOn, setRecordedOn] = useState(() => toLocalIsoDate());
  const [averageEv, setAverageEv] = useState('');
  const [peakEv, setPeakEv] = useState('');
  const [unit, setUnit] = useState<'mph' | 'km/h'>('mph');
  const [maxDistanceFt, setMaxDistanceFt] = useState('');
  const [notes, setNotes] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!modalOpen) return;
    setRecordedOn(toLocalIsoDate());
    setAverageEv('');
    setPeakEv('');
    setUnit('mph');
    setMaxDistanceFt('');
    setNotes('');
    setLocalError(null);
  }, [modalOpen]);

  const evTrend = useMemo(
    () => [...measurements].reverse().map((m) => m.averageEv ?? 0).filter((v) => v > 0),
    [measurements],
  );

  const handleSave = async () => {
    const todayIso = toLocalIsoDate();
    if (!parseIsoDate(recordedOn)) {
      setLocalError('Enter a valid date (YYYY-MM-DD).');
      return;
    }
    if (recordedOn > todayIso) {
      setLocalError('Re-evaluation date cannot be in the future.');
      return;
    }
    const maxVelo = unit === 'km/h' ? 320 : 200;
    const avg = Number(averageEv);
    const peak = Number(peakEv);
    if (!Number.isFinite(avg) || avg <= 0 || avg > maxVelo) {
      setLocalError(`Average EV must be between 1 and ${maxVelo} ${unit}.`);
      return;
    }
    if (!Number.isFinite(peak) || peak <= 0 || peak > maxVelo) {
      setLocalError(`Peak EV must be between 1 and ${maxVelo} ${unit}.`);
      return;
    }
    if (peak < avg) {
      setLocalError('Peak EV cannot be less than Average EV.');
      return;
    }
    let dist: number | null = null;
    if (maxDistanceFt.trim()) {
      const parsed = Number(maxDistanceFt.trim());
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000) {
        setLocalError('Distance must be between 0 and 1000 ft.');
        return;
      }
      dist = Math.round(parsed);
    }
    setLocalError(null);
    const ok = await onLogReEval({
      recorded_on: recordedOn,
      average_ev: avg,
      peak_ev: peak,
      unit,
      source: 'manual',
      max_distance_ft: dist,
      notes: notes.trim() || null,
    });
    if (ok) setModalOpen(false);
  };

  return (
    <View testID="profile-reevals">
      <View style={styles.sectionHead}>
        <View>
          <Text style={styles.section}>Re-Evaluations</Text>
          {measurementCount > 0 ? (
            <Text style={styles.meta}>{measurementCount} session{measurementCount === 1 ? '' : 's'}</Text>
          ) : null}
        </View>
        <Pill testID="profile-log-reeval" label="Log Re-Eval" tone="quiet" onPress={() => setModalOpen(true)} />
      </View>

      {measurementCount === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.meta}>No re-evaluations recorded yet.</Text>
        </View>
      ) : (
        <>
          <View style={styles.kpiGrid}>
            {[
              { label: 'Total Sessions', value: String(measurementCount) },
              { label: 'Days Since Last', value: daysSinceLastMeasurement != null ? String(daysSinceLastMeasurement) : '—' },
              { label: 'Best Peak EV', value: bestPeakEv != null ? `${bestPeakEv} mph` : '—' },
              { label: 'Best Distance', value: bestDistanceFt != null ? `${bestDistanceFt} ft` : '—' },
            ].map((item) => (
              <View key={item.label} style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>{item.label}</Text>
                <Text style={styles.kpiValue}>{item.value}</Text>
              </View>
            ))}
          </View>

          {evTrend.length >= 2 ? (
            <View testID="reeval-sparkline" style={styles.sparkCard}>
              <Text style={styles.sparkTitle}>AVG EV TREND (MPH)</Text>
              <EvSparkline points={evTrend} color={palette.gold} />
            </View>
          ) : null}

          {measurements.map((m) => (
            <View key={m.id} testID={`reeval-row-${m.id}`} style={styles.rowCard}>
              <View style={styles.rowTop}>
                <Text style={styles.rowDate}>{formatIsoDateShort(m.recordedOn)}</Text>
                <Text style={styles.sourceBadge}>{m.source === 'hittrax' ? 'HitTrax' : 'Manual'}</Text>
              </View>
              <View style={styles.rowMetrics}>
                <Text style={styles.metricText}>
                  Avg: <Text style={styles.metricStrong}>{m.averageEv != null ? `${m.averageEv} ${m.unit}` : '—'}</Text>
                </Text>
                <Text style={styles.metricText}>
                  Peak: <Text style={styles.metricStrong}>{m.peakEv != null ? `${m.peakEv} ${m.unit}` : '—'}</Text>
                </Text>
                <Text style={styles.metricText}>
                  Dist: <Text style={styles.metricStrong}>{m.avgDistanceFt != null ? `${m.avgDistanceFt} ft` : '—'}</Text>
                </Text>
              </View>
            </View>
          ))}
        </>
      )}

      <Sheet
        testID="log-reeval-sheet"
        visible={modalOpen}
        title={`Log Re-Eval · ${memberName}`}
        onClose={() => { if (!saving) setModalOpen(false); }}
        footer={(
          <View style={styles.footerRow}>
            <Pill label="Cancel" tone="quiet" onPress={() => setModalOpen(false)} disabled={saving} />
            <View style={styles.flex1}>
              <Pill
                testID="log-reeval-submit"
                label={saving ? 'Saving…' : 'Save Re-Eval'}
                tone="ink"
                onPress={() => { void handleSave(); }}
                disabled={saving}
              />
            </View>
          </View>
        )}
      >
        <View style={styles.field}>
          <Text style={styles.label}>DATE (YYYY-MM-DD)</Text>
          <TextInput
            testID="reeval-date-input"
            value={recordedOn}
            onChangeText={setRecordedOn}
            placeholder={toLocalIsoDate()}
            placeholderTextColor={palette.muted}
            style={styles.input}
          />
        </View>

        <View style={styles.row2}>
          <View style={styles.flex1}>
            <Text style={styles.label}>AVG EXIT VELO ({unit.toUpperCase()})</Text>
            <TextInput
              testID="reeval-avg-input"
              value={averageEv}
              onChangeText={setAverageEv}
              keyboardType="decimal-pad"
              placeholder={unit === 'km/h' ? '110.2' : '68.5'}
              placeholderTextColor={palette.muted}
              style={styles.input}
            />
          </View>
          <View style={styles.flex1}>
            <Text style={styles.label}>PEAK EXIT VELO ({unit.toUpperCase()})</Text>
            <TextInput
              testID="reeval-peak-input"
              value={peakEv}
              onChangeText={setPeakEv}
              keyboardType="decimal-pad"
              placeholder={unit === 'km/h' ? '122.6' : '76.2'}
              placeholderTextColor={palette.muted}
              style={styles.input}
            />
          </View>
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>UNIT</Text>
          <View style={styles.chipWrap}>
            {(['mph', 'km/h'] as const).map((u) => (
              <Pressable
                key={u}
                onPress={() => setUnit(u)}
                style={[styles.chip, unit === u && styles.chipOn]}
              >
                <Text style={[styles.chipText, unit === u && styles.chipTextOn]}>{u}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>BEST DISTANCE (FT, OPTIONAL)</Text>
          <TextInput
            testID="reeval-distance-input"
            value={maxDistanceFt}
            onChangeText={setMaxDistanceFt}
            keyboardType="number-pad"
            placeholder="e.g. 245"
            placeholderTextColor={palette.muted}
            style={styles.input}
          />
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>NOTES (OPTIONAL)</Text>
          <TextInput
            testID="reeval-notes-input"
            value={notes}
            onChangeText={setNotes}
            multiline
            numberOfLines={3}
            placeholder="Session observations or focus areas"
            placeholderTextColor={palette.muted}
            style={[styles.input, styles.textArea]}
          />
        </View>

        {(localError || error) ? (
          <Text testID="log-reeval-error" style={styles.error}>{localError || error}</Text>
        ) : null}
      </Sheet>
    </View>
  );
}

function EvSparkline({ points, color }: { points: number[]; color: string }) {
  const w = 300;
  const h = 56;
  const pad = 6;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const xs = points.map((_, i) => pad + (i / (points.length - 1)) * (w - pad * 2));
  const ys = points.map((v) => h - pad - ((v - min) / range) * (h - pad * 2));
  const line = xs.map((x, i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${ys[i].toFixed(1)}`).join(' ');
  const area = `${line} L ${xs[xs.length - 1].toFixed(1)} ${h} L ${xs[0].toFixed(1)} ${h} Z`;

  return (
    <Svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      <Defs>
        <LinearGradient id="reevalGrad" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity="0.24" />
          <Stop offset="1" stopColor={color} stopOpacity="0.02" />
        </LinearGradient>
      </Defs>
      <Path d={area} fill="url(#reevalGrad)" />
      <Path d={line} fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    sectionHead: {
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 8,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    section: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: palette.ink },
    meta: { color: palette.secondary, fontFamily: fontFamilies.interRegular, fontSize: 13 },
    emptyCard: {
      marginHorizontal: 16,
      marginBottom: 8,
      backgroundColor: palette.card,
      borderRadius: 18,
      padding: 16,
      alignItems: 'center',
    },
    kpiGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingHorizontal: 16,
      marginBottom: 10,
    },
    kpiCard: {
      width: '48%',
      flexGrow: 1,
      backgroundColor: palette.card,
      borderRadius: 16,
      padding: 12,
      gap: 4,
    },
    kpiLabel: {
      fontFamily: fontFamilies.interBold,
      fontSize: 11,
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      color: palette.muted,
    },
    kpiValue: { fontFamily: fontFamilies.interBold, fontSize: 18, color: palette.gold },
    sparkCard: {
      marginHorizontal: 16,
      marginBottom: 10,
      backgroundColor: palette.card,
      borderRadius: 18,
      padding: 14,
      gap: 8,
    },
    sparkTitle: {
      fontFamily: fontFamilies.interBold,
      fontSize: 11,
      letterSpacing: 0.6,
      color: palette.muted,
    },
    rowCard: {
      marginHorizontal: 16,
      marginBottom: 8,
      backgroundColor: palette.card,
      borderRadius: 16,
      padding: 12,
      gap: 6,
    },
    rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    rowDate: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: palette.ink },
    sourceBadge: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 11,
      color: palette.secondary,
      backgroundColor: palette.quiet,
      overflow: 'hidden',
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    rowMetrics: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
    metricText: { fontFamily: fontFamilies.interRegular, fontSize: 13, color: palette.secondary },
    metricStrong: { fontFamily: fontFamilies.interSemiBold, color: palette.ink },
    field: { marginBottom: 14 },
    row2: { flexDirection: 'row', gap: 10, marginBottom: 14 },
    flex1: { flex: 1 },
    label: {
      fontFamily: fontFamilies.interBold,
      fontSize: 11,
      letterSpacing: 0.6,
      color: palette.muted,
      marginBottom: 6,
    },
    input: {
      minHeight: ownerHit.min,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.hairline,
      backgroundColor: palette.canvas,
      paddingHorizontal: 12,
      fontFamily: fontFamilies.interRegular,
      fontSize: 15,
      color: palette.ink,
    },
    textArea: { minHeight: 84, paddingTop: 10, textAlignVertical: 'top' },
    chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      minHeight: 38,
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: palette.quiet,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chipOn: { backgroundColor: palette.ink },
    chipText: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: palette.ink },
    chipTextOn: { color: palette.onInk },
    error: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: palette.danger, marginBottom: 8 },
    footerRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  });
}
