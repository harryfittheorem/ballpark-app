/**
 * ReviewAssignmentScreen — coach / owner / admin picks 1–5 stars + optional
 * feedback, calls `review_assignment` RPC. Disallowed unless status='submitted'.
 */

import { useNavigation, useRoute } from '@react-navigation/native';
import { Star } from 'lucide-react-native';
import { useMemo, useState } from 'react';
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

import { SkeletonDetail } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui';
import { useAssignment } from '@/hooks/useAssignment';
import { useReviewAssignment } from '@/hooks/useReviewAssignment';
import type { CoachInboxStackScreenProps } from '@/navigation/types';
import { CoachBackBar } from '@/screens/Coach/CoachBackBar';
import { fontFamilies, fontSizes, radius, spacing } from '@/theme';
import { type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { errorMessage } from '@/utils/error';

type Route = CoachInboxStackScreenProps<'ReviewAssignment'>['route'];
type Nav = CoachInboxStackScreenProps<'ReviewAssignment'>['navigation'];

export default function ReviewAssignmentScreen() {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const route = useRoute<Route>();
  const navigation = useNavigation<Nav>();
  const { showToast } = useToast();
  const { assignmentId } = route.params;

  const { data: assignment, isLoading } = useAssignment(assignmentId);
  const review = useReviewAssignment();

  const [rating, setRating] = useState(0);
  const [feedback, setFeedback] = useState('');

  const handleSubmit = async () => {
    if (rating < 1 || rating > 5) return;
    try {
      await review.mutateAsync({
        assignmentId,
        rating,
        feedback: feedback.trim() === '' ? null : feedback.trim(),
      });
      showToast('Review sent');
      navigation.goBack();
    } catch {
      // Surfaced via review.error below.
    }
  };

  if (isLoading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <CoachBackBar label="Back" title="Review" onBack={() => navigation.goBack()} />
        <SkeletonDetail media={200} rows={3} tone={{ bone: palette.hairline, surface: palette.card }} />
      </SafeAreaView>
    );
  }

  if (!assignment) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <CoachBackBar label="Back" title="Review" onBack={() => navigation.goBack()} />
        <View style={styles.centered}>
          <Text style={styles.errorTitle}>Drill not found</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => navigation.goBack()}
            style={styles.secondaryBtn}
          >
            <Text style={styles.secondaryBtnText}>Back</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const blocked = assignment.status !== 'submitted';
  const sendDisabled = rating < 1 || review.isPending;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']} testID="review-assignment-screen">
      <CoachBackBar label="Back" title="Review" onBack={() => navigation.goBack()} />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <Text style={styles.eyebrow}>
            {assignment.kid ? `${assignment.kid.first_name} ${assignment.kid.last_name}` : 'Kid'}
          </Text>
          <Text style={styles.title}>{assignment.title}</Text>
          {assignment.description ? (
            <Text style={styles.description}>{assignment.description}</Text>
          ) : null}

          {blocked ? (
            <View style={styles.blockedCard}>
              <Text style={styles.blockedText}>
                This drill is {assignment.status} — only submitted drills can be reviewed.
              </Text>
            </View>
          ) : (
            <>
              <Text style={styles.sectionLabel}>Rating</Text>
              <View style={styles.starsRow}>
                {[1, 2, 3, 4, 5].map((n) => {
                  const filled = n <= rating;
                  return (
                    <TouchableOpacity
                      key={n}
                      onPress={() => setRating(n)}
                      accessibilityRole="button"
                      accessibilityLabel={`${n} stars`}
                      style={styles.starButton}
                    >
                      <Star
                        size={36}
                        color={palette.gold}
                        fill={filled ? palette.gold : 'transparent'}
                      />
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.fieldLabel}>Feedback (optional)</Text>
              <TextInput
                testID="review-feedback-input"
                value={feedback}
                onChangeText={setFeedback}
                placeholder="Great hip rotation — keep that tempo!"
                placeholderTextColor={palette.muted}
                multiline
                style={styles.feedbackInput}
              />

              {review.error ? (
                <Text testID="review-error" style={styles.errorMsg}>{errorMessage(review.error)}</Text>
              ) : null}

              <View style={styles.actions}>
                <Pressable
                  testID="review-submit"
                  accessibilityRole="button"
                  disabled={sendDisabled}
                  onPress={() => { void handleSubmit(); }}
                  style={[styles.primaryBtn, sendDisabled && styles.btnDisabled]}
                >
                  {review.isPending ? (
                    <ActivityIndicator color={palette.onInk} />
                  ) : (
                    <Text style={styles.primaryBtnText}>Send review</Text>
                  )}
                </Pressable>
                <Pressable
                  testID="review-cancel"
                  accessibilityRole="button"
                  onPress={() => navigation.goBack()}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>Cancel</Text>
                </Pressable>
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: palette.canvas },
    scroll: { padding: spacing['3xl'], paddingBottom: spacing['6xl'] },
    centered: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing['4xl'],
    },
    eyebrow: {
      fontFamily: fontFamilies.oswaldBold,
      fontSize: fontSizes.sm,
      color: palette.gold,
      textTransform: 'uppercase',
      marginBottom: spacing.xs,
    },
    title: {
      fontFamily: fontFamilies.oswaldBold,
      fontSize: fontSizes['2xl'],
      color: palette.ink,
      marginBottom: spacing.lg,
    },
    description: {
      fontFamily: fontFamilies.interRegular,
      fontSize: fontSizes.md,
      color: palette.secondary,
      lineHeight: fontSizes.md * 1.5,
      marginBottom: spacing['3xl'],
    },
    sectionLabel: {
      fontFamily: fontFamilies.oswaldBold,
      fontSize: fontSizes.sm,
      color: palette.gold,
      textTransform: 'uppercase',
      marginBottom: spacing.lg,
    },
    starsRow: {
      flexDirection: 'row',
      gap: spacing.sm,
      marginBottom: spacing['2xl'],
    },
    starButton: {
      padding: spacing.xs,
    },
    fieldLabel: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 13,
      color: palette.secondary,
      marginBottom: 8,
    },
    feedbackInput: {
      minHeight: 112,
      borderRadius: 16,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.hairline,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontFamily: fontFamilies.interRegular,
      fontSize: 16,
      color: palette.ink,
      textAlignVertical: 'top',
    },
    blockedCard: {
      padding: spacing['2xl'],
      borderRadius: radius['2xl'],
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    blockedText: {
      fontFamily: fontFamilies.interMedium,
      fontSize: fontSizes.md,
      color: palette.secondary,
      textAlign: 'center',
    },
    errorTitle: {
      fontFamily: fontFamilies.oswaldBold,
      fontSize: fontSizes.xl,
      color: palette.danger,
      marginBottom: spacing.lg,
    },
    errorMsg: {
      color: palette.danger,
      fontFamily: fontFamilies.interMedium,
      fontSize: fontSizes.md,
      marginVertical: spacing.lg,
      textAlign: 'center',
    },
    actions: { gap: spacing.md, marginTop: spacing['2xl'] },
    primaryBtn: {
      minHeight: 52,
      borderRadius: 16,
      backgroundColor: palette.ink,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    primaryBtnText: {
      fontFamily: fontFamilies.interBold,
      fontSize: 16,
      color: palette.onInk,
    },
    secondaryBtn: {
      minHeight: 50,
      borderRadius: 16,
      backgroundColor: palette.quiet,
      borderWidth: 1,
      borderColor: palette.hairline,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    secondaryBtnText: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 15,
      color: palette.ink,
    },
    btnDisabled: {
      opacity: 0.45,
    },
  });
}
