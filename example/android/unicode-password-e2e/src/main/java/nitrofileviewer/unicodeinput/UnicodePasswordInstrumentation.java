package nitrofileviewer.unicodeinput;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Base64;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Objects;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * E2E-only Unicode input transport for Android's secure native password field.
 *
 * <p>Android's shell text injector, which Maestro and Argent use, accepts printable ASCII only. This
 * separate instrumentation APK drives the full real flow through Android accessibility without
 * adding any exported test component or password hook to the release application under test.
 */
public final class UnicodePasswordInstrumentation extends Instrumentation {
  private static final String PASSWORD_BASE64_ARGUMENT = "password_base64";
  private static final String DOCUMENT_URI_BASE64_ARGUMENT = "document_uri_base64";
  private static final String READY_TEXT_BASE64_ARGUMENT = "ready_text_base64";
  private static final String SEARCH_QUERY_BASE64_ARGUMENT = "search_query_base64";
  private static final String SEARCH_RESULT_BASE64_ARGUMENT = "search_result_base64";
  private static final String CASE_ID_ARGUMENT = "case_id";
  private static final String RESULT_KEY = "NFV_UNICODE_INPUT";
  private static final String MILESTONES_KEY = "NFV_UNICODE_MILESTONES";
  private static final String ACCESSIBILITY_KEY = "NFV_UNICODE_ACCESSIBILITY";
  private static final String PASSWORD_SCREENSHOT_KEY = "NFV_UNICODE_PASSWORD_SCREENSHOT";
  private static final String SCREENSHOT_KEY = "NFV_UNICODE_SCREENSHOT";
  private static final String HIERARCHY_KEY = "NFV_UNICODE_HIERARCHY";
  private static final String KEYBOARD_WINDOW_SHOWN_KEY =
      "NFV_UNICODE_KEYBOARD_WINDOW_SHOWN";
  private static final String RENDERED_VIEWPORT_DESCRIPTION_KEY =
      "NFV_UNICODE_RENDERED_VIEWPORT_DESCRIPTION";
  private static final String VIEWPORT_READINESS_KEY = "NFV_UNICODE_VIEWPORT_READINESS";
  private static final String VIEWPORT_READINESS_EXTRA = "nitrofileviewer.viewport.readiness.v1";
  private static final int MAX_VIEWPORT_READINESS_CHARACTERS = 16_384;
  private static final String[] VIEWPORT_SNAPSHOT_KEYS = {
    "schemaVersion", "instanceId", "revision", "actionEpoch", "signature",
    "pendingActions", "complete", "failed", "closed", "requiredTiles", "drawnTiles"
  };
  private static final String FAILURE_SCREENSHOT_KEY = "NFV_UNICODE_FAILURE_SCREENSHOT";
  private static final String FAILURE_KIND_KEY = "NFV_UNICODE_FAILURE_KIND";
  private static final String FAILURE_STAGE_KEY = "NFV_UNICODE_FAILURE_STAGE";
  private static final String RETRYABLE_KEY = "NFV_UNICODE_RETRYABLE";
  private static final String TARGET_PACKAGE = "nitrofileviewer.example";
  private static final String WRONG_PASSWORD = "definitely-wrong-password";
  private static final String MILESTONES =
      "wrong-password-rejected,unicode-password-accepted,rendered,search";
  private static final String ACCESSIBILITY_EVIDENCE =
      "secure-labelled-password-field,rejection-visible,retry-field-secure,"
          + "rendered-viewport-described";
  private static final long DEFAULT_TIMEOUT_MILLISECONDS = 30_000L;
  private static final long RENDER_TIMEOUT_MILLISECONDS = 150_000L;
  private static final long POLL_INTERVAL_MILLISECONDS = 100L;
  private static final long FINISH_RETRY_TIMEOUT_MILLISECONDS = 10_000L;
  private static final Pattern VIEWER_ERROR_STATUS =
      Pattern.compile("^([A-Z][A-Z0-9_]+):");

  private Bundle arguments;
  private String stage = "initializing";
  private String caseId = "unicode-password";
  private int unicodePasswordFieldUtf16Length = -1;
  private String lastAccessibilityActiveRootPackage = "<missing>";
  private String lastAccessibilityWindowPackages = "<missing>";
  private int lastAccessibilityWindowCount = -1;
  private int lastAccessibilityNullRootCount = -1;
  private boolean lastAccessibilityTargetRootFound = false;

