/**
 * Coach Inbox stack — wraps the Inbox tab with a native stack so we can push
 * the Record Video flow (and the Step 4.9 placeholder) without leaving the
 * tab. Header style mirrors MeStackNavigator for visual consistency.
 */

import { createNativeStackNavigator } from '@react-navigation/native-stack';

import CoachHomeScreen from '@/screens/Coach/CoachHomeScreen/CoachHomeScreen';
import StaffCoachingRecordScreen from '@/screens/Coach/StaffCoachingRecordScreen';
import PhoneChecklistsScreen from '@/screens/Coach/PhoneChecklistsScreen';
import CoachVideoPlaybackScreen from '@/screens/Coach/CoachVideoPlayback/CoachVideoPlaybackScreen';
import CoachInboxScreen from '@/screens/Coach/CoachInbox/CoachInboxScreen';
import CoachMessageThreadScreen from '@/screens/Coach/CoachInbox/CoachMessageThreadScreen';
import CreateAssignmentScreen from '@/screens/Coach/CreateAssignment/CreateAssignmentScreen';
import FamilyAthletePickerScreen from '@/screens/Coach/FamilyAthletePicker/FamilyAthletePickerScreen';
import LocationsManagementScreen from '@/screens/Coach/LocationsManagement/LocationsManagementScreen';
import RecipientPickerScreen from '@/screens/Coach/RecipientPicker/RecipientPickerScreen';
import RecordVideoScreen from '@/screens/Coach/RecordVideo/RecordVideoScreen';
import ReviewAssignmentScreen from '@/screens/Coach/ReviewAssignment/ReviewAssignmentScreen';
import ReviewQueueScreen from '@/screens/Coach/ReviewQueue/ReviewQueueScreen';
import ScanRedemptionScreen from '@/screens/Coach/ScanRedemption/ScanRedemptionScreen';
import StaffEnrollmentScreen from '@/screens/Coach/StaffEnrollment/StaffEnrollmentScreen';
import SendConfirmationScreen from '@/screens/Coach/SendConfirmation/SendConfirmationScreen';
import SentVideosScreen from '@/screens/Coach/SentVideos/SentVideosScreen';
import { colors, fontFamilies, fontSizes } from '@/theme';

import type { CoachInboxStackParamList } from './types';

const Stack = createNativeStackNavigator<CoachInboxStackParamList>();

export default function CoachInboxStackNavigator() {
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.darkest },
        headerTintColor: colors.gold,
        headerTitleStyle: {
          fontFamily: fontFamilies.oswaldBold,
          fontSize: fontSizes.xl,
        },
        contentStyle: { backgroundColor: colors.darkest },
      }}
    >
      <Stack.Screen
        name="InboxHome"
        component={CoachHomeScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen name="StaffCoachingRecord" component={StaffCoachingRecordScreen} options={{ title: 'Training record' }} />
      <Stack.Screen name="PhoneChecklists" component={PhoneChecklistsScreen} options={{ title: 'Assigned checklists' }} />
      <Stack.Screen
        name="CoachInboxHome"
        component={CoachInboxScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="CoachMessageThread"
        component={CoachMessageThreadScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="RecordVideo"
        component={RecordVideoScreen}
        options={{ title: 'Send a video' }}
      />
      <Stack.Screen
        name="RecipientPicker"
        component={RecipientPickerScreen}
        options={{ title: 'Send To' }}
      />
      <Stack.Screen
        name="SendConfirmation"
        component={SendConfirmationScreen}
        options={{ title: 'Send Video' }}
      />
      <Stack.Screen
        name="SentVideos"
        component={SentVideosScreen}
        options={{ title: 'My Videos' }}
      />
      <Stack.Screen
        name="CreateAssignment"
        component={CreateAssignmentScreen}
        options={{ title: 'New Drill', headerShown: false }}
      />
      <Stack.Screen
        name="FamilyAthletePicker"
        component={FamilyAthletePickerScreen}
        options={{ title: 'Select athlete', headerShown: false }}
      />
      <Stack.Screen
        name="ReviewQueue"
        component={ReviewQueueScreen}
        options={{ title: 'Review Drills', headerShown: false }}
      />
      <Stack.Screen
        name="ReviewAssignment"
        component={ReviewAssignmentScreen}
        options={{ title: 'Review', headerShown: false }}
      />
      <Stack.Screen
        name="CoachVideoPlayback"
        component={CoachVideoPlaybackScreen}
        options={{ headerShown: false, presentation: 'fullScreenModal' }}
      />
      <Stack.Screen
        name="ScanRedemption"
        component={ScanRedemptionScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="StaffEnrollment"
        component={StaffEnrollmentScreen}
        options={{ headerShown: false, gestureEnabled: false }}
      />
      <Stack.Screen
        name="LocationsManagement"
        component={LocationsManagementScreen}
        options={{ title: 'Locations' }}
      />
    </Stack.Navigator>
  );
}
