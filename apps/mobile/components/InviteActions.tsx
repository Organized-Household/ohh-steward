// After an invite is made: Send invite email and Share link (DIP-S5.1 B-3, B-4, R-5). Sharing uses
// React Native's own Share sheet, so no new native module is needed. Sending the email makes a new
// link, so Share link then asks for a new one too (unless the route refused before making one). "Sent" shows only when the route says so.
import { sendInviteUrl, type AppEnv } from '@ohh/shared';
import { Banner, Button } from '@ohh/shared/ui';
import { useState } from 'react';
import { Share, View } from 'react-native';
import type { RpcClient } from '../lib/idle-settings';
import { INVITE_TEXT, renewInvite, sendInviteEmail, shareMessage, type MadeLink } from '../lib/invites';

type Note = { ok: boolean; text: string } | null;

export function InviteActions({
  appEnv,
  accessToken,
  client,
  invite,
  firstLink,
  inviterName,
  householdName,
}: {
  appEnv: AppEnv;
  accessToken: string;
  client: RpcClient;
  invite: { id: string; email: string };
  /** The link made with the invite; null when a new one has to be made first. */
  firstLink: Pick<MadeLink, 'token' | 'expiresAt'> | null;
  inviterName: string;
  householdName: string;
}) {
  const [link, setLink] = useState(firstLink);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState<'email' | 'share' | null>(null);

  async function share() {
    if (busy) return;
    setBusy('share');
    setNote(null);
    let current = link;
    if (current === null) {
      const renewed = await renewInvite(client, invite.id);
      if (!renewed.ok) {
        setBusy(null);
        setNote({ ok: false, text: renewed.message });
        return;
      }
      current = renewed;
    }
    // A link stays usable here until the email makes a new one.
    setLink(current);
    try {
      await Share.share({ message: shareMessage(appEnv, current, inviterName, householdName) });
    } catch {
      // The sheet was closed or could not open; the link is unchanged.
    }
    setBusy(null);
  }

  async function email() {
    if (busy) return;
    setBusy('email');
    setNote(null);
    const result = await sendInviteEmail(fetch, sendInviteUrl(appEnv), accessToken, invite);
    // Once the route made a new link, any earlier one is dead: Share then asks for a new one.
    if (result.linkChanged) setLink(null);
    setBusy(null);
    setNote({ ok: result.sent, text: result.message });
  }

  return (
    <View style={{ gap: 8 }}>
      {note ? <Banner tone={note.ok ? 'notice' : 'error'} title={note.text} /> : null}
      <Button label={busy === 'email' ? INVITE_TEXT.sending : firstLink === null ? INVITE_TEXT.sendAgain : INVITE_TEXT.sendEmail} onPress={() => void email()} disabled={busy !== null} />
      <Button
        label={firstLink === null ? INVITE_TEXT.shareAgain : INVITE_TEXT.shareLink}
        variant="secondary"
        onPress={() => void share()}
        disabled={busy !== null}
      />
    </View>
  );
}