  @Override
  public void onCreate(Bundle arguments) {
    super.onCreate(arguments);
    this.arguments = arguments;
    start();
  }

  @Override
  public void onStart() {
    Bundle result = new Bundle();
    try {
      stage = "configure-accessibility";
      configureAccessibilityWindowRetrieval();
      String password = decodedArgument(PASSWORD_BASE64_ARGUMENT);
      if (password.codePoints().allMatch(value -> value >= 0x20 && value <= 0x7e)) {
        throw new IllegalArgumentException(
            "The Unicode transport must not be used for an ASCII-only password.");
      }
      String documentUri = decodedArgument(DOCUMENT_URI_BASE64_ARGUMENT);
      String readyText = decodedArgument(READY_TEXT_BASE64_ARGUMENT);
      String searchQuery = decodedArgument(SEARCH_QUERY_BASE64_ARGUMENT);
      String searchResultText = decodedArgument(SEARCH_RESULT_BASE64_ARGUMENT);
      String requestedCaseId = requiredArgument(CASE_ID_ARGUMENT);
      if (!requestedCaseId.matches("[A-Za-z0-9._-]+")) {
        throw new IllegalArgumentException("The case ID is invalid.");
      }
      caseId = requestedCaseId;

      stage = "launch-target";
      launchTargetApplication();
      stage = "set-source";
      setText(waitForNode(node -> matchesViewId(node, "source-uri-input")), documentUri);
      stage = "open-source";
      click(waitForNode(node -> matchesViewId(node, "source-open-button")));

      stage = "wait-password-required";
      waitForNode(
          RENDER_TIMEOUT_MILLISECONDS,
          node -> "Password required".equals(textValue(node)));
      stage = "enter-wrong-password";
      AccessibilityNodeInfo initialPasswordField = waitForNode(this::isDocumentPasswordField);
      setText(initialPasswordField, WRONG_PASSWORD);
      stage = "submit-wrong-password";
      click(waitForNode(node ->
          node.isClickable() && "Open".equalsIgnoreCase(textValue(node))));
      stage = "wait-password-rejected";
      waitForNode(
          RENDER_TIMEOUT_MILLISECONDS,
          node -> "That password was not accepted.".equals(textValue(node)));
      AccessibilityNodeInfo retryPasswordField = waitForNode(this::isDocumentPasswordField);

      stage = "capture-password-rejected";
      String passwordScreenshot =
          captureScreenshot(caseId + "-password-rejected.png", true);

      stage = "enter-unicode-password";
      setText(retryPasswordField, password);
      AccessibilityNodeInfo populatedPasswordField =
          waitForNode(this::isDocumentPasswordField);
      CharSequence populatedPasswordText = populatedPasswordField.getText();
      unicodePasswordFieldUtf16Length =
          populatedPasswordText == null ? -1 : populatedPasswordText.length();
      stage = "submit-unicode-password";
      click(waitForNode(node ->
          node.isClickable() && "Open".equalsIgnoreCase(textValue(node))));
      stage = "wait-ready";
      waitForReadyState(readyText);
      stage = "wait-rendered-viewport";
      String renderedViewportDescription =
          descriptionValue(
              waitForNode(
                  RENDER_TIMEOUT_MILLISECONDS,
                  node ->
                      "Rendered document viewport".equals(
                          descriptionValue(node))));

      stage = "locate-search";
      AccessibilityNodeInfo searchField =
          waitForNode(node -> matchesViewId(node, "search-input"));
      searchField.performAction(
          AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN.getId());
      stage = "enter-search";
      setText(searchField, searchQuery);
      stage = "locate-find";
      AccessibilityNodeInfo findButton =
          waitForNode(node -> matchesViewId(node, "search-find-button"));
      findButton.performAction(
          AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN.getId());
      stage = "read-pre-search-viewport";
      ViewportSnapshot preAction = waitForViewportSnapshot(null);
      stage = "run-search";
      click(findButton);
      stage = "wait-search-result";
      waitForNode(node -> searchResultText.equals(textValue(node)));

      stage = "wait-complete-search-viewport";
      ViewportSnapshot beforeHierarchy = waitForViewportSnapshot(preAction);
      stage = "capture-hierarchy";
      String renderedHierarchy =
          captureAccessibilityHierarchy(caseId + "-rendered.xml");
      ViewportSnapshot afterHierarchy = requireSameViewport(beforeHierarchy);
      boolean keyboardWindowShown = isInputMethodWindowShown();
      stage = "read-pre-screenshot-viewport";
      ViewportSnapshot beforeScreenshot = requireSameViewport(beforeHierarchy);
      stage = "capture-screenshot";
      String renderedScreenshot = captureScreenshot(caseId + "-rendered.png", false);
      ViewportSnapshot afterScreenshot = requireSameViewport(beforeHierarchy);
      JSONObject viewportRecord = new JSONObject()
          .put("schemaVersion", 1)
          .put("renderedScreenshotPath", renderedScreenshot)
          .put("renderedHierarchyPath", renderedHierarchy)
          .put("preAction", new JSONObject()
              .put("instanceId", preAction.instanceId)
              .put("revision", Long.toString(preAction.revision))
              .put("actionEpoch", Long.toString(preAction.actionEpoch)))
          .put("beforeHierarchy", beforeHierarchy.value)
          .put("afterHierarchy", afterHierarchy.value)
          .put("beforeScreenshot", beforeScreenshot.value)
          .put("afterScreenshot", afterScreenshot.value);
      String viewportReadiness = viewportRecord.toString();
      if (viewportReadiness.length() > MAX_VIEWPORT_READINESS_CHARACTERS) {
        throw new IllegalStateException("The viewport capture record exceeds its size limit.");
      }

      result.putString(RESULT_KEY, "PASSED");
      result.putString(MILESTONES_KEY, MILESTONES);
      result.putString(ACCESSIBILITY_KEY, ACCESSIBILITY_EVIDENCE);
      result.putString(PASSWORD_SCREENSHOT_KEY, passwordScreenshot);
      result.putString(SCREENSHOT_KEY, renderedScreenshot);
      result.putString(HIERARCHY_KEY, renderedHierarchy);
      result.putString(VIEWPORT_READINESS_KEY, viewportReadiness);
      result.putString(
          KEYBOARD_WINDOW_SHOWN_KEY, Boolean.toString(keyboardWindowShown));
      result.putString(
          RENDERED_VIEWPORT_DESCRIPTION_KEY, renderedViewportDescription);
      result.putInt("NFV_UNICODE_FIELD_UTF16_LENGTH", unicodePasswordFieldUtf16Length);
      recordAccessibilityDiagnostics(result);
      finishWhenAccessibilityReady(Activity.RESULT_OK, result);
    } catch (Throwable throwable) {
      boolean retryable = isAccessibilityTransportFailure(throwable);
      result.putString(RESULT_KEY, "FAILED");
      result.putInt("NFV_UNICODE_FIELD_UTF16_LENGTH", unicodePasswordFieldUtf16Length);
      result.putString(
          FAILURE_KIND_KEY, retryable ? "accessibility-transport" : "flow-failure");
      result.putString(FAILURE_STAGE_KEY, stage);
      result.putString(RETRYABLE_KEY, Boolean.toString(retryable));
      result.putString(
          "NFV_UNICODE_INPUT_ERROR",
          "stage=" + stage + "; "
              + (throwable.getMessage() == null
                  ? throwable.getClass().getName()
                  : throwable.getMessage()));
      recordAccessibilityDiagnostics(result);
      try {
        result.putString(
            FAILURE_SCREENSHOT_KEY,
            captureScreenshot(caseId + "-" + stage + "-failure.png", true));
      } catch (Throwable screenshotFailure) {
        result.putString(
            "NFV_UNICODE_FAILURE_SCREENSHOT_ERROR",
            screenshotFailure.getClass().getSimpleName());
      }
      finishWhenAccessibilityReady(Activity.RESULT_CANCELED, result);
    }
  }

