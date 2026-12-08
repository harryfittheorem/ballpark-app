import { StyleSheet } from 'react-native';

import { colors, fontFamilies, fontSizes, radius, spacing } from '@/theme';

export default StyleSheet.create({
  section: {
    color: colors.cream,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    marginTop: spacing['2xl'],
  },
  helper: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
  },
  count: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    letterSpacing: 0.6,
  },
  card: {
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.darker,
    gap: spacing.xs,
  },
  cardTitle: {
    color: colors.cream,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.sm,
  },
  cardMeta: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    lineHeight: 18,
  },
  badge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: colors.gold,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    marginTop: spacing.xs,
  },
  badgeText: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  improvement: {
    color: '#34D399',
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
  },
  decline: {
    color: '#F87171',
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: spacing.md,
  },
  formSection: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    letterSpacing: 1,
    marginTop: spacing.md,
  },
  input: {
    backgroundColor: colors.darker,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    color: colors.cream,
    padding: spacing.lg,
    fontSize: fontSizes.md,
    minHeight: 48,
  },
  multiline: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  inline: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  half: {
    flex: 1,
  },
  primary: {
    backgroundColor: colors.gold,
    alignItems: 'center',
    padding: spacing.lg,
    borderRadius: radius.md,
    marginTop: spacing.md,
  },
  primaryText: {
    color: colors.dark,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.md,
    textTransform: 'uppercase',
  },
  ghost: {
    borderWidth: 1,
    borderColor: colors.gold,
    alignItems: 'center',
    padding: spacing.lg,
    borderRadius: radius.md,
    marginTop: spacing.md,
  },
  ghostText: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.md,
    textTransform: 'uppercase',
  },
  disabled: {
    opacity: 0.6,
  },
  error: {
    color: '#F87171',
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
  },
  success: {
    color: '#34D399',
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
  },
  skeletonStack: {
    gap: spacing.md,
  },
  skeleton: {
    height: 68,
    backgroundColor: colors.darker,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  retry: {
    padding: spacing.md,
    alignItems: 'center',
  },
  retryText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
  },
});
