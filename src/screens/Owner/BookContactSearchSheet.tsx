import { Search, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { SkeletonList } from '@/components/ui/Skeleton';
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

/**
 * Server results only count for the exact location and query that produced them;
 * until the matching response arrives, show the loaded members that match.
 */
export function bookingResults(
  remote: { key: string; members: MemberProfile[] } | null,
  members: MemberProfile[],
  locationId: string,
  query: string,
): MemberProfile[] {
  if (remote && remote.key === searchKey(locationId, query)) return remote.members;
  return filterBookingContacts(members, locationId, query);
}

function searchKey(locationId: string, query: string): string {
  return `${locationId}|${query.trim()}`;
}

export function BookContactSearchSheet({
  visible,
  onClose,
  onSelect,
  onNewLead,
  title = 'Book Session',
  testID = 'book-pick-sheet',
  locationId: sessionLocationId,
  excludeKidIds,
}: {
  visible: boolean;
  onClose: () => void;
  onSelect: (member: MemberProfile) => void;
  /** Shown when someone who is not a member yet can be booked. */
  onNewLead?: () => void;
  title?: string;
  testID?: string;
  /** Defaults to the location selected on the desk. */
  locationId?: string;
  /** Athletes who cannot be picked, such as those already in the session. */
  excludeKidIds?: string[];
}) {
  const owner = useOwner();
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [query, setQuery] = useState('');
  const [remote, setRemote] = useState<{ key: string; members: MemberProfile[] } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const seqRef = useRef(0);

  const locationId = sessionLocationId ?? owner.state.locationId;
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
      setRemote(null);
      setSearching(false);
      setSearchError(null);
    }
  }, [visible]);

  useEffect(() => {
    // Any change retires the request in flight, including clearing the query.
    const requestId = ++seqRef.current;
    if (!visible) return;
    const trimmed = query.trim();
    if (owner.preview || !trimmed || !isUuid(locationId)) {
      setRemote(null);
      setSearching(false);
      setSearchError(null);
      return;
    }

    setSearching(true);
    setSearchError(null);

    const timer = setTimeout(() => {
      void searchOwnerBookingMembers(locationId, trimmed, localMembers)
        .then((res) => {
          if (seqRef.current !== requestId) return;
          if (!res.ok) {
            setSearchError(res.message);
            setRemote(null);
          } else {
            setRemote({ key: searchKey(locationId, trimmed), members: res.members });
            setSearchError(null);
          }
        })
        .catch(() => {
          if (seqRef.current !== requestId) return;
          setSearchError('Could not reach contact search. Showing loaded members.');
          setRemote(null);
        })
        .finally(() => {
          if (seqRef.current === requestId) setSearching(false);
        });
    }, 200);

    return () => {
      clearTimeout(timer);
    };
  }, [visible, query, locationId, owner.preview, localMembers]);

  const matches = useMemo(
    () => bookingResults(remote, owner.state.members, locationId, query),
    [remote, owner.state.members, locationId, query],
  );
  const displayedMembers = excludeKidIds
    ? matches.filter((member) => !excludeKidIds.includes(member.kidId))
    : matches;

  // Server search results stand on their own. Otherwise an empty list only means
  // "no members" once this location has loaded successfully.
  const searched = remote?.key === searchKey(locationId, query);
  const pending = !owner.preview && !searched && matches.length === 0 ? owner.memberLoad : 'ready';

  return (
    <Sheet
      testID={testID}
      visible={visible}
      title={title}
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
          {onNewLead ? (
            <Pressable
              testID="book-new-lead"
              accessibilityRole="button"
              onPress={onNewLead}
              style={styles.newLead}
            >
              <Text style={styles.newLeadText}>+ New lead (not a member yet)</Text>
            </Pressable>
          ) : null}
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
      {pending === 'loading' ? (
        <SkeletonList testID="book-pick-loading" rows={5} tone={{ bone: palette.hairline, surface: palette.card }} />
      ) : pending === 'failed' ? (
        <View testID="book-pick-error">
          <Text style={styles.empty}>Members could not be loaded.</Text>
          <Pressable
            testID="book-pick-retry"
            accessibilityRole="button"
            onPress={owner.retryMembers}
            style={styles.retry}
          >
            <Text style={styles.newLeadText}>Retry</Text>
          </Pressable>
        </View>
      ) : displayedMembers.length === 0 ? (
        <Text testID="book-pick-empty" style={styles.empty}>
          {matches.length > 0
            ? 'Already booked into this session.'
            : query.trim()
              ? 'No matching members found.'
              : 'No members at this location yet.'}
        </Text>
      ) : (
        displayedMembers.map((member) => {
          // An "@" search matched on email (or a name), so show the email.
          const emailSearch = query.includes('@');
          const contactDetail = (emailSearch && member.email) || member.phone || member.email || null;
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
                <Text style={styles.rowSub} numberOfLines={emailSearch ? 2 : 1}>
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
    newLead: {
      minHeight: ownerHit.min,
      justifyContent: 'center',
      alignSelf: 'flex-start',
    },
    newLeadText: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 14,
      color: palette.ink,
    },
    searchWrap: { gap: 6 },
    retry: {
      minHeight: ownerHit.min,
      alignSelf: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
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
