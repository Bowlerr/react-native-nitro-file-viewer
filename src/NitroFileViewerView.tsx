import type { ColorValue, ViewProps } from 'react-native';

type Props = ViewProps & {
  color?: ColorValue;
};

export function NitroFileViewerView(_props: Props): never {
  throw new Error(
    "'react-native-nitro-file-viewer' is only supported on native platforms."
  );
}
