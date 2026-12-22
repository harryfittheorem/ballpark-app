import { Search, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { searchOwnerBookingMembers } from '@/api/ownerCalendars';
import { isUuid } from '@/owner/ids';
import { memberMatches } from '@/owner/logic';
import type { MemberProfile } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Avatar, Sheet } from './chrome';

export function filterBookingContacts(
  members: MemberProfile[],
  locationId: string,
  query: string,
): MemberProfile[] {
  return members.filter(
    (member) =>
      member.locationId === locationId &&
      member.contactKind !== 'lead' &&
      memberMatches(member, query, null),
  );
}

export function BookContactSearchSheet({
  visible,
  onClose,
  onSelect,
}: {
  visible: boolean;
  onClose: () => void;
  onSelect: (member: MemberProfile) => void;
}) {
  const owner = useOwner();
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [query, setQuery] = useState('');
  const [remoteMembers, setRemoteMembers] = useState<MemberProfile[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const seqRef = useRef(0);

  const locationId = owner.state.locationId;
  const localMembers = useMemo(
    () =>
      owner.state.members.filter(
        (member) => member.locationId === locationId && member.contactKind !== 'lead',
      ),
    [owner.state.members, locationId],
  );

  useEffect(() => {
    if (!visible) {
      setQuery('');
      setRemoteMembers(null);
      setSearching(false);
      setSearchError(null);
    }
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const trimmed = query.trim();
    if (owner.preview || !trimmed || !isUuid(locationId)) {
      setRemoteMembers(null);
      setSearching(false);
      setSearchError(null);
      return;
    }

    const requestId = ++seqRef.current;
    setSearching(true);
    setSearchError(null);

    const timer = setTimeout(() => {
      void searchOwnerBookingMembers(locationId, trimmed, localMembers)
        .then((res) => {
          if (seqRef.current !== requestId) return;
          if (!res.ok) {
            setSearchError(res.message);
            setRemoteMembers(null);
          } else {
            setRemoteMembers(res.members);
            setSearchError(null);
          }
        })
        .catch(() => {
          if (seqRef.current !== requestId) return;
          setSearchError('Could not reach contact search. Showing loaded members.');
          setRemoteMembers(null);
        })
        .finally(() => {
          if (seqRef.current === requestId) setSearching(false);
        });
    }, 200);

    return () => {
      clearTimeout(timer);
    };
  }, [visible, query, locationId, owner.preview, localMembers]);

  const displayedMembers = useMemo(() => {
    if (remoteMembers !== null && query.trim().length > 0) {
      return remoteMembers;
    }
    return filterBookingContacts(owner.state.members, locationId, query);
  }, [remoteMembers, owner.state.members, locationId, query]);

  const initialLoading = !localMembers.length && !owner.preview && owner.loading;

  return (
    <Sheet
      testID="book-pick-sheet"
      visible={visible}
      title="Book Session"
      onClose={onClose}
      header={
        <View style={styles.searchWrap}>
          <View testID="book-contact-search-bar" style={styles.searchBar}>
            <Search color={palette.muted} size={18} strokeWidth={2.2} />
            <TextInput
              testID="book-contact-search-input"
              value={query}
              onChangeText={setQuery}
              placeholder="Search name, parent, phone, or email…"
              placeholderTextColor={palette.muted}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              style={styles.searchInput}
            />
            {query.length > 0 ? (
              <Pressable
                testID="book-contact-search-clear"
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                onPress={() => setQuery('')}
                style={styles.clearBtn}
              >
                <X color={palette.secondary} size={16} strokeWidth={2.4} />
              </Pressable>
            ) : null}
          </View>
          {searching ? (
            <Text testID="book-contact-searching" style={styles.statusHint}>
              Searching contacts…
            </Text>
          ) : null}
          {searchError ? (
            <Text testID="book-contact-search-error" style={styles.errorHint}>
              {searchError}
            </Text>
          ) : null}
        </View>
      }
    >
      {initialLoading ? (
        <Text testID="book-pick-loading" style={styles.empty}>
          Loading members…
        </Text>
      ) : displayedMembers.length === 0 ? (
        <Text testID="book-pick-empty" style={styles.empty}>
          {query.trim()
            ? 'No matching members found.'
            : 'No members at this location yet.'}
        </Text>
      ) : (
        displayedMembers.map((member) => {
          const contactDetail = member.phone || member.email || null;
          const isPastDue = member.status === 'payment_overdue';
          return (
            <Pressable
              key={member.kidId || member.id}
              testID={`book-pick-${member.kidId}`}
              accessibilityRole="button"
              style={styles.row}
              onPress={() => onSelect(member)}
            >
              <Avatar initials={member.initials} />
              <View style={styles.rowCopy}>
                <View style={styles.titleLine}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {member.name}
                  </Text>
                  {isPastDue ? (
                    <View style={styles.pastDueBadge}>
                      <Text style={styles.pastDueText}>Past due</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {[member.parentName, contactDetail].filter(Boolean).join(' · ') || 'Member'}
                </Text>
              </View>
            </Pressable>
          );
        })
      )}
    </Sheet>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    searchWrap: { gap: 6 },
    searchBar: {
      minHeight: ownerHit.min,
      borderRadius: 16,
      backgroundColor: palette.quiet,
      paddingHorizontal: 12,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    searchInput: {
      flex: 1,
      minHeight: ownerHit.min,
      fontFamily: fontFamilies.interRegular,
      fontSize: 15,
      color: palette.ink,
      paddingVertical: 8,
    },
    clearBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: palette.card,
      alignItems: 'center',
      justifyContent: 'center',
    },
    statusHint: {
      fontFamily: fontFamilies.interMedium,
      fontSize: 12,
      color: palette.muted,
      paddingHorizontal: 4,
    },
    errorHint: {
      fontFamily: fontFamilies.interMedium,
      fontSize: 12,
      color: palette.danger,
      paddingHorizontal: 4,
    },
    row: {
      minHeight: 62,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.hairline,
    },
    rowCopy: { flex: 1 },
    titleLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    rowTitle: {
      flexShrink: 1,
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 15,
      color: palette.ink,
    },
    rowSub: {
      marginTop: 2,
      fontFamily: fontFamilies.interRegular,
      fontSize: 13,
      color: palette.muted,
    },
    pastDueBadge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: palette.dangerBg,
    },
    pastDueText: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 11,
      color: palette.danger,
    },
    empty: {
      paddingVertical: 20,
      fontFamily: fontFamilies.interRegular,
      fontSize: 14,
      color: palette.muted,
      textAlign: 'center',
    },
  });
}
