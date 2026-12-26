/**
 * Root navigator — picks between flows based on auth + role + family state:
 *   1. Loading splash (initial session check, family fetch)
 *   2. Auth stack (signed-out)
 *   3. CoachTabs (signed-in coach)
 *   4. Main tabs (signed-in parent — Home tab shows a friendly empty state
 *      with an "Add your kid" CTA when no kid has been added yet, instead
 *      of trapping the parent in a forced full-screen AddKid prompt).
 *
 * Mounts at the NavigationContainer level. AuthProvider must wrap this.
 */

import { NavigationContainer, type LinkingOptions } from '@react-navigation/native';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SkeletonCards, SkeletonTiles } from '@/components/ui/Skeleton';

import { useAuth } from '@/hooks/useAuth';
import { StaffLocationProvider } from '@/hooks/useStaffLocation';
import { useWaiverGate } from '@/hooks/useWaiver';
import { selectRootFlow } from '@/owner/logic';
import { readQaSurface } from '@/owner/qa';
import WaiverScreen from '@/screens/Auth/WaiverScreen';
import { colors, fontFamilies } from '@/theme';
import { ownerBright } from '@/theme/ownerBright';
import type { MainTabParamList } from './types';

import AuthNavigator from './AuthNavigator';
import CoachTabNavigator from './CoachTabNavigator';
import MainTabNavigator from './MainTabNavigator';
import OwnerTabNavigator from './OwnerTabNavigator';

// ── Deep-link routing ─────────────────────────────────────────────────────────
// Maps inbound URLs (custom scheme + HTTPS universal links) to screens.
//
// Supported deep links:
//   ballpark://me/payment-method                      → Me tab → PaymentMethod screen
//   ballpark://me/waitlist-claim/:id                  → Me tab → WaitlistClaim screen
//   ballpark://work/?initialSubTab=messages           → Work tab → WorkHome (Messages sub-tab, fallback)
//   ballpark://work/thread/:kidId/:coachUserId        → Work tab → MessageThread
//   ballpark://work/assignment/:assignmentId          → Work tab → AssignmentDetail
//   ballpark://auth/callback                          → Auth callback (handled by Supabase PKCE)
//
// The `ballpark` scheme is registered in app.json.
// HTTPS universal links (when EXPO_PUBLIC_AUTH_REDIRECT_HOST is set) use the
// same path structure under https://{host}/.
const linking: LinkingOptions<MainTabParamList> = {
  prefixes: [
    'ballpark://',
    ...(process.env.EXPO_PUBLIC_AUTH_REDIRECT_HOST
      ? [`https://${process.env.EXPO_PUBLIC_AUTH_REDIRECT_HOST}/`]
      : []),
  ],
  config: {
    screens: {
      Me: {
        path: 'me',
        screens: {
          MeHome: '',
          PaymentMethod: 'payment-method',
          WaitlistClaim: 'waitlist-claim/:waitlistId',
        },
      },
      Work: {
        path: 'work',
        screens: {
          WorkHome: '',
          AssignmentDetail: 'assignment/:assignmentId',
          MessageThread: 'thread/:kidId/:coachUserId',
        },
      },
    },
  },
};

function Splash() {
  return (
    <View style={styles.splash}>
      <ActivityIndicator color={colors.gold} size="large" />
    </View>
  );
}

/** Stands in for the parent Home tab while the waiver check runs after sign-in. */
function HomeSkeleton() {
  return (
    <SafeAreaView style={styles.home} edges={['top']}>
      <SkeletonCards count={1} lines={1} />
      <SkeletonCards count={1} lines={3} />
      <SkeletonTiles count={3} height={88} />
      <SkeletonCards count={2} />
    </SafeAreaView>
  );
}

function Inner() {
  const { session, loading: authLoading, rawAppRole } = useAuth();

  // Waiver gate — only applies to parents (coaches don't sign waivers).
  // useWaiverGate is a no-op when there's no session (queries are disabled).
  const { loading: waiverLoading, needsWaiver, activeWaiver } = useWaiverGate();

  // QA preview is compile-time gated. It never replaces a production session.
  const qa = readQaSurface();
  if (qa === 'owner') return <OwnerTabNavigator preview />;
  if (qa === 'member') return <AuthNavigator />;

  if (authLoading) return <Splash />;
  if (!session) return <AuthNavigator />;

  const flow = selectRootFlow(rawAppRole);
  // Owners and location managers get the bright floor app. Coaches and HQ
  // stay on the existing staff shell. Parents never enter either.
  if (flow === 'owner' || flow === 'coach') {
    return (
      <StaffLocationProvider>
        {flow === 'owner' ? <OwnerTabNavigator /> : <CoachTabNavigator />}
      </StaffLocationProvider>
    );
  }

  // While checking the waiver status, show the splash so there's no
  // unprotected flash of the main tabs.
  if (waiverLoading) return <HomeSkeleton />;

  // Mount MainTabNavigator regardless so navigation state initialises. The
  // WaiverScreen is a full-screen Modal that sits on top and blocks until
  // the parent taps "I Agree" and the query cache is invalidated.
  return (
    <>
      <MainTabNavigator />
      {needsWaiver && activeWaiver ? (
        <WaiverScreen waiver={activeWaiver} />
      ) : null}
    </>
  );
}

const navFonts = {
  regular: { fontFamily: fontFamilies.interRegular, fontWeight: '400' as const },
  medium: { fontFamily: fontFamilies.interMedium, fontWeight: '500' as const },
  bold: { fontFamily: fontFamilies.interBold, fontWeight: '700' as const },
  heavy: { fontFamily: fontFamilies.interExtraBold, fontWeight: '800' as const },
};

export default function RootNavigator() {
  const { session, loading, rawAppRole } = useAuth();
  const ownerShell = readQaSurface() === 'owner' || (!loading && !!session && selectRootFlow(rawAppRole) === 'owner');
  return (
    <NavigationContainer
      linking={ownerShell ? undefined : linking}
      theme={ownerShell ? {
        dark: false,
        colors: {
          primary: ownerBright.ink,
          background: ownerBright.canvas,
          card: ownerBright.card,
          text: ownerBright.ink,
          border: ownerBright.hairline,
          notification: ownerBright.danger,
        },
        fonts: navFonts,
      } : {
        dark: true,
        colors: {
          primary: colors.gold,
          background: colors.darkest,
          card: colors.darker,
          text: colors.textOnDark,
          border: colors.border,
          notification: colors.gold,
        },
        fonts: navFonts,
      }}
    >
      <Inner />
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  home: { flex: 1, gap: 16, padding: 20, backgroundColor: colors.darkest },
  splash: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.darkest },
});
