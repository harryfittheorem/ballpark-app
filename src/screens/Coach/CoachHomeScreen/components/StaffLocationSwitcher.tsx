/**
 * Compact location switcher pill + modal sheet for multi-location staff.
 *
 * Renders nothing when the signed-in staff member only has access to 0 or 1
 * location so single-location staff see zero extra clutter.
 */

import { Check, ChevronDown, MapPin, X } from 'lucide-react-native';
import { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { useStaffLocation } from '@/hooks/useStaffLocation';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';

export default function StaffLocationSwitcher() {
  const {
    locations,
    selectedLocationId,
    selectedLocation,
    setSelectedLocationId,
    hasMultipleLocations,
  } = useStaffLocation();

  const [open, setOpen] = useState(false);

  if (!hasMultipleLocations) return null;

  const activeLabel = selectedLocation ? selectedLocation.name : 'All Locations';

  const handleSelect = (id: string | null) => {
    setSelectedLocationId(id);
    setOpen(false);
  };

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.trigger, pressed && styles.triggerPressed]}
        accessibilityRole="button"
        accessibilityLabel={`Active location filter: ${activeLabel}. Tap to switch location.`}
      >
        <MapPin size={14} color={colors.gold} strokeWidth={2} />
        <Text style={styles.triggerText} numberOfLines={1}>
          {activeLabel}
        </Text>
        <ChevronDown size={14} color={colors.gold} strokeWidth={2} />
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>SWITCH LOCATION</Text>
              <Pressable
                onPress={() => setOpen(false)}
                style={styles.closeBtn}
                accessibilityRole="button"
                accessibilityLabel="Close location switcher"
              >
                <X size={18} color={colors.textLight} />
              </Pressable>
            </View>

            <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
              {/* All Locations option */}
              <Pressable
                onPress={() => handleSelect(null)}
                style={[
                  styles.option,
                  selectedLocationId === null && styles.optionSelected,
                ]}
                accessibilityRole="radio"
                accessibilityState={{ checked: selectedLocationId === null }}
              >
                <View style={styles.optionTextWrap}>
                  <Text
                    style={[
                      styles.optionName,
                      selectedLocationId === null && styles.optionNameSelected,
                    ]}
                  >
                    All Locations
                  </Text>
                  <Text style={styles.optionSub}>
                    Show all {locations.length} assigned facilities
                  </Text>
                </View>
                {selectedLocationId === null ? (
                  <Check size={18} color={colors.gold} strokeWidth={2.2} />
                ) : null}
              </Pressable>

              {/* Individual authorized locations */}
              {locations.map((loc) => {
                const isSelected = selectedLocationId === loc.id;
                const cityState = [loc.city, loc.state].filter(Boolean).join(', ');
                return (
                  <Pressable
                    key={loc.id}
                    onPress={() => handleSelect(loc.id)}
                    style={[styles.option, isSelected && styles.optionSelected]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isSelected }}
                  >
                    <View style={styles.optionTextWrap}>
                      <Text
                        style={[
                          styles.optionName,
                          isSelected && styles.optionNameSelected,
                        ]}
                        numberOfLines={1}
                      >
                        {loc.name}
                      </Text>
                      {cityState ? (
                        <Text style={styles.optionSub} numberOfLines={1}>
                          {cityState}
                        </Text>
                      ) : null}
                    </View>
                    {isSelected ? (
                      <Check size={18} color={colors.gold} strokeWidth={2.2} />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginTop: spacing.base,
    gap: 6,
    paddingHorizontal: spacing.lg,
    paddingVertical: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.gold,
    backgroundColor: 'rgba(212, 175, 55, 0.10)',
    maxWidth: '100%',
  },
  triggerPressed: {
    opacity: 0.75,
  },
  triggerText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
    flexShrink: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.darker,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing['3xl'],
    paddingTop: spacing['2xl'],
    paddingBottom: spacing['5xl'],
    maxHeight: '70%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing['2xl'],
  },
  sheetTitle: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    letterSpacing: tracking.wide,
  },
  closeBtn: {
    padding: spacing.xs,
  },
  list: {
    flexGrow: 0,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darkest,
    marginBottom: spacing.base,
    gap: spacing.md,
  },
  optionSelected: {
    borderColor: colors.gold,
    backgroundColor: 'rgba(212, 175, 55, 0.08)',
  },
  optionTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  optionName: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.base,
  },
  optionNameSelected: {
    color: colors.gold,
  },
  optionSub: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
});
