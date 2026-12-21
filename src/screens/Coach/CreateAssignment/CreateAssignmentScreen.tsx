/**
 * CreateAssignmentScreen — coach-side v0.6.
 *
 * Picks a kid (grouped by family, single-select), then collects the drill
 * details: title, description, duration, due date, point reward, and an
 * optional Mux drill video id forwarded from the prior RecordVideo flow
 * via route.params.drillVideoId.
 *
 * Submit calls `createAssignment`, which infers tenant_id from the
 * coach's row and pins the row to the JWT tenant. Success returns to the
 * Inbox home with a toast.
 */

import { useNavigation, useRoute } from '@react-navigation/native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Calendar, Video as VideoIcon, X } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { createAssignment } from '@/api/assignments';
import { Button } from '@/components/ui/Button';
import { CalendarDatePickerSheet } from '@/components/ui/CalendarDatePickerSheet';
import { useToast } from '@/components/ui';
import { useCoach } from '@/hooks/useCoach';
import { useStaffLocation } from '@/hooks/useStaffLocation';
import { useTenantKids } from '@/hooks/useTenantKids';
import type { CoachInboxStackScreenProps } from '@/navigation/types';
import { useDraftAssignmentStore } from '@/store/draftAssignment';
import { CoachBackBar } from '@/screens/Coach/CoachBackBar';
import { fontFamilies, fontSizes, radius, spacing } from '@/theme';
import { type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { formatDisplayDate } from '@/utils/calendarDate';
import { errorMessage } from '@/utils/error';

type Nav = CoachInboxStackScreenProps<'CreateAssignment'>['navigation'];
type Route = CoachInboxStackScreenProps<'CreateAssignment'>['route'];

const DEFAULT_POINTS = 25;

export default function CreateAssignmentScreen() {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const { coach } = useCoach();
  const { selectedLocationId } = useStaffLocation();
  const { kids, loading: kidsLoading } = useTenantKids(selectedLocationId);

  // The drill draft is persisted to AsyncStorage via this store. iOS will
  // routinely terminate Expo Go's JS process while the system camera is
  // recording a long video clip; React Navigation restores the route's
  // `drillVideoId` param on relaunch but every screen's local useState
  // resets to its initial value. Without this hydration the coach would
  // come back to a blank form with the drill video pre-attached and have
  // to retype the title / kid / notes / due date.
  const draft = useDraftAssignmentStore((s) => s.draft);
  const hydrated = useDraftAssignmentStore((s) => s.hydrated);
  const setDraftPatch = useDraftAssignmentStore((s) => s.setDraft);
  const clearDraft = useDraftAssignmentStore((s) => s.clearDraft);
  const hydrate = useDraftAssignmentStore((s) => s.hydrate);
  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const selectedKidId = draft?.selectedKidId ?? null;
  const title = draft?.title ?? '';
  const description = draft?.description ?? '';
  const duration = draft?.duration ?? '15';
  const dueDate = draft?.dueDate ?? '';
  const points = draft?.points ?? String(DEFAULT_POINTS);
  const drillVideoId = draft?.drillVideoId ?? null;

  const [calendarOpen, setCalendarOpen] = useState(false);

  const setTitle = (v: string) => setDraftPatch({ title: v });
  const setDescription = (v: string) => setDraftPatch({ description: v });
  const setDuration = (v: string) => setDraftPatch({ duration: v });
  const setDueDate = (v: string) => setDraftPatch({ dueDate: v });
  const setPoints = (v: string) => setDraftPatch({ points: v });
  const setDrillVideoId = (v: string | null) => setDraftPatch({ drillVideoId: v });

  // When RecordVideo pops back with a new drillVideoId via navigate
  // (merge:true), or when the app was relaunched after an iOS camera
  // memory-kill and React Navigation restored the param, mirror it into
  // the persisted draft so the attached-pill renders.
  useEffect(() => {
    if (!hydrated) return;
    const incoming = route.params?.drillVideoId;
    if (incoming && incoming !== drillVideoId) {
      setDraftPatch({ drillVideoId: incoming });
    }
  }, [hydrated, route.params?.drillVideoId, drillVideoId, setDraftPatch]);

  const uniqueKids = useMemo(() => {
    const seen = new Set<string>();
    return kids.filter((kid) => {
      if (seen.has(kid.kidId)) return false;
      seen.add(kid.kidId);
      return true;
    });
  }, [kids]);

  const selected = uniqueKids.find((k) => k.kidId === selectedKidId) ?? null;

  const create = useMutation({
    mutationFn: createAssignment,
    onSuccess: (row) => {
      qc.invalidateQueries({ queryKey: ['coachAssignments', coach?.tenant_id] });
      qc.invalidateQueries({ queryKey: ['assignments', row.kid_id] });
      clearDraft();
      showToast('Drill assigned');
      navigation.popToTop();
    },
  });

  const titleError = title.trim().length === 0 ? 'Title is required' : null;
  const kidError = !selectedKidId ? 'Pick a kid' : null;
  const pointsNum = Number.parseInt(points, 10);
  const pointsError =
    !Number.isFinite(pointsNum) || pointsNum < 0 || pointsNum > 1000
      ? 'Points must be 0–1000'
      : null;
  const durationNum = duration.trim() === '' ? null : Number.parseInt(duration, 10);
  const durationError =
    duration.trim() !== '' &&
    (!Number.isFinite(durationNum as number) || (durationNum as number) < 1 || (durationNum as number) > 240)
      ? 'Minutes must be 1–240'
      : null;
  // Reject not just the wrong shape but also impossible calendar dates
  // (e.g. 2026-02-31, 2026-13-01) before we round-trip to the DB. We
  // re-parse the components and compare them back to the typed string —
  // `new Date('2026-02-31')` would silently roll over to March.
  const dueError = (() => {
    const v = dueDate.trim();
    if (v === '') return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'Use YYYY-MM-DD';
    const [y, m, d] = v.split('-').map((s) => Number.parseInt(s, 10));
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (
      dt.getUTCFullYear() !== y ||
      dt.getUTCMonth() !== m - 1 ||
      dt.getUTCDate() !== d
    ) {
      return 'Not a real date';
    }
    return null;
  })();

  const canSubmit =
    !titleError && !kidError && !pointsError && !durationError && !dueError && !create.isPending;

  const handleSubmit = () => {
    if (!canSubmit || !selected) return;
    create.mutate({
      kidId: selected.kidId,
      familyId: selected.familyId,
      title: title.trim(),
      description: description.trim() === '' ? null : description.trim(),
      drillVideoId,
      durationEstimateMinutes: durationNum,
      dueDate: dueDate.trim() === '' ? null : dueDate.trim(),
      pointReward: pointsNum,
    });
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']} testID="assign-drill-screen">
      <CoachBackBar label="Back" title="Assign drill" />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <Text style={styles.sectionLabel}>Assign to</Text>
          {kidsLoading ? (
            <ActivityIndicator color={palette.gold} />
          ) : (
            <Pressable
              testID="assign-to-picker"
              accessibilityRole="button"
              onPress={() => navigation.navigate('FamilyAthletePicker')}
              style={styles.pickerRow}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.pickerLabel}>Assign to</Text>
                <Text style={styles.pickerValue}>
                  {selected ? `${selected.firstName} ${selected.lastName} · ${selected.familyLastName} Family` : 'Select athlete / family'}
                </Text>
              </View>
              <Text style={styles.pickerChevron}>›</Text>
            </Pressable>
          )}
          {!kidsLoading && uniqueKids.length === 0 ? (
            <Text style={styles.muted}>No kids yet — ask the front desk to add some families.</Text>
          ) : null}
          {kidError && selectedKidId === null ? (
            <Text style={styles.fieldError}>{kidError}</Text>
          ) : null}

          <View style={{ height: spacing['2xl'] }} />

          <Text style={styles.fieldLabel}>Title *</Text>
          <TextInput testID="assign-title" value={title} onChangeText={setTitle} placeholder="e.g. 50 swings off the tee" placeholderTextColor={palette.muted} style={styles.field} maxLength={120} />
          {title.length > 0 && titleError ? <Text style={styles.fieldError}>{titleError}</Text> : null}
          <Text style={styles.fieldLabel}>Coach notes</Text>
          <TextInput testID="assign-notes" value={description} onChangeText={setDescription} placeholder="Focus on hip rotation, slow tempo to start." placeholderTextColor={palette.muted} style={[styles.field, styles.fieldMulti]} multiline />
          <Text style={styles.fieldLabel}>Estimated minutes</Text>
          <TextInput value={duration} onChangeText={setDuration} keyboardType="number-pad" placeholder="15" placeholderTextColor={palette.muted} style={styles.field} />
          {durationError ? <Text style={styles.fieldError}>{durationError}</Text> : null}
          <Text style={styles.fieldLabel}>Due date (optional)</Text>
          <View style={styles.dateRow}>
            <Pressable
              testID="assign-due-date-picker"
              accessibilityRole="button"
              accessibilityLabel="Pick due date"
              onPress={() => setCalendarOpen(true)}
              style={styles.datePickerBtn}
            >
              <Calendar size={18} color={palette.gold} strokeWidth={2.2} />
              <Text style={dueDate ? styles.dateValue : styles.datePlaceholder}>
                {dueDate ? (formatDisplayDate(dueDate) ?? dueDate) : 'Pick a date'}
              </Text>
            </Pressable>
            {dueDate ? (
              <Pressable
                testID="assign-due-date-clear"
                accessibilityRole="button"
                accessibilityLabel="Clear due date"
                onPress={() => setDueDate('')}
                style={styles.dateClearBtn}
              >
                <X size={16} color={palette.secondary} />
              </Pressable>
            ) : null}
          </View>
          {dueError ? <Text style={styles.fieldError}>{dueError}</Text> : null}
          <Text style={styles.fieldLabel}>Points reward</Text>
          <TextInput value={points} onChangeText={setPoints} keyboardType="number-pad" placeholderTextColor={palette.muted} style={styles.field} />
          {pointsError ? <Text style={styles.fieldError}>{pointsError}</Text> : null}

          {drillVideoId ? (
            <View style={styles.attachedRow}>
              <View style={styles.attachedPill}>
                <VideoIcon size={14} color={palette.gold} />
                <Text style={styles.attachedText}>Drill video attached</Text>
              </View>
              <Pressable
                onPress={() => setDrillVideoId(null)}
                accessibilityRole="button"
                accessibilityLabel="Remove drill video"
                style={styles.removeBtn}
                hitSlop={8}
              >
                <X size={14} color={palette.ink} />
              </Pressable>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.attachBtn}
              onPress={() =>
                navigation.navigate('RecordVideo', { purpose: 'drill_assignment' })
              }
              accessibilityRole="button"
            >
              <VideoIcon size={16} color={palette.gold} />
              <Text style={styles.attachBtnText}>Attach drill video (optional)</Text>
            </TouchableOpacity>
          )}

          {create.error ? (
            <Text style={styles.fieldError}>{errorMessage(create.error)}</Text>
          ) : null}

          <View style={styles.actions}>
            <Button
              label="Assign drill"
              onPress={handleSubmit}
              loading={create.isPending}
              disabled={!canSubmit}
              fullWidth
            />
            <Button
              label="Cancel"
              variant="secondary"
              onPress={() => {
                clearDraft();
                navigation.goBack();
              }}
              fullWidth
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <CalendarDatePickerSheet
        visible={calendarOpen}
        value={dueDate}
        title="Pick due date"
        onSelect={setDueDate}
        onClose={() => setCalendarOpen(false)}
      />
    </SafeAreaView>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: palette.canvas },
    scroll: { padding: spacing['3xl'], paddingBottom: spacing['6xl'] },
    sectionLabel: {
      fontFamily: fontFamilies.interBold,
      fontSize: fontSizes.sm,
      color: palette.gold,
      textTransform: 'uppercase',
      marginBottom: spacing.lg,
    },
    pickerRow: {
      minHeight: 64,
      borderRadius: 18,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.hairline,
      paddingHorizontal: 14,
      flexDirection: 'row',
      alignItems: 'center',
    },
    pickerLabel: { fontFamily: fontFamilies.interMedium, fontSize: 12, color: palette.muted },
    pickerValue: { marginTop: 2, fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: palette.ink },
    pickerChevron: { fontSize: 28, color: palette.muted, paddingLeft: 8 },
    fieldLabel: { marginTop: 12, marginBottom: 6, fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: palette.secondary },
    field: {
      minHeight: 48,
      borderRadius: 14,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.hairline,
      paddingHorizontal: 12,
      fontFamily: fontFamilies.interRegular,
      fontSize: 16,
      color: palette.ink,
    },
    fieldMulti: { minHeight: 88, paddingTop: 12, textAlignVertical: 'top' },
    dateRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    datePickerBtn: {
      flex: 1,
      minHeight: 48,
      borderRadius: 14,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.hairline,
      paddingHorizontal: 12,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    dateValue: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 16,
      color: palette.ink,
    },
    datePlaceholder: {
      fontFamily: fontFamilies.interRegular,
      fontSize: 16,
      color: palette.muted,
    },
    dateClearBtn: {
      width: 44,
      height: 44,
      borderRadius: 14,
      backgroundColor: palette.quiet,
      borderWidth: 1,
      borderColor: palette.hairline,
      alignItems: 'center',
      justifyContent: 'center',
    },
    fieldError: {
      color: palette.danger,
      fontFamily: fontFamilies.interMedium,
      fontSize: fontSizes.sm,
      marginTop: spacing.sm,
      marginBottom: spacing.lg,
    },
    muted: {
      fontFamily: fontFamilies.interRegular,
      fontSize: fontSizes.md,
      color: palette.muted,
    },
    attachedRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginBottom: spacing['2xl'],
    },
    attachedPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      borderRadius: radius.full,
      borderWidth: 1,
      borderColor: palette.hairline,
      backgroundColor: palette.card,
    },
    attachedText: {
      fontFamily: fontFamilies.interBold,
      fontSize: fontSizes.sm,
      color: palette.gold,
      textTransform: 'uppercase',
    },
    removeBtn: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    attachBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.lg,
      borderRadius: radius.xl,
      borderWidth: 1,
      borderColor: palette.gold,
      borderStyle: 'dashed',
      backgroundColor: palette.card,
      marginBottom: spacing['2xl'],
    },
    attachBtnText: {
      fontFamily: fontFamilies.interBold,
      fontSize: fontSizes.sm,
      color: palette.gold,
      textTransform: 'uppercase',
    },
    actions: { gap: spacing.lg, marginTop: spacing['2xl'] },
  });
}