  /**
   * Android can briefly leave UiAutomation in CONNECTING while ownership moves from Maestro to
   * this instrumentation. Instrumentation.finish() disconnects UiAutomation and throws during
   * that state, masking the useful stage diagnostic. Wait for the bounded handoff instead.
   */
  private void finishWhenAccessibilityReady(int resultCode, Bundle result) {
    long deadline = SystemClock.uptimeMillis() + FINISH_RETRY_TIMEOUT_MILLISECONDS;
    IllegalStateException lastConnectingFailure = null;
    do {
      try {
        finish(resultCode, result);
        return;
      } catch (IllegalStateException exception) {
        String message = String.valueOf(exception.getMessage());
        if (message.contains("UiAutomation not connected")
            && Build.VERSION.SDK_INT == Build.VERSION_CODES.N) {
          if (clearDisconnectedUiAutomationForFinish(result)) {
            result.putString(
                "NFV_UNICODE_FINISH_RECOVERY", "cleared-disconnected-ui-automation");
            finish(resultCode, result);
            return;
          }
          sendStatus(resultCode, result);
          throw exception;
        }
        if (!message.contains("while connecting")) {
          throw exception;
        }
        lastConnectingFailure = exception;
        SystemClock.sleep(POLL_INTERVAL_MILLISECONDS);
      }
    } while (SystemClock.uptimeMillis() < deadline);

    result.putString(
        "NFV_UNICODE_FINISH_ERROR",
        lastConnectingFailure == null
            ? "Android accessibility did not finish."
            : String.valueOf(lastConnectingFailure.getMessage()));
    sendStatus(resultCode, result);
    throw Objects.requireNonNull(lastConnectingFailure);
  }

