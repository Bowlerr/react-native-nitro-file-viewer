import type { ViewProps } from 'react-native';
import type { ReactNativeView } from 'react-native-nitro-modules';

import type {
  NitroFileViewerMethods,
  NitroFileViewerProps,
} from './NitroFileViewer.nitro';

function UnsupportedNitroFileViewerView(_props: ViewProps): never {
  throw new Error(
    "'react-native-nitro-file-viewer' is only supported on iOS and Android."
  );
}

export const NitroFileViewerView =
  UnsupportedNitroFileViewerView as unknown as ReactNativeView<
    NitroFileViewerProps,
    NitroFileViewerMethods
  >;
