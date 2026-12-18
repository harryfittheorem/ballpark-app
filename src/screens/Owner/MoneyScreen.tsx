import { StyleSheet, Text, View } from 'react-native';

import { useOwner } from '@/owner/workspace';
import { ownerBright } from '@/theme/ownerBright';
import { fontFamilies } from '@/theme';

import { OwnerPage, TopBar, useOwnerFrame } from './chrome';

/** Phase 2 fills this tab. The shell is navigable now so the four tabs stay calm and complete. */
export default function MoneyScreen() {
  const owner = useOwner();
  const frame = useOwnerFrame();
  return (
    <OwnerPage testID="money-screen">
      <View style={frame.page}>
        <TopBar
          locationName={owner.today?.locationName ?? 'Location'}
          onLocation={() => undefined}
          onSearch={() => undefined}
          searchLabel="Take payment arrives in the next update"
        />
        <Text style={styles.title}>Money</Text>
        <View style={styles.card}>
          <Text style={styles.kicker}>Next update</Text>
          <Text style={styles.body}>Today’s revenue, failed charges, and Take Payment land here. Nothing on this screen moves money.</Text>
        </View>
      </View>
    </OwnerPage>
  );
}

const styles = StyleSheet.create({
  title: { paddingHorizontal: 20, fontFamily: fontFamilies.interBold, fontSize: 34, color: ownerBright.ink },
  card: {
    margin: 16,
    backgroundColor: ownerBright.card,
    borderRadius: 22,
    padding: 18,
    gap: 6,
  },
  kicker: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.gold },
  body: { fontFamily: fontFamilies.interRegular, color: ownerBright.secondary, fontSize: 16, lineHeight: 22 },
});
