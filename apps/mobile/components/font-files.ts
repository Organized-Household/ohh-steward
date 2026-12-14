// The .ttf files for each body font (S1.7; DIP-S1.7 D-4, D-9). Each is imported from the package's
// own per-weight entry, so only the weights the app uses are bundled, not every weight and italic in
// the package. Lato has no 500 or 600: its 400 and 700 cover them (B-3 (a)). A test checks every family
// name in bodyFontFamilies (packages/shared/src/tokens.ts) has a file here.
import type { BodyFontName } from '@ohh/shared';
import * as Font from 'expo-font';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Roboto_400Regular } from '@expo-google-fonts/roboto/400Regular';
import { Roboto_500Medium } from '@expo-google-fonts/roboto/500Medium';
import { Roboto_600SemiBold } from '@expo-google-fonts/roboto/600SemiBold';
import { OpenSans_400Regular } from '@expo-google-fonts/open-sans/400Regular';
import { OpenSans_500Medium } from '@expo-google-fonts/open-sans/500Medium';
import { OpenSans_600SemiBold } from '@expo-google-fonts/open-sans/600SemiBold';
import { Lato_400Regular } from '@expo-google-fonts/lato/400Regular';
import { Lato_700Bold } from '@expo-google-fonts/lato/700Bold';
import { Nunito_400Regular } from '@expo-google-fonts/nunito/400Regular';
import { Nunito_500Medium } from '@expo-google-fonts/nunito/500Medium';
import { Nunito_600SemiBold } from '@expo-google-fonts/nunito/600SemiBold';
import { AtkinsonHyperlegibleNext_400Regular } from '@expo-google-fonts/atkinson-hyperlegible-next/400Regular';
import { AtkinsonHyperlegibleNext_500Medium } from '@expo-google-fonts/atkinson-hyperlegible-next/500Medium';
import { AtkinsonHyperlegibleNext_600SemiBold } from '@expo-google-fonts/atkinson-hyperlegible-next/600SemiBold';

export const BODY_FONT_FILES: Readonly<Record<BodyFontName, Readonly<Record<string, number>>>> = {
  inter: {
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
  },
  roboto: {
    Roboto_400Regular,
    Roboto_500Medium,
    Roboto_600SemiBold,
  },
  open_sans: {
    OpenSans_400Regular,
    OpenSans_500Medium,
    OpenSans_600SemiBold,
  },
  lato: {
    Lato_400Regular,
    Lato_700Bold,
  },
  nunito: {
    Nunito_400Regular,
    Nunito_500Medium,
    Nunito_600SemiBold,
  },
  atkinson: {
    AtkinsonHyperlegibleNext_400Regular,
    AtkinsonHyperlegibleNext_500Medium,
    AtkinsonHyperlegibleNext_600SemiBold,
  },
};

/** Loads one body font's files. True when they are ready to draw with; false on any failure. */
export async function loadBodyFontFiles(font: BodyFontName): Promise<boolean> {
  const files = BODY_FONT_FILES[font];
  if (!files) return false;
  try {
    if (Object.keys(files).every((family) => Font.isLoaded(family))) return true;
    await Font.loadAsync(files);
    return true;
  } catch {
    return false;
  }
}
