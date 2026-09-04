package com.margelo.nitro.nitrofileviewer

import android.content.Context
import java.nio.ByteBuffer
import org.libreoffice.kit.COKit

/**
 * Initializes the pinned COKit runtime through the package-owned minimal
 * bootstrap. Runtime code and assets are present only in engine-enabled builds.
 */
internal object LibreOfficeKitBootstrap {
  fun initialize(context: Context): Result<ByteBuffer> = runCatching {
    check(LibreOfficeNative.nativeIsCompiled()) {
      "LibreOfficeKit is not compiled into this Android artifact."
    }
    val buffer = COKit.initialize(context.applicationContext)
    check(buffer.isDirect) { "LibreOfficeKit returned a non-direct engine handle." }
    buffer
  }
}
