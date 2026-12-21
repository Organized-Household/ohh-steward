// STEW-140 review list (DIP-STEW-140 D-3): each waiting row with its date, description, amount and a
// category chip that opens the household's categories, plus Approve and Remove; then Approve all
// (copies left for a one-by-one decision, B-3 (a)) and Remove all. The Import screen loads the list
// and does the saving (lib/import-review.ts); this component only shows it.
import { Badge, Banner, Button, Card, Input, Text } from '@ohh/shared/ui';
import { useState } from 'react';
import { View } from 'react-native';
import type { Category } from '../lib/categories';
import {
  REVIEW_TEXT,
  approveAllIds,
  approveAllLabel,
  offeredCategories,
  reviewCountLine,
  rowAmountLabel,
  rowCategoryLabel,
  type ReviewRow,
} from '../lib/import-review';
import { Chip } from './Chip';

export interface ImportReviewProps {
  rows: readonly ReviewRow[];
  categories: readonly Category[];
  currencyOf: (budgetId: string) => string;
  busy: boolean;
  message: string | null;
  error: string | null;
  onPickCategory: (row: ReviewRow, categoryId: string | null) => void;
  /** STEW-169: adds a category of the row's type and picks it; true when it worked. */
  onAddCategory?: (row: ReviewRow, name: string) => Promise<boolean>;
  onApprove: (ids: string[]) => void;
  onRemove: (ids: string[]) => void;
}

export function ImportReview({
  rows,
  categories,
  currencyOf,
  busy,
  message,
  error,
  onPickCategory,
  onAddCategory,
  onApprove,
  onRemove,
}: ImportReviewProps) {
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const toApprove = approveAllIds(rows);

  return (
    <View style={{ gap: 12 }}>
      <Text variant="section" level={2}>
        {REVIEW_TEXT.heading}
      </Text>
      {message ? <Banner tone="notice" title={message} /> : null}
      {error ? <Banner tone="error" title={error} /> : null}
      {rows.length === 0 ? <Text tone="mid">{REVIEW_TEXT.empty}</Text> : <Text tone="mid">{reviewCountLine(rows)}</Text>}

      {rows.map((row) => (
        <Card key={row.id}>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="label">{row.description}</Text>
                <Text variant="small" tone="mid">
                  {row.occurredOn}
                </Text>
              </View>
              <Text variant="label">{rowAmountLabel(row, currencyOf(row.budgetId))}</Text>
            </View>
            {row.looksLikeCopy ? <Badge label={REVIEW_TEXT.copy} tone="accent" /> : null}
            <View style={{ alignItems: 'flex-start' }}>
              <Chip
                label={`${rowCategoryLabel(row, categories)} ⌄`}
                accessibilityLabel={`${REVIEW_TEXT.pickCategory}, ${rowCategoryLabel(row, categories)}`}
                selected={false}
                onPress={() => setOpenRow((open) => (open === row.id ? null : row.id))}
              />
            </View>
            {openRow === row.id ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {offeredCategories(categories, row.direction).map((c) => (
                  <Chip
                    key={c.id}
                    label={c.name}
                    selected={c.id === row.categoryId}
                    onPress={() => {
                      setOpenRow(null);
                      onPickCategory(row, c.id);
                    }}
                  />
                ))}
                <Chip
                  label={REVIEW_TEXT.noCategory}
                  selected={row.categoryId === null}
                  onPress={() => {
                    setOpenRow(null);
                    onPickCategory(row, null);
                  }}
                />
                {onAddCategory ? (
                  // STEW-178: inside the wrapping row of chips, a row with flex: 1 shrank the box to a
                  // sliver under the Add button. The box now takes the full width, with Add below it.
                  <View style={{ width: '100%', gap: 8, alignItems: 'flex-start' }}>
                    <View style={{ alignSelf: 'stretch' }}>
                      <Input
                        id={`new-category-${row.id}`}
                        label={REVIEW_TEXT.newCategoryLabel(row.direction === 'income')}
                        maxLength={60}
                        value={newName}
                        onChangeText={setNewName}
                      />
                    </View>
                    <Button
                      label={REVIEW_TEXT.addCategory}
                      variant="secondary"
                      disabled={busy || adding || newName.trim() === ''}
                      onPress={() => {
                        setAdding(true);
                        void onAddCategory(row, newName).then((done) => {
                          setAdding(false);
                          if (done) {
                            setNewName('');
                            setOpenRow(null);
                          }
                        });
                      }}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Button label={REVIEW_TEXT.approve} disabled={busy} onPress={() => onApprove([row.id])} />
              </View>
              <View style={{ flex: 1 }}>
                <Button label={REVIEW_TEXT.remove} variant="secondary" disabled={busy} onPress={() => onRemove([row.id])} />
              </View>
            </View>
          </View>
        </Card>
      ))}

      {rows.length > 0 ? (
        <>
          <Button
            label={busy ? REVIEW_TEXT.working : approveAllLabel(rows)}
            disabled={busy || toApprove.length === 0}
            onPress={() => onApprove(toApprove)}
          />
          <Button
            label={REVIEW_TEXT.removeAll}
            variant="secondary"
            disabled={busy}
            onPress={() => onRemove(rows.map((r) => r.id))}
          />
        </>
      ) : null}
    </View>
  );
}
