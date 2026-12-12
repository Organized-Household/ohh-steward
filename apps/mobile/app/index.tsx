import { PACKAGE_NAME } from '@ohh/shared';
import { Text, View } from 'react-native';
import { EnvironmentLabel } from '../components/EnvironmentLabel';
import { APP_NAME } from '../lib/app-name';
import { mobileConfig } from '../lib/environment';

export default function Index() {
  const result = mobileConfig();
  return (
    <View>
      <EnvironmentLabel label={result.label} />
      <Text>{APP_NAME}</Text>
      {result.ok ? (
        <Text>{PACKAGE_NAME}</Text>
      ) : (
        <>
          <Text>This build is not configured</Text>
          <Text>{result.error}</Text>
        </>
      )}
    </View>
  );
}
