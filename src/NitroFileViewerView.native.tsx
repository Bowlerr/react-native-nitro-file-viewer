import { getHostComponent } from 'react-native-nitro-modules';
const NitroFileViewerConfig = require('../nitrogen/generated/shared/json/NitroFileViewerConfig.json');
import type {
  NitroFileViewerMethods,
  NitroFileViewerProps,
} from './NitroFileViewer.nitro';

export const NitroFileViewerView = getHostComponent<
  NitroFileViewerProps,
  NitroFileViewerMethods
>('NitroFileViewer', () => NitroFileViewerConfig);