  /**
   * Android 7 can disconnect UiAutomation before Instrumentation.finish(), while leaving the
   * private Instrumentation reference non-null. The platform then tries to disconnect the stale
   * object again and throws before it can deliver the real result bundle. This test-only helper
   * clears that stale reference so the platform can finish normally and retain the original error.
   */
  private boolean clearDisconnectedUiAutomationForFinish(Bundle result) {
    try {
      java.lang.reflect.Field uiAutomationField =
          Instrumentation.class.getDeclaredField("mUiAutomation");
      uiAutomationField.setAccessible(true);
      uiAutomationField.set(this, null);
      return true;
    } catch (ReflectiveOperationException | SecurityException exception) {
      result.putString(
          "NFV_UNICODE_FINISH_RECOVERY_ERROR", exception.getClass().getSimpleName());
      return false;
    }
  }

  private boolean isAccessibilityTransportFailure(Throwable throwable) {
    Throwable candidate = throwable;
    while (candidate != null) {
      if (candidate instanceof AccessibilityTransportException) {
        return true;
      }
      String message = String.valueOf(candidate.getMessage());
      if (message.contains("UiAutomation not connected")
          || message.contains("while connecting")) {
        return true;
      }
      candidate = candidate.getCause();
    }
    return false;
  }

  private void configureAccessibilityWindowRetrieval() {
    AccessibilityServiceInfo serviceInfo = getUiAutomation().getServiceInfo();
    serviceInfo.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
    getUiAutomation().setServiceInfo(serviceInfo);
  }

  private void recordAccessibilityDiagnostics(Bundle result) {
    result.putString(
        "NFV_UNICODE_ACTIVE_ROOT_PACKAGE", lastAccessibilityActiveRootPackage);
    result.putString(
        "NFV_UNICODE_WINDOW_PACKAGES", lastAccessibilityWindowPackages);
    result.putInt("NFV_UNICODE_WINDOW_COUNT", lastAccessibilityWindowCount);
    result.putInt("NFV_UNICODE_NULL_WINDOW_ROOT_COUNT", lastAccessibilityNullRootCount);
    result.putString(
        "NFV_UNICODE_TARGET_ROOT_FOUND",
        Boolean.toString(lastAccessibilityTargetRootFound));
  }

  private String requiredArgument(String name) {
    String value = arguments == null ? null : arguments.getString(name);
    return Objects.requireNonNull(value, "The " + name + " instrumentation argument is required.");
  }

  private String decodedArgument(String name) {
    return new String(
        Base64.decode(requiredArgument(name), Base64.NO_WRAP), StandardCharsets.UTF_8);
  }

  private void launchTargetApplication() {
    Intent launchIntent = Objects.requireNonNull(
        getTargetContext().getPackageManager().getLaunchIntentForPackage(TARGET_PACKAGE),
        "The NitroFileViewer example app is not installed.");
    launchIntent.addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK
            | Intent.FLAG_ACTIVITY_CLEAR_TASK
            | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    getTargetContext().startActivity(launchIntent);
    waitForNode(node -> matchesViewId(node, "source-uri-input"));
  }

