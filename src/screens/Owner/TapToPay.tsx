import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { moneyExact } from '@/owner/money';
import { TAP_TO_PAY_SHEET_BODY } from '@/owner/tapToPay';
import { type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Sheet } from './chrome';
import { QuietButton } from './moneyUi';

/**
 * Shows Tap to Pay without ever marking a sale paid.
 * The native reader setup is not in this build, so the button only explains that.
 */
export function TapToPayControl({ totalCents }: { totalCents: number }) {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const [open, setOpen] = useState(false);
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
      <Sheet testID="tap-to-pay-sheet" visible={open} title="Tap to Pay isn't available" onClose={() => setOpen(false)}>
        <Text testID="tap-to-pay-honest" style={styles.honest}>{TAP_TO_PAY_SHEET_BODY}</Text>
        <QuietButton testID="tap-to-pay-close" label="Close" onPress={() => setOpen(false)} />
      </Sheet>
    </>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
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
    fontFamily: fontFamilies.interRegular,
    fontSize: 16,
    lineHeight: 24,
    color: ownerBright.ink,
    marginBottom: 16,
  },
});
}
