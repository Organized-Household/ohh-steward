// S11.7 Import (DIP-S11.7 D-3): the template card and the preview of a read file. The screen that
// holds them (and how the file is picked, B-1) waits for the owner's answer; both parts take the
// reader's result as it is, so the screen only feeds them.
import { Banner, Button, Card, Text } from '@ohh/shared/ui';
import { useState } from 'react';
import { Share, View } from 'react-native';
import {
  IMPORT_TEXT,
  TEMPLATE_TEXT,
  addLabel,
  countLine,
  draftAmountLabel,
  draftCategoryLabel,
  refusedLabel,
  shareTemplate,
  type ImportDraft,
  type RefusedRow,
} from '../lib/csv-import';
import type { Category } from '../lib/categories';
import type { EntryAccount } from '../lib/transactions';
import { Chip } from './Chip';

/** The template's columns and its two example rows, as a parent copies them (D-3 item 1). */
export function TemplateCard() {
  const [failed, setFailed] = useState(false);
  const share = async () => setFailed(!(await shareTemplate((content) => Share.share(content))));
  return (
    <Card>
      <View style={{ gap: 8 }}>
        <Text variant="section">{IMPORT_TEXT.templateHeading}</Text>
        <Text tone="mid">{IMPORT_TEXT.templateColumns}</Text>
        {TEMPLATE_TEXT.split('\n').map((line) => (
          <Text key={line} variant="small">
            {line}
          </Text>
        ))}
        <Button label={IMPORT_TEXT.shareTemplate} variant="secondary" onPress={() => void share()} />
        {failed ? <Banner tone="error" title={IMPORT_TEXT.shareFailed} /> : null}
      </View>
    </Card>
  );
}

export interface ImportPreviewProps {
  drafts: readonly ImportDraft[];
  refused: readonly RefusedRow[];
  categories: readonly Category[];
  currency: string;
  accounts: readonly EntryAccount[];
  accountId: string | null;
  onPickAccount: (id: string) => void;
  busy: boolean;
  message: string | null;
  onAdd: () => void;
  onCancel: () => void;
}

/** The account to add to, the count line, each good row, each refused row, then Add and Cancel. */
export function ImportPreview({
  drafts,
  refused,
  categories,
  currency,
  accounts,
  accountId,
  onPickAccount,
  busy,
  message,
  onAdd,
  onCancel,
}: ImportPreviewProps) {
  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 8 }}>
        <Text variant="label">{IMPORT_TEXT.account}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {accounts.map((a) => (
            <Chip key={a.id} label={a.name} selected={a.id === accountId} onPress={() => onPickAccount(a.id)} />
          ))}
        </View>
      </View>

      <Text variant="section">{countLine({ drafts, refused })}</Text>

      {drafts.length > 0 ? (
        <Card>
          <View style={{ gap: 12 }}>
            {drafts.map((d) => (
              <View key={d.line} style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="label">{d.description}</Text>
                  <Text variant="small" tone="mid">
                    {`${d.occurredOn} · ${draftCategoryLabel(d, categories)}`}
                  </Text>
                </View>
                <Text variant="label">{draftAmountLabel(d, currency)}</Text>
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      {refused.length > 0 ? (
        <Card>
          <View style={{ gap: 8 }}>
            {refused.map((r) => (
              <Text key={r.line} variant="small">
                {refusedLabel(r)}
              </Text>
            ))}
          </View>
        </Card>
      ) : null}

      {message ? <Banner tone="error" title={message} /> : null}
      {drafts.length > 0 ? (
        <Button
          label={busy ? IMPORT_TEXT.adding : addLabel(drafts.length)}
          disabled={busy || accountId === null}
          onPress={onAdd}
        />
      ) : null}
      <Button label={IMPORT_TEXT.cancel} variant="secondary" disabled={busy} onPress={onCancel} />
    </View>
  );
}