  private String captureScreenshot(String fileName, boolean secureWindowMayBlock) throws Exception {
    Bitmap screenshot = getUiAutomation().takeScreenshot();
    File externalDirectory = Objects.requireNonNull(
        getTargetContext().getExternalFilesDir(null), "The app external-files directory is missing.");
    File screenshotFile = new File(externalDirectory, fileName);
    if (screenshot == null) {
      if (!secureWindowMayBlock) {
        throw new IllegalStateException("Android did not return an E2E screenshot.");
      }
      // Android 7 returns null when FLAG_SECURE blocks UiAutomation capture.
      // Retain an empty regular file so the host runner can prove that exact
      // security outcome without weakening the post-render screenshot gate.
      try (FileOutputStream ignored = new FileOutputStream(screenshotFile)) {
        // Opening and closing the stream intentionally creates a zero-byte file.
      }
      return screenshotFile.getAbsolutePath();
    }
    try (FileOutputStream stream = new FileOutputStream(screenshotFile)) {
      if (!screenshot.compress(Bitmap.CompressFormat.PNG, 100, stream)) {
        throw new IllegalStateException("Android could not encode the E2E screenshot.");
      }
    } finally {
      screenshot.recycle();
    }
    return screenshotFile.getAbsolutePath();
  }

  private static final class ViewportSnapshot {
    final JSONObject value;
    final String instanceId;
    final long revision, actionEpoch;
    final boolean complete, failed, closed;
    final int pendingActions, requiredTiles, drawnTiles;

    ViewportSnapshot(String json) throws Exception {
      if (json == null || json.length() == 0
          || json.length() > MAX_VIEWPORT_READINESS_CHARACTERS) {
        throw new IllegalStateException("Missing or oversized native viewport readiness.");
      }
      value = new JSONObject(json);
      if (value.length() != VIEWPORT_SNAPSHOT_KEYS.length
          || !Integer.valueOf(1).equals(value.get("schemaVersion"))) {
        throw new IllegalStateException("Malformed native viewport readiness schema.");
      }
      for (String key : VIEWPORT_SNAPSHOT_KEYS) {
        if (!value.has(key)) throw new IllegalStateException("Incomplete viewport readiness.");
      }
      instanceId = strictString(value, "instanceId");
      if (!instanceId.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
          || !strictString(value, "signature").matches("v1:[0-9a-f:-]{1,1020}")) {
        throw new IllegalStateException("Malformed native viewport identity.");
      }
      revision = strictCounter(value, "revision", true);
      actionEpoch = strictCounter(value, "actionEpoch", false);
      complete = strictBoolean(value, "complete");
      failed = strictBoolean(value, "failed");
      closed = strictBoolean(value, "closed");
      pendingActions = strictCount(value, "pendingActions", 5);
      requiredTiles = strictCount(value, "requiredTiles", 4096);
      drawnTiles = strictCount(value, "drawnTiles", 4096);
    }

    boolean captureReady() {
      return complete && !failed && !closed && pendingActions == 0
          && requiredTiles > 0 && drawnTiles == requiredTiles;
    }

    boolean sameAs(ViewportSnapshot other) throws Exception {
      for (String key : VIEWPORT_SNAPSHOT_KEYS) {
        if (!value.get(key).equals(other.value.get(key))) return false;
      }
      return true;
    }

    private static String strictString(JSONObject value, String key) throws Exception {
      Object field = value.get(key);
      if (!(field instanceof String)) {
        throw new IllegalStateException("Invalid viewport string field.");
      }
      return (String) field;
    }

    private static long strictCounter(JSONObject value, String key, boolean positive)
        throws Exception {
      String field = strictString(value, key);
      if (!field.matches(positive ? "[1-9][0-9]{0,18}" : "(0|[1-9][0-9]{0,18})")) {
        throw new IllegalStateException("Invalid viewport revision counter.");
      }
      try {
        return Long.parseLong(field);
      } catch (NumberFormatException error) {
        throw new IllegalStateException("Viewport revision counter exceeds its range.", error);
      }
    }

