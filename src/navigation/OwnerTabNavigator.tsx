import { BottomTabBar, createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Calendar, MessageCircle, Users, Wallet } from 'lucide-react-native';
import { StatusBar } from 'expo-status-bar';
import { Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { unrepliedThreads } from '@/owner/logic';
import { readOwnerShot } from '@/owner/qa';
import { OwnerWorkspace, useOwner } from '@/owner/workspace';
import { AskBar } from '@/screens/Owner/AskBar';
import AttendanceScreen from '@/screens/Owner/AttendanceScreen';
import ManageSessionScreen from '@/screens/Owner/ManageSessionScreen';
import MemberProfileScreen from '@/screens/Owner/MemberProfileScreen';
import MessagesScreen from '@/screens/Owner/MessagesScreen';
import MoneyScreen from '@/screens/Owner/MoneyScreen';
import NewMemberScreen from '@/screens/Owner/NewMemberScreen';
import TakePaymentScreen from '@/screens/Owner/TakePaymentScreen';
import PeopleScreen from '@/screens/Owner/PeopleScreen';
import TodayScreen from '@/screens/Owner/TodayScreen';
import CoachInboxStackNavigator from './CoachInboxStackNavigator';
import { fontFamilies } from '@/theme';
import { ownerBright } from '@/theme/ownerBright';

import type { OwnerMoneyStackParamList, OwnerPeopleStackParamList, OwnerTabParamList, OwnerTodayStackParamList } from './types';

const Tab = createBottomTabNavigator<OwnerTabParamList>();
const TodayStack = createNativeStackNavigator<OwnerTodayStackParamList>();
const PeopleStack = createNativeStackNavigator<OwnerPeopleStackParamList>();
const MoneyStack = createNativeStackNavigator<OwnerMoneyStackParamList>();

function TodayNavigator() {
  const shot = readOwnerShot();
  const initial = shot === 'attendance' || shot === 'attendance-sheet'
    ? 'Attendance'
    : shot === 'manage'
      ? 'ManageSession'
      : 'TodayHome';
  return (
    <TodayStack.Navigator initialRouteName={initial} screenOptions={{ headerShown: false }}>
      <TodayStack.Screen name="TodayHome" component={TodayScreen} />
      <TodayStack.Screen
        name="Attendance"
        component={AttendanceScreen}
        initialParams={{ sessionId: 'youth-4pm', openMemberId: shot === 'attendance-sheet' ? 'maya' : undefined }}
      />
      <TodayStack.Screen name="ManageSession" component={ManageSessionScreen} initialParams={{ sessionId: 'adult-6pm' }} />
      <TodayStack.Screen name="FranchiseTools" component={CoachInboxStackNavigator} />
    </TodayStack.Navigator>
  );
}

function PeopleNavigator() {
  const shot = readOwnerShot();
  return (
    <PeopleStack.Navigator initialRouteName={shot === 'profile' ? 'MemberProfile' : 'PeopleHome'} screenOptions={{ headerShown: false }}>
      <PeopleStack.Screen name="PeopleHome" component={PeopleScreen} />
      <PeopleStack.Screen name="MemberProfile" component={MemberProfileScreen} initialParams={{ memberId: 'maya' }} />
    </PeopleStack.Navigator>
  );
}

function MoneyNavigator() {
  const shot = readOwnerShot();
  const initial = shot === 'take-payment' || shot === 'split-pay'
    ? 'TakePayment'
    : shot === 'new-member' || shot === 'waiver'
      ? 'NewMember'
      : 'MoneyHome';
  return (
    <MoneyStack.Navigator initialRouteName={initial} screenOptions={{ headerShown: false }}>
      <MoneyStack.Screen name="MoneyHome" component={MoneyScreen} />
      <MoneyStack.Screen name="TakePayment" component={TakePaymentScreen} />
      <MoneyStack.Screen name="NewMember" component={NewMemberScreen} />
    </MoneyStack.Navigator>
  );
}

function OwnerTabBar(props: BottomTabBarProps) {
  return (
    <View style={{ backgroundColor: ownerBright.canvas }}>
      <AskBar />
      <BottomTabBar {...props} />
    </View>
  );
}

function OwnerTabs() {
  const owner = useOwner();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const shot = readOwnerShot();
  const moneyShot = shot === 'money' || shot === 'weekly' || shot === 'take-payment' || shot === 'split-pay' || shot === 'new-member' || shot === 'waiver';
  const initial = shot === 'messages' ? 'Messages' : shot === 'profile' || shot === 'people' ? 'People' : moneyShot ? 'Money' : 'Today';
  const unread = unrepliedThreads(owner.state).length;
  const phone = width < 700;
  // Phone screenshots have no home-indicator inset, so keep a little extra
  // under the labels or Inter clips the descenders of Today, Messages, and Money.
  const bottomInset = insets.bottom + (phone ? 12 : 0);
  return (
    <>
      <StatusBar style="dark" />
      <Tab.Navigator
        initialRouteName={initial}
        tabBar={(props) => <OwnerTabBar {...props} />}
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: ownerBright.ink,
          tabBarInactiveTintColor: ownerBright.muted,
          tabBarStyle: {
            backgroundColor: ownerBright.card,
            borderTopColor: ownerBright.hairline,
            height: 64 + bottomInset,
            paddingTop: 6,
            paddingBottom: 8 + bottomInset,
          },
          tabBarLabel: ({ color, children }) => (
            <Text
              style={{
                color,
                fontFamily: fontFamilies.interMedium,
                fontSize: 12,
                lineHeight: 16,
                paddingBottom: 2,
              }}
            >
              {children}
            </Text>
          ),
        }}
      >
        <Tab.Screen
          name="Today"
          component={TodayNavigator}
          options={{
            tabBarButtonTestID: 'tab-today',
            tabBarIcon: ({ color, size }) => <Calendar color={color} size={size} />,
          }}
        />
        <Tab.Screen
          name="Messages"
          component={MessagesScreen}
          options={{
            tabBarButtonTestID: 'tab-messages',
            tabBarBadge: unread > 0 ? unread : undefined,
            tabBarBadgeStyle: { backgroundColor: ownerBright.danger, color: ownerBright.onInk },
            tabBarIcon: ({ color, size }) => <MessageCircle color={color} size={size} />,
          }}
        />
        <Tab.Screen
          name="People"
          component={PeopleNavigator}
          options={{
            tabBarButtonTestID: 'tab-people',
            tabBarIcon: ({ color, size }) => <Users color={color} size={size} />,
          }}
        />
        <Tab.Screen
          name="Money"
          component={MoneyNavigator}
          options={{
            title: 'POS',
            tabBarButtonTestID: 'tab-money',
            tabBarIcon: ({ color, size }) => <Wallet color={color} size={size} />,
          }}
        />
      </Tab.Navigator>
    </>
  );
}

export default function OwnerTabNavigator({ preview = false }: { preview?: boolean }) {
  return (
    <OwnerWorkspace preview={preview}>
      <OwnerTabs />
    </OwnerWorkspace>
  );
}
