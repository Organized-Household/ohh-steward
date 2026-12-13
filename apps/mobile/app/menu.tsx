import { nativeFontFamilies, space, typeScale } from '@ohh/shared';
import { Banner, Button, useThemeColors } from '@ohh/shared/ui';
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CloseButton } from '../components/CloseButton';
import { MenuRow } from '../components/MenuRow';
import { loadMe, type MeResult } from '../lib/me';
import { MENU_TEXT, initialOf, menuFor, roleLine } from '../lib/menu';
import { useAuth } from '../lib/session';

// Menu (S6.1 AC1, AC3; DIP-S6.1 D-2 to D-4; EverMenu mockup). Rows come from menuFor, which
// gives no rows unless the person's own row was read and checked (fail closed). The database
// rules still decide what each person may see and do behind every screen.
export default function Menu() {
  const { config, client, state } = useAuth();
  const colors = useThemeColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [result, setResult] = useState<MeResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    setResult(null);
    void loadMe(client).then((next) => {
      if (active) setResult(next);
    });
    return () => {
      active = false;
    };
  }, [client, state.status, attempt]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;

  const me = result?.status === 'ok' ? result.me : null;
  const groups = menuFor(me);
  const open = (href: string) => router.replace(href);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/home'));
  async function signOut() {
    if (signingOut || !client) return;
    setSigningOut(true);
    await client.auth.signOut({ scope: 'local' });
  }

  const body = (weight: 400 | 500 | 600, size: number, lineHeight: number, color: string) => ({
    fontFamily: nativeFontFamilies.body[weight],
    fontSize: size,
    lineHeight,
    color,
  });

  return (
    <View style={{ flex: 1, backgroundColor: colors.dark }}>
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top + 14,
          paddingBottom: insets.bottom + space.xl,
          paddingHorizontal: space.page,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text
            style={{
              fontFamily: nativeFontFamilies.display[600],
              fontSize: typeScale.appBar.size,
              lineHeight: typeScale.appBar.lineHeight,
              color: colors.onDark,
            }}
          >
            Steward
          </Text>
          <CloseButton label={MENU_TEXT.close} onPress={close} />
        </View>

        {state.status === 'loading' || result === null ? (
          <ActivityIndicator accessibilityLabel="Loading" color={colors.onDark} style={{ marginTop: space.xl }} />
        ) : null}

        {me ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: space.xl, marginBottom: space.l }}>
            <View
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
              style={{
                width: 52,
                height: 52,
                borderRadius: 26,
                backgroundColor: me.role === 'child' ? colors.tint : colors.accent,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={body(600, 19, 24, colors.dark)}>{initialOf(me.displayName)}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text
                accessibilityRole="header"
                style={{
                  fontFamily: nativeFontFamilies.display[500],
                  fontSize: 26,
                  lineHeight: 32,
                  color: colors.onDark,
                }}
              >
                {me.displayName}
              </Text>
              <Text style={body(400, 14, 20, colors.soft)}>{roleLine(me)}</Text>
            </View>
          </View>
        ) : null}

        {result?.status === 'none' ? (
          <Text style={{ ...body(400, 16, 24, colors.soft), marginTop: space.xl }}>{MENU_TEXT.noHousehold}</Text>
        ) : null}

        {result?.status === 'error' ? (
          <View style={{ marginTop: space.xl, gap: space.m }}>
            <Banner title={MENU_TEXT.loadFailed} tone="error" />
            <Button label={MENU_TEXT.tryAgain} variant="accent" onPress={() => setAttempt((n) => n + 1)} />
          </View>
        ) : null}

        <View accessibilityRole="menu" style={{ marginTop: space.xs }}>
          {groups.map((group, index) => (
            <View key={group.title}>
              <Text
                accessibilityRole="header"
                style={{
                  ...body(600, 12, 16, colors.accent),
                  letterSpacing: 1.7,
                  marginTop: index === 0 ? space.xs : 18,
                  marginBottom: 2,
                }}
              >
                {group.title.toUpperCase()}
              </Text>
              {group.rows.map((row) => {
                const href = row.href;
                return (
                  <MenuRow
                    key={row.label}
                    label={row.label}
                    comingSoon={MENU_TEXT.comingSoon}
                    onPress={href ? () => open(href) : undefined}
                  />
                );
              })}
            </View>
          ))}
        </View>

        <View style={{ flexGrow: 1, minHeight: space.xl }} />

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.l }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy: signingOut }}
            disabled={signingOut}
            onPress={() => void signOut()}
            style={{ minHeight: 44, justifyContent: 'center' }}
          >
            <Text style={body(400, 15, 22, colors.soft)}>{MENU_TEXT.signOut}</Text>
          </Pressable>
          <Text importantForAccessibility="no" accessibilityElementsHidden style={body(400, 15, 22, colors.soft)}>
            ·
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => open('/settings')}
            style={{ minHeight: 44, justifyContent: 'center' }}
          >
            <Text style={body(400, 15, 22, colors.soft)}>{MENU_TEXT.settings}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}