    private static boolean strictBoolean(JSONObject value, String key) throws Exception {
      Object field = value.get(key);
      if (!(field instanceof Boolean)) {
        throw new IllegalStateException("Invalid viewport boolean field.");
      }
      return (Boolean) field;
    }

    private static int strictCount(JSONObject value, String key, int maximum)
        throws Exception {
      Object field = value.get(key);
      if (!(field instanceof Integer) || (Integer) field < 0 || (Integer) field > maximum) {
        throw new IllegalStateException("Invalid viewport coverage count.");
      }
      return (Integer) field;
    }
  }

  private ViewportSnapshot freshViewportSnapshot() throws Exception {
    AccessibilityNodeInfo root = getTargetAccessibilityRoot();
    if (root == null) return null;
    AccessibilityNodeInfo viewport = findNode(root,
        node -> node.getExtras().containsKey(VIEWPORT_READINESS_EXTRA));
    if (viewport == null || !viewport.refresh()) return null;
    return new ViewportSnapshot(viewport.getExtras().getString(VIEWPORT_READINESS_EXTRA));
  }

  private ViewportSnapshot waitForViewportSnapshot(ViewportSnapshot preAction)
      throws Exception {
    long deadline = SystemClock.uptimeMillis() + RENDER_TIMEOUT_MILLISECONDS;
    while (SystemClock.uptimeMillis() < deadline) {
      ViewportSnapshot snapshot = freshViewportSnapshot();
      if (snapshot != null) {
        if (snapshot.closed || snapshot.failed) {
          throw new IllegalStateException("The current viewport is closed or failed.");
        }
        if (preAction == null) return snapshot;
        if (!snapshot.instanceId.equals(preAction.instanceId)) {
          throw new IllegalStateException("The viewport instance changed during the final action.");
        }
        if (snapshot.captureReady() && snapshot.revision > preAction.revision
            && snapshot.actionEpoch > preAction.actionEpoch) return snapshot;
      }
      SystemClock.sleep(POLL_INTERVAL_MILLISECONDS);
    }
    throw new IllegalStateException("The intended current viewport did not become fully drawn.");
  }

  private ViewportSnapshot requireSameViewport(ViewportSnapshot expected) throws Exception {
    ViewportSnapshot actual = freshViewportSnapshot();
    if (actual == null || !actual.captureReady() || !actual.sameAs(expected)) {
      throw new IllegalStateException("The viewport changed while capturing hierarchy or PNG.");
    }
    return actual;
  }

  private String captureAccessibilityHierarchy(String fileName) throws Exception {
    AccessibilityNodeInfo root = getTargetAccessibilityRoot();
    if (root == null) throw targetRootUnavailableException();
    File externalDirectory =
        Objects.requireNonNull(
            getTargetContext().getExternalFilesDir(null),
            "The app external-files directory is missing.");
    File hierarchyFile = new File(externalDirectory, fileName);
    try (Writer writer =
        new OutputStreamWriter(
            new FileOutputStream(hierarchyFile), StandardCharsets.UTF_8)) {
      writer.write("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<hierarchy>");
      writeAccessibilityNode(writer, root);
      writer.write("</hierarchy>\n");
    }
    return hierarchyFile.getAbsolutePath();
  }

  private void writeAccessibilityNode(Writer writer, AccessibilityNodeInfo node)
      throws Exception {
    writer.write("<node");
    writeXmlAttribute(
        writer,
        "text",
        node.isPassword() || node.getText() == null
            ? ""
            : node.getText().toString());
    writeXmlAttribute(
        writer,
        "resource-id",
        node.getViewIdResourceName() == null ? "" : node.getViewIdResourceName());
    writeXmlAttribute(
        writer,
        "content-desc",
        node.getContentDescription() == null
            ? ""
            : node.getContentDescription().toString());
    writeXmlAttribute(
        writer,
        "class",
        node.getClassName() == null ? "" : node.getClassName().toString());
    writeXmlAttribute(writer, "password", Boolean.toString(node.isPassword()));
    writer.write(">");
    for (int index = 0; index < node.getChildCount(); index += 1) {
      AccessibilityNodeInfo child = node.getChild(index);
      if (child != null) writeAccessibilityNode(writer, child);
    }
    writer.write("</node>");
  }

  private void writeXmlAttribute(Writer writer, String name, String value)
      throws Exception {
    writer.write(" ");
    writer.write(name);
    writer.write("=\"");
    writer.write(xmlEscape(value));
    writer.write("\"");
  }

