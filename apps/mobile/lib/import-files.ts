// The phone's file picker and file reading for Import (DIP-S11.7 B-1 (a), D-4). Only this file
// imports expo-document-picker and expo-file-system; lib/csv-import.ts decides what to do with the
// file and is tested with a stand-in. The picker copies the file into the app's cache, the copy is
// read as text and then removed. Nothing in it is opened or run.
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { IMPORT_FILE_TYPES, type ImportFiles } from './csv-import';

export const phoneImportFiles: ImportFiles = {
  async pick() {
    const result = await DocumentPicker.getDocumentAsync({
      type: [...IMPORT_FILE_TYPES],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled) return null;
    const asset = result.assets[0];
    if (!asset) return null;
    return { uri: asset.uri, name: asset.name, size: typeof asset.size === 'number' ? asset.size : null };
  },
  size(uri) {
    const size = new File(uri).size;
    return typeof size === 'number' && Number.isFinite(size) ? size : null;
  },
  text(uri) {
    return new File(uri).text();
  },
  remove(uri) {
    const file = new File(uri);
    if (file.exists) file.delete();
  },
};
