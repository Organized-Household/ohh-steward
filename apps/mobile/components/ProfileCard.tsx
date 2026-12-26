// The profile card (STEW-145; DIP-STEW-145 D-2 to D-5). A React Native Modal, so nothing native is
// added: a dimmed backdrop that closes the card when tapped (Android Back closes it too), and a panel
// in the card colour just under the banner's top row at the right. Inside: a bigger initials circle,
// the role, then one row with Preferences at the left and Sign out at the right (B-2: no name line).
import { space } from '@ohh/shared';
import { useFontFamilies, useThemeColors } from '@ohh/shared/ui';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { initialsOf, type Me } from '../lib/me';
import { MENU_BACKDROP_OPACITY } from '../lib/menu';
import { useMenuBounds } from '../lib/menu-bounds';
import { PROFILE_AVATAR_SIZE, PROFILE_CARD_MAX_WIDTH, PROFILE_ROW_GAP, PROFILE_TEXT, profileRole } from '../lib/profile-card';

export function ProfileCard({
  me,
  planLine = null,
  visible,
  onClose,
  onPreferences,
  onSignOut,
}: {
  me: Me;
  /** STEW-197 D-2: "Family-Yearly" and the like, for parents; null shows nothing. */
  planLine?: string | null;
  visible: boolean;
  onClose: () => void;
  onPreferences: () => void;
  onSignOut: () => Promise<void>;
}) {
  const colors = useThemeColors();
  const fonts = useFontFamilies();
  const { lineY } = useMenuBounds();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  }

  const link = {
    fontFamily: fonts.body[600],
    fontSize: 16,
    lineHeight: 22,
    color: colors.ink,
  };

  return (
    <Modal transparent animationType="fade" visible={visible} onRequestClose={onClose} statusBarTranslucent>
      <View style={StyleSheet.absoluteFill}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={PROFILE_TEXT.close}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.ink, opacity: MENU_BACKDROP_OPACITY }]}
        />
        <View
          accessibilityViewIsModal
          style={{
            position: 'absolute',
            top: (lineY ?? 64) + space.xs,
            right: 16,
            width: PROFILE_CARD_MAX_WIDTH,
            maxWidth: '92%',
            backgroundColor: colors.card,
            borderRadius: 16,
            paddingTop: space.l,
            paddingBottom: space.s,
            paddingHorizontal: space.l,
            alignItems: 'center',
          }}
        >
          <View
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            style={{
              minWidth: PROFILE_AVATAR_SIZE,
              minHeight: PROFILE_AVATAR_SIZE,
              paddingHorizontal: 6,
              borderRadius: 999,
              backgroundColor: me.role === 'child' ? colors.tint : colors.accent,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontFamily: fonts.body[600], fontSize: 26, lineHeight: 32, color: colors.dark }}>
              {initialsOf(me.displayName)}
            </Text>
          </View>
          <Text
            style={{ fontFamily: fonts.body[400], fontSize: 15, lineHeight: 22, color: colors.muted, marginTop: space.s, textAlign: 'center' }}
          >
            {profileRole(me)}
          </Text>
          {planLine ? (
            <Text style={{ fontFamily: fonts.body[400], fontSize: 15, lineHeight: 22, color: colors.muted, textAlign: 'center' }}>{planLine}</Text>
          ) : null}
          <View
            style={{
              alignSelf: 'stretch',
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginTop: PROFILE_ROW_GAP,
            }}
          >
            <Pressable accessibilityRole="button" onPress={onPreferences} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={link}>{PROFILE_TEXT.preferences}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ busy: signingOut }}
              disabled={signingOut}
              onPress={() => void signOut()}
              style={{ minHeight: 44, justifyContent: 'center' }}
            >
              <Text style={link}>{PROFILE_TEXT.signOut}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