  private String xmlEscape(String value) {
    return value
        .replace("&", "&amp;")
        .replace("\"", "&quot;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("'", "&apos;");
  }

  private boolean isInputMethodWindowShown() {
    java.util.List<AccessibilityWindowInfo> windows = getUiAutomation().getWindows();
    if (windows == null) return false;
    for (AccessibilityWindowInfo window : windows) {
      if (window != null
          && window.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD) {
        return true;
      }
    }
    return false;
  }

  private AccessibilityNodeInfo waitForNode(Predicate<AccessibilityNodeInfo> predicate) {
    return waitForNode(DEFAULT_TIMEOUT_MILLISECONDS, predicate);
  }

  private AccessibilityNodeInfo waitForNode(
      long timeoutMilliseconds, Predicate<AccessibilityNodeInfo> predicate) {
    long deadline = SystemClock.uptimeMillis() + timeoutMilliseconds;
    boolean sawTargetRoot = false;
    while (SystemClock.uptimeMillis() < deadline) {
      AccessibilityNodeInfo targetRoot = getTargetAccessibilityRoot();
      sawTargetRoot |= targetRoot != null;
      AccessibilityNodeInfo found = findNode(targetRoot, predicate);
      if (found != null) return found;
      SystemClock.sleep(POLL_INTERVAL_MILLISECONDS);
    }
    if (!sawTargetRoot || !lastAccessibilityTargetRootFound) {
      throw targetRootUnavailableException();
    }
    throw new IllegalStateException("The expected foreground accessibility node was not found.");
  }

  private void waitForReadyState(String readyText) {
    long deadline = SystemClock.uptimeMillis() + RENDER_TIMEOUT_MILLISECONDS;
    String lastViewerStatus = "<missing>";
    long targetRootMissingSince = -1L;
    while (SystemClock.uptimeMillis() < deadline) {
      AccessibilityNodeInfo root = getTargetAccessibilityRoot();
      if (root == null) {
        if (targetRootMissingSince < 0L) {
          targetRootMissingSince = SystemClock.uptimeMillis();
        } else if (SystemClock.uptimeMillis() - targetRootMissingSince
            >= DEFAULT_TIMEOUT_MILLISECONDS) {
          throw targetRootUnavailableException();
        }
        SystemClock.sleep(POLL_INTERVAL_MILLISECONDS);
        continue;
      }
      targetRootMissingSince = -1L;
      if (findNode(root, node -> matchesReadyState(textValue(node), readyText)) != null) {
        return;
      }
      if (findNode(
              root,
              node -> "That password was not accepted.".equals(textValue(node)))
          != null) {
        throw new IllegalStateException(
            "The Unicode password was rejected after accessibility input.");
      }
      AccessibilityNodeInfo status =
          findNode(root, node -> matchesViewId(node, "viewer-status"));
      if (status != null && textValue(status) != null) {
        lastViewerStatus = textValue(status);
        java.util.regex.Matcher viewerError =
            VIEWER_ERROR_STATUS.matcher(lastViewerStatus);
        if (viewerError.find()) {
          throw new IllegalStateException(
              "Viewer reported " + viewerError.group(1) + ".");
        }
      }
      SystemClock.sleep(POLL_INTERVAL_MILLISECONDS);
    }
    throw new IllegalStateException(
        "The rendered ready state did not appear; last viewer status=" + lastViewerStatus + ".");
  }

  private AccessibilityNodeInfo getTargetAccessibilityRoot() {
    AccessibilityNodeInfo activeRoot = getUiAutomation().getRootInActiveWindow();
    lastAccessibilityActiveRootPackage = packageValue(activeRoot);

    java.util.List<AccessibilityWindowInfo> windows = getUiAutomation().getWindows();
    lastAccessibilityWindowCount = windows == null ? 0 : windows.size();
    lastAccessibilityNullRootCount = 0;
    StringBuilder windowPackages = new StringBuilder();

    if (TARGET_PACKAGE.equals(packageValue(activeRoot))) {
      lastAccessibilityTargetRootFound = true;
      lastAccessibilityWindowPackages = packagesValue(windows);
      return activeRoot;
    }

    if (windows != null) {
      for (AccessibilityWindowInfo window : windows) {
        AccessibilityNodeInfo root = window == null ? null : window.getRoot();
        if (root == null) {
          lastAccessibilityNullRootCount += 1;
          continue;
        }
        if (windowPackages.length() > 0) windowPackages.append(',');
        windowPackages.append(packageValue(root));
        if (TARGET_PACKAGE.equals(packageValue(root))) {
          lastAccessibilityTargetRootFound = true;
          lastAccessibilityWindowPackages = windowPackages.toString();
          return root;
        }
      }
    }

    lastAccessibilityTargetRootFound = false;
    lastAccessibilityWindowPackages =
        windowPackages.length() == 0 ? "<missing>" : windowPackages.toString();
    return null;
  }

  private String packagesValue(java.util.List<AccessibilityWindowInfo> windows) {
    if (windows == null || windows.isEmpty()) return "<missing>";
    StringBuilder packages = new StringBuilder();
    int nullRoots = 0;
    for (AccessibilityWindowInfo window : windows) {
      AccessibilityNodeInfo root = window == null ? null : window.getRoot();
      if (root == null) {
        nullRoots += 1;
        continue;
      }
      if (packages.length() > 0) packages.append(',');
      packages.append(packageValue(root));
    }
    lastAccessibilityNullRootCount = nullRoots;
    return packages.length() == 0 ? "<missing>" : packages.toString();
  }

  private String packageValue(AccessibilityNodeInfo root) {
    if (root == null || root.getPackageName() == null) return "<missing>";
    return root.getPackageName().toString();
  }

  private AccessibilityTransportException targetRootUnavailableException() {
    return new AccessibilityTransportException(
        "The target accessibility root was unavailable; active package="
            + lastAccessibilityActiveRootPackage
            + "; window packages="
            + lastAccessibilityWindowPackages
            + "; window count="
            + lastAccessibilityWindowCount
            + "; null roots="
            + lastAccessibilityNullRootCount
            + ".");
  }

  private AccessibilityNodeInfo findNode(
      AccessibilityNodeInfo root, Predicate<AccessibilityNodeInfo> predicate) {
    if (root == null) return null;
    ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
    pending.add(root);
    while (!pending.isEmpty()) {
      AccessibilityNodeInfo node = pending.removeFirst();
      if (predicate.test(node)) return node;
      for (int index = 0; index < node.getChildCount(); index += 1) {
        AccessibilityNodeInfo child = node.getChild(index);
        if (child != null) pending.addLast(child);
      }
    }
    return null;
  }

  private void setText(AccessibilityNodeInfo node, String value) {
    Bundle actionArguments = new Bundle();
    actionArguments.putCharSequence(
        AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value);
    if (!node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, actionArguments)) {
      throw new IllegalStateException(
          "Android rejected ACTION_SET_TEXT for " + node.getViewIdResourceName() + ".");
    }
  }

