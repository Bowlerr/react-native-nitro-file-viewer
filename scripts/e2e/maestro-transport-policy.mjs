// Pure E2E policy: this module performs no I/O and has no timing/test bypasses.
export function classifyMaestroFailure({ diagnostics = '', timedOut = false }) {
  // Substantive assertions take precedence over transport failures during teardown.
  // Match failure markers, not YAML command names such as assertVisible.
  const assertionFailure =
    /\b(?:AssertionError|AssertionFailure|Assertion is false|Assertion failed|ElementNotFound|Element not found)\b/iu.test(
      diagnostics
    );
  if (assertionFailure) {
    return { retry: false, restartAdb: false, reason: 'assertion-failure' };
  }

  const dadbContext = /\bdadb[.]/u.test(diagnostics);
  const adbTransportFailure =
    diagnostics.includes('dadb.AdbStreamClosed') ||
    (dadbContext &&
      (diagnostics.includes('java.net.ConnectException: Connection refused') ||
        diagnostics.includes('java.net.SocketException: Broken pipe'))) ||
    (diagnostics.includes('java.io.EOFException') &&
      diagnostics.includes('dadb.AdbShellStream.read'));
  const transportFailure =
    adbTransportFailure ||
    diagnostics.includes('io.grpc.StatusRuntimeException: UNAVAILABLE') ||
    diagnostics.includes('Not able to reach the gRPC server') ||
    diagnostics.includes('CommandFailed: UNAVAILABLE') ||
    diagnostics.includes('java.net.ConnectException: Connection refused') ||
    diagnostics.includes('java.net.SocketException: Broken pipe');

  // A timeout, app-launch failure, or driver-startup timeout alone can be a
  // substantive hang/crash. Require independent transport evidence to retry.
  if (!transportFailure) {
    return {
      retry: false,
      restartAdb: false,
      reason: timedOut ? 'unattributed-timeout' : 'unattributed-failure',
    };
  }
  return {
    retry: true,
    restartAdb: adbTransportFailure,
    reason: 'transport-failure',
  };
}
