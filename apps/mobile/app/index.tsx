import { PACKAGE_NAME } from '@ohh/shared';
import { Text, View } from 'react-native';
import { APP_NAME } from '../lib/app-name';

export default function Index() {
  return (
    <View>
      <Text>{APP_NAME}</Text>
      <Text>{PACKAGE_NAME}</Text>
    </View>
  );
}
