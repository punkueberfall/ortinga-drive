package com.ortinga.sbrp.glucose

import com.ortinga.sbrp.model.GlucoseReading
import com.ortinga.sbrp.model.GlucoseTrend
import org.junit.Assert.assertEquals
import org.junit.Test

class GlucoseRepositoryTest {
    private fun reading(mgDl: Double, timestampMs: Long) =
        GlucoseReading(mgDl = mgDl, deltaMgDl = 0.0, trend = GlucoseTrend.FLAT, timestampMs = timestampMs)

    @Test
    fun olderReadingNeverReplacesNewerOne() {
        GlucoseRepository.publish(reading(62.0, 2_000L))
        GlucoseRepository.publish(reading(140.0, 1_000L))
        assertEquals(62.0, GlucoseRepository.latestGlucose.value!!.mgDl, 0.0)
        GlucoseRepository.publish(reading(70.0, 3_000L))
        assertEquals(70.0, GlucoseRepository.latestGlucose.value!!.mgDl, 0.0)
    }
}
