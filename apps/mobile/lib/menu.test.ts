import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Me } from './me';
import {
  MENU_BACKDROP_OPACITY,
  MENU_GROUPS,
  MENU_PANEL_SHARE,
  MENU_TEXT,
  hiddenForPlan,
  initialOf,
  menuBand,
  menuFor,
  menuPanelWidth,
  roleLine,
} from './menu';

// DIP-S6.1 D-2, D-3 (TC-6.1-1, TC-6.1-3).
const owner: Me = { displayName: 'Avery', role: 'parent', isOwner: true };
const parent: Me = { displayName: 'Blake', role: 'parent', isOwner: false };
const otherAdult: Me = { displayName: 'Gran', role: 'other_adult', isOwner: false };
const child: Me = { displayName: 'Sam', role: 'child', isOwner: false };

const PARENT_ONLY = [
  'Household totals',
  'Requests to approve',
  'Import',
  'People and privacy',
  'Categories',
  'Allowance and limits',
  'History',
];

function shape(me: Me | null) {
  return menuFor(me).map((g) => ({ title: g.title, rows: g.rows.map((r) => r.label) }));
}
function labels(me: Me | null) {
  return menuFor(me).flatMap((g) => g.rows.map((r) => r.label));
}

describe('menuFor', () => {
  it('gives a parent both groups in the mockup order', () => {
    const expected = [
      { title: 'Money', rows: ['My budget', 'Accounts', 'Household totals', 'Requests to approve', 'Add spending', 'Transactions', 'Import', 'Savings goals'] },
      { title: 'Household', rows: ['People and privacy', 'Categories', 'Allowance and limits', 'History'] },
    ];
    expect(shape(owner)).toEqual(expected);
    expect(shape(parent)).toEqual(expected);
  });

  it('gives an other adult Money only, with no parent-only row', () => {
    expect(shape(otherAdult)).toEqual([{ title: 'Money', rows: ['My budget', 'Accounts', 'Add spending', 'Transactions', 'Savings goals'] }]);
    for (const label of PARENT_ONLY) expect(labels(otherAdult)).not.toContain(label);
  });

  it('gives a child Money only, with Ask to buy and no parent-only row', () => {
    expect(shape(child)).toEqual([{ title: 'Money', rows: ['My budget', 'Accounts', 'Add spending', 'Transactions', 'Ask to buy', 'Savings goals'] }]);
    for (const label of PARENT_ONLY) expect(labels(child)).not.toContain(label);
  });

  it('gives Ask to buy to children only', () => {
    expect(labels(owner)).not.toContain('Ask to buy');
    expect(labels(otherAdult)).not.toContain('Ask to buy');
  });

  it('opens Categories at /categories for parents only (DIP-S5.4 D-4)', () => {
    const row = (me: Me) => menuFor(me).flatMap((g) => g.rows).find((r) => r.label === 'Categories');
    expect(row(owner)?.href).toBe('/categories');
    expect(row(parent)?.href).toBe('/categories');
    expect(row(child)).toBeUndefined();
    expect(row(otherAdult)).toBeUndefined();
  });

  it('opens Household totals at /household for parents only (DIP-S6.6 D-3, AC3)', () => {
    const row = (me: Me) => menuFor(me).flatMap((g) => g.rows).find((r) => r.label === 'Household totals');
    expect(row(owner)?.href).toBe('/household');
    expect(row(parent)?.href).toBe('/household');
    expect(row(child)).toBeUndefined();
    expect(row(otherAdult)).toBeUndefined();
  });

  it('opens People and privacy at /people for parents only (DIP-S5.2 B-3)', () => {
    const row = (me: Me) => menuFor(me).flatMap((g) => g.rows).find((r) => r.label === 'People and privacy');
    expect(row(owner)?.href).toBe('/people');
    expect(row(parent)?.href).toBe('/people');
    expect(row(child)).toBeUndefined();
    expect(row(otherAdult)).toBeUndefined();
  });

  it('opens Accounts at /accounts for everyone, right after My budget (DIP-S6.7 B-1)', () => {
    for (const me of [owner, parent, otherAdult, child]) {
      const money = menuFor(me).find((g) => g.title === 'Money');
      const rows = money?.rows ?? [];
      const at = rows.findIndex((r) => r.label === 'Accounts');
      expect(rows[at]?.href).toBe('/accounts');
      expect(rows[at - 1]?.label).toBe('My budget');
    }
  });

  it('gives no rows at all when nobody is known', () => {
    expect(menuFor(null)).toEqual([]);
  });

  it('marks only built screens ready, each with a route that exists', () => {
    // DIP-UX8 D-1: the signed-in pages sit in app/(app)/; the brackets keep the folder out of the address.
    const appDir = join(__dirname, '..', 'app');
    const routes = [appDir, join(appDir, '(app)')]
      .flatMap((dir) => readdirSync(dir))
      .filter((f) => f.endsWith('.tsx') && !f.startsWith('_'))
      .map((f) => `/${f.replace(/\.tsx$/, '')}`);
    const all = MENU_GROUPS.flatMap((g) => g.rows);
    const ready = all.filter((r) => r.href !== null);
    expect(ready.map((r) => r.label)).toEqual(['My budget', 'Accounts', 'Household totals', 'Requests to approve', 'Add spending', 'Transactions', 'Import', 'Ask to buy', 'Savings goals', 'People and privacy', 'Categories', 'Allowance and limits', 'History']);
    for (const row of ready) expect(routes).toContain(row.href);
    for (const row of all.filter((r) => r.href === null)) expect(row.href).toBeNull();
  });

  it('lists every row once', () => {
    const all = MENU_GROUPS.flatMap((g) => g.rows.map((r) => r.label));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('menuFor on an Individual plan (DIP-STEW-143 D-3; owner, Dec 14: "Yes, hide both")', () => {
  const shapeOn = (me: Me | null, plan: 'family' | 'individual' | null) =>
    menuFor(me, plan).map((g) => ({ title: g.title, rows: g.rows.map((r) => r.label) }));

  it('drops Household totals and People and privacy, and titles the group "Account"', () => {
    expect(shapeOn(owner, 'individual')).toEqual([
      { title: 'Money', rows: ['My budget', 'Accounts', 'Requests to approve', 'Add spending', 'Transactions', 'Import', 'Savings goals'] },
      { title: 'Account', rows: ['Categories', 'Allowance and limits', 'History'] },
    ]);
  });

  it('keeps the Family menu for Family and for an unread or unknown plan (D-2)', () => {
    expect(shapeOn(owner, 'family')).toEqual(shape(owner));
    expect(shapeOn(owner, null)).toEqual(shape(owner));
    expect(shape(owner).map((g) => g.title)).toEqual(['Money', 'Household']);
  });

  it('changes nothing else for anyone else', () => {
    for (const me of [otherAdult, child]) expect(shapeOn(me, 'individual')).toEqual(shape(me));
    expect(shapeOn(null, 'individual')).toEqual([]);
  });

  it('hides the two screens only on an Individual plan', () => {
    for (const path of ['/household', '/people']) {
      expect(hiddenForPlan(path, 'individual')).toBe(true);
      expect(hiddenForPlan(path, 'family')).toBe(false);
      expect(hiddenForPlan(path, null)).toBe(false);
    }
    for (const path of ['/home', '/categories', '/allowance', '/settings']) expect(hiddenForPlan(path, 'individual')).toBe(false);
  });

  it('sends a direct route to either screen to My budget, and the Menu reads the plan', () => {
    const app = (file: string) => readFileSync(join(__dirname, '..', 'app', ...file.split('/')), 'utf8');
    expect(app('(app)/people.tsx')).toContain('if (hiddenForPlan(PEOPLE_PATH, shell.plan)) return <Redirect href="/home" />;');
    expect(app('(app)/household.tsx')).toContain('if (hiddenForPlan(HOUSEHOLD_PATH, shell.plan)) return <Redirect href="/home" />;');
    expect(app('menu.tsx')).toContain('menuFor(me, plan)');
    expect(app('(app)/settings.tsx')).toContain('nicknameWordsFor(names?.plan ?? null)');
  });
});

describe('roleLine (DIP-STEW-145 B-3: the profile card\'s words)', () => {
  it('names the owner, other parents and everyone else', () => {
    expect(roleLine(owner)).toBe('Account Owner');
    expect(roleLine(parent)).toBe('Parent');
    expect(roleLine(otherAdult)).toBe('Member of the family');
    expect(roleLine(child)).toBe('Member of the family');
  });

  it('never calls a non-parent the owner', () => {
    expect(roleLine({ ...child, isOwner: true })).toBe('Member of the family');
    expect(roleLine({ ...otherAdult, isOwner: true })).toBe('Member of the family');
  });
});

describe('Menu without Sign out or Settings (DIP-STEW-145 D-6)', () => {
  const app = (file: string) => readFileSync(join(__dirname, '..', 'app', ...file.split('/')), 'utf8');
  it('has no Settings or Sign out text', () => {
    expect(MENU_TEXT).not.toHaveProperty('settings');
    expect(MENU_TEXT).not.toHaveProperty('signOut');
  });

  it('no longer signs out or opens Settings from the Menu screen', () => {
    const menu = app('menu.tsx');
    expect(menu).not.toContain('signOut(');
    expect(menu).not.toContain("'/settings'");
  });
});

describe('initialOf', () => {
  it('gives the first letter, upper-cased', () => {
    expect(initialOf('avery')).toBe('A');
    expect(initialOf('  Blake')).toBe('B');
    expect(initialOf('élise')).toBe('É');
  });

  it('keeps a whole emoji, and gives ? for nothing', () => {
    expect(initialOf('😀 Sam')).toBe('😀');
    expect(initialOf('   ')).toBe('?');
    expect(initialOf('')).toBe('?');
  });
});

describe('MENU_TEXT', () => {
  it('holds the fixed lines', () => {
    expect(MENU_TEXT.noHousehold).toBe("Your account isn't part of a household yet.");
    expect(MENU_TEXT.loadFailed).toBe("Couldn't load the menu. Check your connection and try again.");
    expect(MENU_TEXT.comingSoon).toBe('Coming soon');
  });
});

describe('menu panel size', () => {
  it('covers 75% of the screen width', () => {
    expect(MENU_PANEL_SHARE).toBe(0.75);
    expect(menuPanelWidth(400)).toBe(300);
    expect(menuPanelWidth(800)).toBe(600);
  });
  it('rounds to whole pixels', () => {
    expect(menuPanelWidth(393)).toBe(295);
  });
  it('leaves part of the screen behind visible and dimmed', () => {
    expect(menuPanelWidth(1000)).toBeLessThan(1000);
    expect(MENU_BACKDROP_OPACITY).toBeGreaterThan(0);
    expect(MENU_BACKDROP_OPACITY).toBeLessThan(1);
  });
  it('gives no width for a missing or bad screen width', () => {
    expect(menuPanelWidth(0)).toBe(0);
    expect(menuPanelWidth(-10)).toBe(0);
    expect(menuPanelWidth(Number.NaN)).toBe(0);
  });
});

// DIP-UX4 D-2 (owner, Dec 13): the panel stays between the banner's hairline and the footer line.
describe('menuBand', () => {
  const insets = { top: 47, bottom: 34 };

  it('runs from the hairline to the footer line when the Menu covers the whole window', () => {
    expect(menuBand({ rootTop: 0, rootHeight: 844, lineY: 160, footerTop: 790, insets })).toEqual({ top: 160, bottom: 790 });
  });

  it('stops at the bottom safe-area edge with no footer (production)', () => {
    expect(menuBand({ rootTop: 0, rootHeight: 844, lineY: 160, footerTop: null, insets })).toEqual({ top: 160, bottom: 810 });
  });

  it('turns window lines into the Menu screen\'s own when it starts lower or ends at the footer', () => {
    // Android: the Menu screen starts 24 down and ends at the footer's top line.
    expect(menuBand({ rootTop: 24, rootHeight: 766, lineY: 160, footerTop: 790, insets })).toEqual({ top: 136, bottom: 766 });
  });

  it('uses the top safe inset until Home has measured the hairline', () => {
    expect(menuBand({ rootTop: 0, rootHeight: 844, lineY: null, footerTop: 790, insets })).toEqual({ top: 47, bottom: 790 });
  });

  it('is never negative, never past the screen, and bottom is never above top', () => {
    expect(menuBand({ rootTop: 500, rootHeight: 300, lineY: 100, footerTop: 2000, insets })).toEqual({ top: 0, bottom: 300 });
    expect(menuBand({ rootTop: 0, rootHeight: 844, lineY: 700, footerTop: 600, insets })).toEqual({ top: 700, bottom: 700 });
    expect(menuBand({ rootTop: Number.NaN, rootHeight: Number.NaN, lineY: Number.NaN, footerTop: null, insets })).toEqual({ top: 0, bottom: 0 });
  });
});
