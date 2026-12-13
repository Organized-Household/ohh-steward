// The two lines the Menu panel stays between (DIP-UX4 D-2): the bottom of Home's banner hairline and
// the top of the environment footer, both in window coordinates. Home's banner and the root layout
// measure them; the Menu reads them. null means not measured (or, for the footer, no footer).
import { createContext, useContext } from 'react';

export interface MenuBounds {
  lineY: number | null;
  footerTop: number | null;
  setLineY: (y: number | null) => void;
}

export const MenuBoundsContext = createContext<MenuBounds>({ lineY: null, footerTop: null, setLineY: () => {} });

export function useMenuBounds(): MenuBounds {
  return useContext(MenuBoundsContext);
}
