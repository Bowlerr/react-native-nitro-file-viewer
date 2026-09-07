package com.margelo.nitro.nitrofileviewer

import java.util.concurrent.CountDownLatch
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class LibreOfficeCloseExecutorTest {
  @Test
  fun `close timeout preserves a worker shared with a newer session`() {
    assertFalse(shouldTerminateLibreOfficeWorkerOnTimeout(LibreOfficeWorkerProtocol.CLOSE))
    assertTrue(shouldTerminateLibreOfficeWorkerOnTimeout(LibreOfficeWorkerProtocol.OPEN))
    assertTrue(shouldTerminateLibreOfficeWorkerOnTimeout(LibreOfficeWorkerProtocol.RENDER_TILE))
  }

  @Test
  fun `bounds retained close operations`() {
    val executor = createLibreOfficeCloseExecutor()
    val started = CountDownLatch(LIBREOFFICE_CLOSE_WORKERS)
    val release = CountDownLatch(1)
    try {
      repeat(LIBREOFFICE_CLOSE_WORKERS) {
        executor.submit {
          started.countDown()
          release.await()
        }
      }
      assertTrue(started.await(5, TimeUnit.SECONDS))

      repeat(LIBREOFFICE_CLOSE_QUEUE_CAPACITY) { executor.submit {} }
      assertEquals(LIBREOFFICE_CLOSE_WORKERS, executor.maximumPoolSize)
      assertEquals(LIBREOFFICE_CLOSE_QUEUE_CAPACITY, executor.queue.size)
      assertThrows(RejectedExecutionException::class.java) { executor.submit {} }
    } finally {
      release.countDown()
      executor.shutdownNow()
      assertTrue(executor.awaitTermination(5, TimeUnit.SECONDS))
    }
  }
}
