import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { moneyExact } from '@/owner/money';
import { tapToPayStatus } from '@/owner/tapToPay';
import { ownerBright } from '@/theme/ownerBright';
import { fontFamilies } from '@/theme';

import { Sheet } from './chrome';
import { QuietButton } from './moneyUi';

/**
 * Shows the Tap to Pay control without ever marking a sale paid.
 * The native Terminal SDK and Apple entitlement are not available here.
 */
export function TapToPayControl({ totalCents }: { totalCents: number }) {
  const [open, setOpen] = useState(false);
  const status = tapToPayStatus();
  return (
    <>
      <Pressable
        testID="tap-to-pay"
        accessibilityRole="button"
        accessibilityLabel="Tap to Pay unavailable"
        onPress={() => setOpen(true)}
        style={styles.tap}
      >
        <Text style={styles.title}>Tap Card on iPhone · {moneyExact(totalCents)}</Text>
        <Text testID="tap-to-pay-state" style={styles.state}>Unavailable on this phone</Text>
      </Pressable>
      <Sheet testID="tap-to-pay-sheet" visible={open} title="Tap to Pay isn’t available" onClose={() => setOpen(false)}>
        <Text testID="tap-to-pay-honest" style={styles.honest}>Nothing was charged. A tap payment was not simulated.</Text>
        {status.missing.map((reason, index) => (
          <Text key={reason} testID={`tap-to-pay-reason-${index}`} style={styles.reason}>{reason}</Text>
        ))}
        <QuietButton testID="tap-to-pay-close" label="Close" onPress={() => setOpen(false)} />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  tap: {
    minHeight: 56,
    borderRadius: 18,
    backgroundColor: ownerBright.card,
    borderWidth: 1,
    borderColor: ownerBright.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  title: {
    fontFamily: fontFamilies.interBold,
    fontSize: 16,
    lineHeight: 20,
    color: ownerBright.ink,
    textAlign: 'center',
  },
  state: {
    marginTop: 2,
    fontFamily: fontFamilies.interSemiBold,
    fontSize: 13,
    lineHeight: 18,
    color: ownerBright.warning,
    textAlign: 'center',
  },
  honest: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: 15,
    lineHeight: 22,
    color: ownerBright.ink,
    marginBottom: 8,
  },
  reason: {
    fontFamily: fontFamilies.interRegular,
    fontSize: 14,
    lineHeight: 20,
    color: ownerBright.secondary,
    marginBottom: 8,
  },
});
