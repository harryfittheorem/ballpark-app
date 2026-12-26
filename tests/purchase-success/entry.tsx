import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AppRegistry } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { OwnerWorkspace, useOwner } from '../../src/owner/workspace';
import StaffEnrollmentScreen from '../../src/screens/Coach/StaffEnrollment/StaffEnrollmentScreen';
import RewardRedeemScreen from '../../src/screens/Earn/RewardRedeemScreen';
import StoreCheckoutScreen from '../../src/screens/Earn/StoreCheckoutScreen';
import CampCheckoutSheet from '../../src/screens/Home/components/CampCheckoutSheet';
import MemberProfileScreen from '../../src/screens/Owner/MemberProfileScreen';
import MoneyScreen from '../../src/screens/Owner/MoneyScreen';
import NewMemberScreen from '../../src/screens/Owner/NewMemberScreen';
import { PurchaseConfirmationHost } from '../../src/screens/Owner/PurchaseConfirmationHost';
import TakePaymentScreen from '../../src/screens/Owner/TakePaymentScreen';
import { OwnerThemeProvider } from '../../src/theme/ownerTheme';

const params = new URLSearchParams(window.location.search);
const screen = params.get('screen') ?? 'take';
const Stack = createNativeStackNavigator<any>();
const owners: Record<string, { name: string; component: any; initial?: object }> = {
  take: { name: 'TakePayment', component: TakePaymentScreen, initial: { memberId: 'maya' } },
  money: { name: 'MoneyHome', component: MoneyScreen },
  member: { name: 'NewMember', component: NewMemberScreen },
  profile: { name: 'MemberProfile', component: MemberProfileScreen, initial: { memberId: 'maya' } },
};
const others: Record<string, { component: any; initial?: object }> = {
  store: { component: StoreCheckoutScreen, initial: { productId: 'bat', kidId: 'kid-1' } },
  reward: { component: RewardRedeemScreen, initial: { productId: 'bat', kidId: 'kid-1', existingOrderId: params.get('order') ?? undefined } },
  staff: { component: StaffEnrollmentScreen },
  camp: {
    component: () => (
      <CampCheckoutSheet
        camp={{
          id: 'camp-0001', name: 'Winter Camp', description: null, offering_category: 'camp', price_cents: 19900,
          location_name: 'Frisco', remaining_spots: 4, capacity: 10, stripe_ready: true, already_enrolled: false,
          days: [{ id: 'd1', day_number: 1, starts_at: '2026-12-28T15:00:00Z', ends_at: '2026-12-28T17:00:00Z', cage_number: null }],
        } as never}
        kidId="kid-1"
        kidFirstName="Maya"
        onClose={() => { (window as any).__closed = true; }}
        onEnrolled={() => {}}
      />
    ),
  },
};

/** Screens mount only once the workspace has its data, as they do in the app. */
function Ready({ children }: { children: React.ReactNode }) {
  return useOwner().hydration === 'fresh' ? <>{children}</> : null;
}

const queryClient = new QueryClient();

function App() {
  const owner = owners[screen];
  const other = others[screen];
  const tree = (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {owner
          ? (
            <>
              <Stack.Screen name={owner.name} component={owner.component} initialParams={owner.initial} />
              {/* Memberships hand off from either point of sale to enrollment. */}
              {screen === 'take' || screen === 'money' ? <Stack.Screen name="NewMember" component={NewMemberScreen} /> : null}
            </>
          )
          : <Stack.Screen name="Screen" component={other.component} initialParams={other.initial} />}
      </Stack.Navigator>
    </NavigationContainer>
  );
  return (
    <SafeAreaProvider>
      {owner ? (
        <OwnerThemeProvider>
          <OwnerWorkspace preview={false}>
            <Ready>{tree}</Ready>
            <PurchaseConfirmationHost />
          </OwnerWorkspace>
        </OwnerThemeProvider>
      ) : <QueryClientProvider client={queryClient}>{tree}</QueryClientProvider>}
    </SafeAreaProvider>
  );
}

AppRegistry.registerComponent('harness', () => App);
AppRegistry.runApplication('harness', { rootTag: document.getElementById('root') });
