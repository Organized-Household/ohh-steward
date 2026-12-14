import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOAD_PROBLEM_TEXT, loadProblemView } from './load-problem';

const ROOT = join(__dirname, '..');
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');
const SHELL = ['app', '(app)'];

// DIP-STEW-139 D-2, B-1 (a): what the "couldn't load" panel says.
describe('loadProblemView', () => {
  const fallback = "Couldn't load your accounts. Check your connection and try again.";

  it('says the phone is offline, with Try again only', () => {
    expect(loadProblemView('offline', fallback)).toEqual({ text: LOAD_PROBLEM_TEXT.offline, signOut: false });
    expect(LOAD_PROBLEM_TEXT.offline).toBe('You’re offline, or the connection dropped. When you’re back online, tap Try again.');
  });

  it('offers Sign out beside Try again only for a refused session', () => {
    expect(loadProblemView('refused', fallback)).toEqual({ text: LOAD_PROBLEM_TEXT.refused, signOut: true });
  });

  it("shows the page's own text while checking and when the server answered", () => {
    expect(loadProblemView('checking', fallback)).toEqual({ text: fallback, signOut: false });
    expect(loadProblemView('reached', fallback)).toEqual({ text: fallback, signOut: false });
  });
});

describe('the panel (source checks)', () => {
  const panel = read('components', 'LoadProblem.tsx');

  it('re-runs the page load on every Try again, even while a check runs (build note 3)', () => {
    // No busy flag guards Try again; only the newest check's answer is kept.
    expect(panel).toMatch(/function tryAgain\(\) \{\s*void Promise\.resolve\(\)\s*\.then\(\(\) => onTryAgain\(\)\)/);
    expect(panel).not.toMatch(/disabled=\{[^}]*\}\s*onPress=\{tryAgain\}/);
    expect(panel).toContain('mine === generation.current');
  });

  it('signs out only on a tap of Sign out (build note 2)', () => {
    expect(panel.match(/signOut\(\{ scope: 'local' \}\)/g)).toHaveLength(1);
    expect(panel).toMatch(/async function signOut\(\)/);
    expect(panel).toMatch(/view\.signOut \? <Button label=\{LOAD_PROBLEM_TEXT\.signOut\}[^>]*onPress=\{\(\) => void signOut\(\)\}/);
  });
});

// D-4: where the panel and pull down to refresh apply.
const PANEL_PAGES = [
  'account',
  'accounts',
  'add-adult',
  'add-child',
  'add-spending',
  'allowance',
  'allowance-child',
  'approvals',
  'ask-to-buy',
  'categories',
  'delete-account',
  'goal',
  'goals',
  'home',
  'household',
  'import',
  'new-goal',
  'people',
  'settings',
  'transactions',
  'two-step-setup',
];
// Pages with server data and nothing typed that a reload could lose. Form pages (Add spending, Import,
// New goal, Add an adult, Add a child, Two-step setup, Delete account, Preferences) have Try again only.
const PULL_PAGES = ['account', 'accounts', 'allowance', 'allowance-child', 'approvals', 'ask-to-buy', 'categories', 'goal', 'goals', 'home', 'household', 'people', 'transactions'];

describe('where it applies', () => {
  it('shows the panel on every page with server data, with no failure Banner of its own', () => {
    for (const page of PANEL_PAGES) {
      const source = read(...SHELL, `${page}.tsx`);
      expect(source, page).toContain('<LoadProblem');
      expect(source, page).not.toMatch(/title=\{\w+\.loadFailed\} \/>\s*<Button label=\{\w+\.tryAgain\}/);
    }
    for (const body of ['BudgetHome', 'ChildHome', 'TwoStepSection']) {
      const source = read('components', `${body}.tsx`);
      expect(source, body).toContain('<LoadProblem');
      expect(source, body).not.toMatch(/title=\{\w+\.loadFailed\} \/>\s*<Button label=\{\w+\.tryAgain\}/);
    }
  });

  it('keeps every page starting below row 2, and hands the pull to the Screen (build note 1)', () => {
    const shellPage = read('components', 'ShellPage.tsx');
    expect(shellPage).toContain('contentTopInset={topInset}');
    expect(shellPage).toContain('onRefresh={onRefresh}');
  });

  it('lets the data pages be pulled down to refresh, and leaves Design alone', () => {
    for (const page of PULL_PAGES) expect(read(...SHELL, `${page}.tsx`), page).toContain('onRefresh={');
    const design = read(...SHELL, 'design.tsx');
    expect(design).not.toContain('onRefresh');
    expect(design).not.toContain('LoadProblem');
  });

  it('never reads a failed "who am I" as "not a parent" on Add an adult or Add a child', () => {
    for (const page of ['add-adult', 'add-child']) {
      expect(read(...SHELL, `${page}.tsx`), page).toContain("result.status === 'error' ? 'error'");
    }
  });

  it('checks before My budget says there is no budget (D-5)', () => {
    expect(read('components', 'BudgetHome.tsx')).toMatch(/no-budget'\) return <CheckedEmpty text=\{PERIOD_TEXT\.noBudget\}/);
    expect(read('components', 'ChildHome.tsx')).toMatch(/no-budget'\) return <CheckedEmpty text=\{CHILD_HOME_TEXT\.noBudget\}/);
    expect(read('components', 'CheckedEmpty.tsx')).toContain("if (kind === 'reached') return <Text tone=\"mid\">{text}</Text>;");
  });

  it('gives the Menu the same wording', () => {
    const menu = read('app', 'menu.tsx');
    expect(menu).toContain('loadProblemView(useProblemKind(');
    expect(menu).toContain('<Banner title={problem.text} tone="error" />');
  });
});
