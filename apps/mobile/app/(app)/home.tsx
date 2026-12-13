import { Redirect } from 'expo-router';
import { useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddSpendingButton } from '../../components/AddSpendingButton';
import { ShellPage } from '../../components/ShellPage';
import { BudgetHome } from '../../components/BudgetHome';
import type { Budget } from '../../lib/accounts';
import { budgetLabel } from '../../lib/home';
import { useAuth } from '../../lib/session';

// Placeholder Home (DIP-S3.1 D-7, DIP-S3.2 D-9, DIP-S3.3 D-6, DIP-S6.1 D-8): later stories fill it.
// DIP-UX1 D-4: the family banner (menu button, emblem, the household's name, "Powered by Steward")
// replaces the big app-name block. DIP-UX2 D-5: the banner shows the family nickname when set, else
// the household name, and is read again each time Home comes into view, so a nickname saved in
// Settings shows straight away. While the first read loads the line stays empty. The menu button opens the Menu; "+" opens Add spending.
// DIP-UX4: the signed-in line with the email is gone (owner, Dec 13); the banner shows the person's initials circle
// instead, read with my_person each time Home comes into view, and the slim row under the hairline
// shows the screen's title. DIP-S6.5 D-3, D-4, DIP-S6.2 D-2: the body is the picked budget (first setup,
// or left to spend and its categories); the title row shows that budget's name ("My budget" for the
// person's own) in place of "Home", and "+" opens Add spending for it.
// DIP-UX7: the banner and its two reads moved to the app shell, which every signed-in page now uses;
// My budget is the one page with no Back. DIP-UX8: the shell is drawn once by app/(app)/_layout.tsx and
// the page gives it its title through ShellPage.
const HOME_TITLE = 'Home';

export default function Home() {
  const { config, client, state } = useAuth();
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState<Budget | null>(null);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <ShellPage title={HOME_TITLE} state="loading" />;
  return (
    <ShellPage
      title={shown ? budgetLabel(shown) : HOME_TITLE}
      after={<AddSpendingButton budgetId={shown?.id ?? null} bottom={insets.bottom} />}
    >
      <BudgetHome supabase={client} onShown={setShown} />
    </ShellPage>
  );
}
