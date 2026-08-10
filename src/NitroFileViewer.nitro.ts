import type {
  HybridView,
  HybridViewMethods,
  HybridViewProps,
} from 'react-native-nitro-modules';

export interface NitroFileViewerProps extends HybridViewProps {
  color: string;
}
export interface NitroFileViewerMethods extends HybridViewMethods {}

export type NitroFileViewer = HybridView<
  NitroFileViewerProps,
  NitroFileViewerMethods
>;
