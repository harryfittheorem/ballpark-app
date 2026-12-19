import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { BarChart3, Calendar, Home, Sparkles, User } from 'lucide-react-native';
import { useMemo } from 'react';

import { useProducts } from '@/hooks/useProducts';
import { useSelectedKid } from '@/hooks/useSelectedKid';
import BookScreen from '@/screens/Book/BookScreen';
import { colors, fontFamilies, fontSizes } from '@/theme';

import EarnStackNavigator from './EarnStackNavigator';
import HomeStackNavigator from './HomeStackNavigator';
import MeStackNavigator from './MeStackNavigator';
import WorkStackNavigator from './WorkStackNavigator';
import type { MainTabParamList } from './types';

const Tab = createBottomTabNavigator<MainTabParamList>();

export default function MainTabNavigator() {
  const { kid } = useSelectedKid();
  const { data: products } = useProducts();

  const claimableCount = useMemo(() => {
    if (!kid || !products) return 0;
    const balance = kid.points_balance ?? 0;
    return products.filter(
      (p) =>
        p.is_redeemable &&
        p.points_cost != null &&
        p.points_cost <= balance &&
        (p.inventory_count === null || p.inventory_count > 0),
    ).length;
  }, [kid, products]);

  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.gold,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: {
          backgroundColor: colors.darker,
          borderTopColor: colors.border,
          borderTopWidth: 1,
        },
        tabBarLabelStyle: {
          fontFamily: fontFamilies.interMedium,
          fontSize: fontSizes.xs,
          textTransform: 'uppercase',
          letterSpacing: 1,
        },
      }}
    >
      <Tab.Screen
        name="Home"
        component={HomeStackNavigator}
        options={{
          tabBarIcon: ({ color, size }) => <Home color={color} size={size} />,
        }}
      />
      <Tab.Screen
        name="Work"
        component={WorkStackNavigator}
        options={{
          title: 'Data',
          tabBarLabel: 'Data',
          tabBarIcon: ({ color, size }) => <BarChart3 color={color} size={size} />,
        }}
      />
      <Tab.Screen
        name="Book"
        component={BookScreen}
        options={{ tabBarIcon: ({ color, size }) => <Calendar color={color} size={size} /> }}
      />
      <Tab.Screen
        name="Earn"
        component={EarnStackNavigator}
        options={{
          tabBarIcon: ({ color, size }) => <Sparkles color={color} size={size} />,
          tabBarBadge: claimableCount > 0 ? claimableCount : undefined,
          tabBarBadgeStyle: {
            backgroundColor: colors.gold,
            color: colors.dark,
            fontFamily: fontFamilies.oswaldBold,
            fontSize: fontSizes.xs,
          },
        }}
      />
      <Tab.Screen
        name="Me"
        component={MeStackNavigator}
        options={{ tabBarIcon: ({ color, size }) => <User color={color} size={size} /> }}
      />
    </Tab.Navigator>
  );
}