  private void click(AccessibilityNodeInfo node) {
    if (!node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
      throw new IllegalStateException(
          "Android rejected ACTION_CLICK for " + textValue(node) + ".");
    }
  }

  private boolean isDocumentPasswordField(AccessibilityNodeInfo node) {
    return "android.widget.EditText".contentEquals(node.getClassName())
        && node.isPassword()
        && "Document password".equals(descriptionValue(node));
  }

  private boolean matchesViewId(AccessibilityNodeInfo node, String expected) {
    String viewId = node.getViewIdResourceName();
    return expected.equals(viewId) || (viewId != null && viewId.endsWith(":id/" + expected));
  }

  private boolean matchesReadyState(String actual, String expected) {
    if (expected.equals(actual)) return true;
    return expected.startsWith("Worksheet · ")
        && actual != null
        && actual.startsWith("Worksheet · ")
        && actual.length() > "Worksheet · ".length();
  }

  private String textValue(AccessibilityNodeInfo node) {
    CharSequence text = node.getText();
    if (text != null) return text.toString();
    CharSequence description = node.getContentDescription();
    return description == null ? null : description.toString();
  }

  private String descriptionValue(AccessibilityNodeInfo node) {
    CharSequence description = node.getContentDescription();
    return description == null ? null : description.toString();
  }

  private static final class AccessibilityTransportException extends IllegalStateException {
    AccessibilityTransportException(String message) {
      super(message);
    }
  }
}
