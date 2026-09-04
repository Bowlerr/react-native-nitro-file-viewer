package com.margelo.nitro.nitrofileviewer

import java.util.concurrent.CountDownLatch
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class LibreOfficeOpenExecutorTest {
  @Test
  fun `bounds native open workers and queued requests`() {
    val executor = createLibreOfficeOpenExecutor()
    val started = CountDownLatch(LIBREOFFICE_OPEN_WORKERS)
    val release = CountDownLatch(1)
    try {
      repeat(LIBREOFFICE_OPEN_WORKERS) {
        executor.submit {
          started.countDown()
          release.await()
        }
      }
      assertTrue(started.await(5, TimeUnit.SECONDS))

      repeat(LIBREOFFICE_OPEN_QUEUE_CAPACITY) { executor.submit {} }
      assertEquals(LIBREOFFICE_OPEN_WORKERS, executor.maximumPoolSize)
      assertEquals(LIBREOFFICE_OPEN_QUEUE_CAPACITY, executor.queue.size)
      assertThrows(RejectedExecutionException::class.java) { executor.submit {} }
    } finally {
      release.countDown()
      executor.shutdownNow()
      assertTrue(executor.awaitTermination(5, TimeUnit.SECONDS))
    }
  }
}
