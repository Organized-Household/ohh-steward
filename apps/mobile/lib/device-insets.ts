// The phone's real safe-area insets, for a screen that can cover the whole window, such as the Menu
// panel, while the environment footer gives the other screens a bottom inset of 0 (DIP-UX3 D-3).
import { createContext, useContext } from 'react';
import type { Insets } from './footer';

export const DeviceInsetsContext = createContext<Insets>({ top: 0, right: 0, bottom: 0, left: 0 });

export function useDeviceInsets(): Insets {
  return useContext(DeviceInsetsContext);
}
