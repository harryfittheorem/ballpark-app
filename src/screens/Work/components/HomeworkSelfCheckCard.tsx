import { Check, ChevronDown, Sparkles, X } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { HomeworkPromptOption } from '@/api/homework';
import {
  useApplySelfCheckHomework,
  useHomeworkPromptOptions,
  useLatestHomeworkCheckin,
} from '@/hooks/useHomework';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { errorMessage } from '@/utils/error';

type ActivePicker = 'worked_on' | 'struggling_with' | null;

type Props = {
  kidId: string;
  onOpenAssignment?: (assignmentId: string) => void;
};

export default function HomeworkSelfCheckCard({ kidId, onOpenAssignment }: Props) {
  const { data: options, isPending: optionsLoading } = useHomeworkPromptOptions();
  const { data: latestCheckin } = useLatestHomeworkCheckin(kidId);
  const applyMutation = useApplySelfCheckHomework(kidId);

  const [workedOnId, setWorkedOnId] = useState<string | null>(null);
  const [strugglingWithId, setStrugglingWithId] = useState<string | null>(null);
  const [picker, setPicker] = useState<ActivePicker>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [matchedAssignmentIds, setMatchedAssignmentIds] = useState<string[]>([]);

  useEffect(() => {
    setWorkedOnId(latestCheckin?.workedOnOptionId ?? null);
    setStrugglingWithId(latestCheckin?.strugglingWithOptionId ?? null);
    setStatusMessage(null);
    setMatchedAssignmentIds([]);
  }, [kidId, latestCheckin?.workedOnOptionId, latestCheckin?.strugglingWithOptionId]);

  const workedOnOptions = useMemo(
    () => (options ?? []).filter((o) => o.promptType === 'worked_on'),
    [options],
  );
  const strugglingOptions = useMemo(
    () => (options ?? []).filter((o) => o.promptType === 'struggling_with'),
    [options],
  );

  const selectedWorkedOn = useMemo(
    () => workedOnOptions.find((o) => o.id === workedOnId) ?? null,
    [workedOnOptions, workedOnId],
  );
  const selectedStruggling = useMemo(
    () => strugglingOptions.find((o) => o.id === strugglingWithId) ?? null,
    [strugglingOptions, strugglingWithId],
  );

  const matchedDrills = useMemo(() => {
    const out: { id: string; title: string; duration: number | null; points: number; tag: string }[] = [];
    for (const d of selectedWorkedOn?.drills ?? []) {
      out.push({
        id: d.id,
        title: d.title,
        duration: d.durationEstimateMinutes,
        points: d.pointReward,
        tag: selectedWorkedOn?.label ?? 'Topic',
      });
    }
    for (const d of selectedStruggling?.drills ?? []) {
      out.push({
        id: d.id,
        title: d.title,
        duration: d.durationEstimateMinutes,
        points: d.pointReward,
        tag: selectedStruggling?.label ?? 'Focus',
      });
    }
    return out;
  }, [selectedWorkedOn, selectedStruggling]);

  const handleSelectOption = async (type: 'worked_on' | 'struggling_with', option: HomeworkPromptOption) => {
    const nextWorkedOn = type === 'worked_on' ? option.id : workedOnId;
    const nextStruggling = type === 'struggling_with' ? option.id : strugglingWithId;
    setWorkedOnId(nextWorkedOn);
    setStrugglingWithId(nextStruggling);
    setPicker(null);

    try {
      const res = await applyMutation.mutateAsync({
        workedOnOptionId: nextWorkedOn,
        strugglingWithOptionId: nextStruggling,
      });
      setMatchedAssignmentIds(res.assignmentIds);
      if (res.newlyAssignedCount > 0) {
        setStatusMessage(
          `${res.newlyAssignedCount} tailored ${res.newlyAssignedCount === 1 ? 'drill' : 'drills'} added to your homework`,
        );
      } else if (res.matchedDrillsCount > 0) {
        setStatusMessage('Matched drills are already in your homework list below');
      } else {
        setStatusMessage('Selection saved — no drills mapped to this option yet');
      }
    } catch {
      // Displayed via applyMutation.error below.
    }
  };

  const activePickerOptions = picker === 'worked_on' ? workedOnOptions : strugglingOptions;
  const activePickerSelectedId = picker === 'worked_on' ? workedOnId : strugglingWithId;
  const activePickerTitle =
    picker === 'worked_on' ? 'What did you work on?' : 'What are you struggling with?';

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Sparkles size={15} color={colors.gold} />
        <Text style={styles.eyebrow}>TAILORED HOMEWORK</Text>
      </View>
      <Text style={styles.helper}>
        Tell us what you worked on and where you want help to get matched drills right away.
      </Text>

      <View style={styles.fieldGroup}>
        <Text style={styles.fieldLabel}>What did you work on?</Text>
        <Pressable
          onPress={() => setPicker('worked_on')}
          disabled={optionsLoading}
          style={({ pressed }) => [styles.dropdown, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="What did you work on?"
        >
          <Text
            style={[styles.dropdownText, !selectedWorkedOn && styles.dropdownPlaceholder]}
            numberOfLines={1}
          >
            {selectedWorkedOn ? selectedWorkedOn.label : 'Select a topic…'}
          </Text>
          <ChevronDown size={18} color={colors.gold} />
        </Pressable>
      </View>

      <View style={styles.fieldGroup}>
        <Text style={styles.fieldLabel}>What are you struggling with?</Text>
        <Pressable
          onPress={() => setPicker('struggling_with')}
          disabled={optionsLoading}
          style={({ pressed }) => [styles.dropdown, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="What are you struggling with?"
        >
          <Text
            style={[styles.dropdownText, !selectedStruggling && styles.dropdownPlaceholder]}
            numberOfLines={1}
          >
            {selectedStruggling ? selectedStruggling.label : 'Select an area…'}
          </Text>
          <ChevronDown size={18} color={colors.gold} />
        </Pressable>
      </View>

      {applyMutation.isPending ? (
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color={colors.gold} />
          <Text style={styles.statusText}>Matching homework drills…</Text>
        </View>
      ) : null}

      {applyMutation.error ? (
        <Text style={styles.errorText}>{errorMessage(applyMutation.error)}</Text>
      ) : null}

      {!applyMutation.isPending && statusMessage ? (
        <View style={styles.statusPill}>
          <Check size={14} color={colors.gold} />
          <Text style={styles.statusPillText}>{statusMessage}</Text>
        </View>
      ) : null}

      {matchedDrills.length > 0 ? (
        <View style={styles.matchedWrap}>
          <Text style={styles.matchedHeading}>MATCHED DRILLS</Text>
          {matchedDrills.map((drill, idx) => {
            const assignmentId = matchedAssignmentIds[idx];
            const canOpen = !!assignmentId && !!onOpenAssignment;
            const inner = (
              <>
                <Text style={styles.matchedTitle} numberOfLines={1}>
                  {drill.title}
                </Text>
                <Text style={styles.matchedMeta} numberOfLines={1}>
                  {drill.tag}
                  {drill.duration ? ` · ${drill.duration} min` : ''}
                  {` · +${drill.points} pts`}
                </Text>
              </>
            );

            return canOpen ? (
              <Pressable
                key={drill.id}
                onPress={() => onOpenAssignment(assignmentId)}
                style={({ pressed }) => [styles.matchedRow, pressed && styles.pressed]}
              >
                {inner}
              </Pressable>
            ) : (
              <View key={drill.id} style={styles.matchedRow}>
                {inner}
              </View>
            );
          })}
        </View>
      ) : null}

      <Modal
        visible={picker !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setPicker(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setPicker(null)}>
          <Pressable style={styles.modalSheet} onPress={(e) => e.stopPropagation()}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{activePickerTitle}</Text>
              <Pressable onPress={() => setPicker(null)} hitSlop={10}>
                <X size={20} color={colors.textLight} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList}>
              {activePickerOptions.length === 0 ? (
                <Text style={styles.emptyOptions}>
                  No options configured yet. Ask your facility staff to set up Homework Rules.
                </Text>
              ) : (
                activePickerOptions.map((opt) => {
                  const selected = opt.id === activePickerSelectedId;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => {
                        if (picker) void handleSelectOption(picker, opt);
                      }}
                      style={({ pressed }) => [
                        styles.optionRow,
                        selected && styles.optionRowSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.optionLabel, selected && styles.optionLabelSelected]}>
                          {opt.label}
                        </Text>
                        <Text style={styles.optionSub}>
                          {opt.drills.length} {opt.drills.length === 1 ? 'drill' : 'drills'} mapped
                        </Text>
                      </View>
                      {selected ? <Check size={18} color={colors.gold} /> : null}
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.darker,
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.borderGold,
    padding: spacing.xl,
    marginBottom: spacing.lg,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: spacing.xs,
  },
  eyebrow: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    letterSpacing: tracking.wider,
  },
  helper: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    lineHeight: 19,
    marginBottom: spacing.lg,
  },
  fieldGroup: {
    marginBottom: spacing.base,
  },
  fieldLabel: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.sm,
    marginBottom: spacing.xs,
  },
  dropdown: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    backgroundColor: colors.darkest,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
  },
  dropdownText: {
    flex: 1,
    color: colors.textOnDark,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.md,
  },
  dropdownPlaceholder: {
    color: colors.textMuted,
  },
  pressed: { opacity: 0.85 },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  statusText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
  },
  errorText: {
    color: colors.danger,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    marginTop: spacing.xs,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.xs,
    borderRadius: radius.lg,
    backgroundColor: colors.darkest,
    borderWidth: 1,
    borderColor: colors.borderGold,
  },
  statusPillText: {
    color: colors.gold,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.xs,
    flex: 1,
  },
  matchedWrap: {
    marginTop: spacing.lg,
    paddingTop: spacing.base,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: spacing.sm,
  },
  matchedHeading: {
    color: colors.textMuted,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    letterSpacing: tracking.wider,
  },
  matchedRow: {
    backgroundColor: colors.darkest,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.base,
  },
  matchedTitle: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.md,
  },
  matchedMeta: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.darker,
    borderTopLeftRadius: radius['3xl'],
    borderTopRightRadius: radius['3xl'],
    borderWidth: 1,
    borderColor: colors.borderGold,
    maxHeight: '72%',
    paddingBottom: spacing['4xl'],
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.xl,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
  },
  modalList: {
    paddingHorizontal: spacing['2xl'],
    paddingTop: spacing.base,
  },
  emptyOptions: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    textAlign: 'center',
    paddingVertical: spacing['3xl'],
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.base,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darkest,
    marginBottom: spacing.sm,
  },
  optionRowSelected: {
    borderColor: colors.gold,
  },
  optionLabel: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.md,
  },
  optionLabelSelected: {
    color: colors.gold,
  },
  optionSub: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
});
