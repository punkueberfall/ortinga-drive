package com.ortinga.sbrp.route

import com.ortinga.sbrp.model.ChargingCurvePoint
import com.ortinga.sbrp.model.ChargingStop
import com.ortinga.sbrp.model.EvRouteSummary
import com.ortinga.sbrp.model.PathPoint
import com.ortinga.sbrp.model.TripChargingVehicle
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class CarDynamicPlannerTest {

    @Test
    fun overnightTimeOnlyCountsUntilTheStayIsOver() {
        val payload = JSONObject("""
            {"originLabel":"Graz","destinationLabel":"Wien","totalDistanceKm":200,
             "etaMinutes":130,"waypoints":[{"label":"Hotel","lat":47,"lng":15,"km":100}]}
        """)
        val legacy = requireNotNull(parseActiveRouteJson(payload))
        payload.getJSONArray("waypoints").getJSONObject(0)
            .put("overnightMinutes", 720).put("resumeAtMs", 43200000L)
        val route = requireNotNull(parseActiveRouteJson(payload.put("etaMinutes", 850)))
        assertEquals(98, CarDynamicPlanner.progressRoute(legacy, 50.0, false).etaMinutes)
        assertEquals(818, CarDynamicPlanner.progressRoute(route, 50.0, false).etaMinutes)
        assertEquals(125, CarDynamicPlanner.progressRoute(route, 100.0, false, 39600000L).etaMinutes)
        assertEquals(33, CarDynamicPlanner.progressRoute(route, 150.0, false).etaMinutes)
    }

    private val baseRoute = EvRouteSummary(
        originLabel = "Graz",
        destinationLabel = "Wien",
        totalDistanceKm = 200.0,
        remainingDistanceKm = 200.0,
        etaMinutes = 130,
        currentSocPct = 80,
        arrivalSocPct = 22,
        nextChargerName = "IONITY Pinggau",
        nextChargerPowerKw = 350,
        nextChargerDistanceKm = 90.0,
        nextChargerArrivalSocPct = 18,
        nextChargerDepartureSocPct = 76,
        nextChargerChargeMin = 21,
        nextChargerLat = 47.44,
        nextChargerLng = 16.06,
        destinationLat = 48.2082,
        destinationLng = 16.3738,
        minChargerArrivalSocPct = 12,
        minDestinationSocPct = 15,
        expectedSocProfile = listOf(
            0.0 to 80,
            50.0 to 50,
            90.0 to 18,
            100.0 to 76,
            200.0 to 22,
        ),
        currentRoad = "A2 Richtung Wien",
    )

    @Test
    fun interpolatesExpectedSocAcrossSegments() {
        assertEquals(80, CarDynamicPlanner.interpolateExpectedSoc(baseRoute.expectedSocProfile, 0.0))
        assertEquals(65, CarDynamicPlanner.interpolateExpectedSoc(baseRoute.expectedSocProfile, 25.0))
        assertEquals(49, CarDynamicPlanner.interpolateExpectedSoc(baseRoute.expectedSocProfile, 150.0))
        assertEquals(22, CarDynamicPlanner.interpolateExpectedSoc(baseRoute.expectedSocProfile, 250.0))
        assertNull(CarDynamicPlanner.interpolateExpectedSoc(emptyList(), 25.0))
    }

    @Test
    fun estimatesDrivenDistanceFromGps() {
        // Near Graz (~145 km straight-line * 1.18 ~= 171 km remaining -> ~29 km driven)
        val drivenNearStart = CarDynamicPlanner.estimateDrivenKm(47.0707, 15.4395, baseRoute)
        assertTrue(drivenNearStart in 0.0..60.0)

        // At destination Wien -> full distance driven
        val drivenAtDest = CarDynamicPlanner.estimateDrivenKm(48.2082, 16.3738, baseRoute)
        assertEquals(200.0, drivenAtDest, 0.5)
    }

    @Test
    fun triggersSocLowAndRespectsCooldown() {
        val now = 1_000_000L
        // Expected at 25 km is 65%. Actual 59% -> delta -6% -> soc_low
        assertEquals(
            "soc_low",
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = 0L,
                route = baseRoute,
                drivenKm = 25.0,
                actualSocPct = 59,
                autoEnabled = true,
            ),
        )

        // Within 4-min cooldown -> suppressed
        assertNull(
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = now - CarDynamicPlanner.SOC_LOW_COOLDOWN_MS + 1_000L,
                route = baseRoute,
                drivenKm = 25.0,
                actualSocPct = 59,
                autoEnabled = true,
            ),
        )

        // Disabled in settings -> suppressed
        assertNull(
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = 0L,
                route = baseRoute,
                drivenKm = 25.0,
                actualSocPct = 50,
                autoEnabled = false,
            ),
        )
    }

    @Test
    fun triggersSocSurplusOnlyWhenStopExistsAndNotNearDestination() {
        val now = 2_000_000L
        // Expected 65%, actual 73% (+8%) -> soc_surplus
        assertEquals(
            "soc_surplus",
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = 0L,
                route = baseRoute,
                drivenKm = 25.0,
                actualSocPct = 73,
                autoEnabled = true,
            ),
        )

        // Without planned charger -> no surplus replan needed
        assertNull(
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = 0L,
                route = baseRoute.copy(nextChargerName = null),
                drivenKm = 25.0,
                actualSocPct = 73,
                autoEnabled = true,
            ),
        )

        // While charging -> never auto-replan
        assertNull(
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = 0L,
                route = baseRoute.copy(isCharging = true),
                drivenKm = 25.0,
                actualSocPct = 50,
                autoEnabled = true,
            ),
        )
    }

    @Test
    fun rejectsStaleFutureAndUnparsableReadings() {
        val now = java.time.Instant.parse("2026-12-25T10:00:00.000Z").toEpochMilli()
        fun time(updatedAt: String) = CarDynamicPlanner.freshReadingTimeMs(updatedAt, now)
        assertEquals(now - 180_000L, time("2026-12-25T09:57:00.000Z"))
        assertEquals(now + 30_000L, time("2026-12-25T10:00:30.000Z"))
        assertNull(time("2026-12-25T09:56:59.000Z"))
        assertNull(time("2026-12-22T10:00:00.000Z"))
        assertNull(time("2026-12-25T10:00:31.000Z"))
        assertNull(time(""))
        assertNull(time("yesterday"))
    }

    // 0.1 deg of latitude is about 11 km; thinned like a sent path.
    private val outAndBack = (0..10).map { PathPoint(47.0 + it * 0.1, 15.0, it * 11.0) } +
        (9 downTo 0).map { PathPoint(47.0 + it * 0.1, 15.0, (20 - it) * 11.0) }

    private fun drive(vararg lats: Double): List<Double?> {
        var track: CarDynamicPlanner.Track? = null
        return lats.mapIndexed { i, lat ->
            track = CarDynamicPlanner.advanceTrack(outAndBack, lat, 15.0, 5.0, i * 600_000L, track)
            track?.km
        }
    }

    @Test
    fun repeatedFixesAtOnePlaceDoNotAddUp() {
        val km = drive(47.25, 47.25, 47.25, 47.25)
        km.forEach { assertEquals(27.5, it!!, 0.01) }
        val once = CarDynamicPlanner.progressRoute(stopRoute, 27.5, isCharging = false)
        repeat(3) {
            assertEquals(once, CarDynamicPlanner.progressRoute(stopRoute, 27.5, isCharging = false))
        }
        assertEquals(62.5, once.nextChargerDistanceKm!!, 0.01)
        assertEquals(172.5, once.remainingDistanceKm, 0.01)
    }

    @Test
    fun roundTripMovesForwardOnTheWayBack() {
        val km = drive(47.0, 47.25, 47.5, 47.75, 48.0, 47.75, 47.5, 47.25, 47.0)
        listOf(0.0, 27.5, 55.0, 82.5, 110.0, 137.5, 165.0, 192.5, 220.0)
            .forEachIndexed { i, expected -> assertEquals(expected, km[i]!!, 0.01) }
    }

    @Test
    fun firstFixTakesTheEarlierPassAndOffRouteFixesDoNotMove() {
        assertEquals(55.0, drive(47.5).single()!!, 0.01)
        assertNull(CarDynamicPlanner.advanceTrack(outAndBack, 47.5, 15.5, 5.0, 0L, null))
        val on = CarDynamicPlanner.advanceTrack(outAndBack, 47.5, 15.0, 5.0, 0L, null)!!
        val off = CarDynamicPlanner.advanceTrack(outAndBack, 47.6, 15.5, 5.0, 5_000L, on)!!
        assertEquals(on.km, off.km, 0.0)
        // Inaccurate fixes are ignored.
        assertEquals(on, CarDynamicPlanner.advanceTrack(outAndBack, 47.6, 15.0, 500.0, 5_000L, on))
    }

    private val stops = listOf(
        ChargingStop("a", "Stop A", 350, 90.0, 47.4, 16.0, 18, 76, 21),
        ChargingStop("b", "Stop B", 150, 150.0, 47.8, 16.2, 30, 60, 15),
    )
    private val stopRoute = baseRoute.copy(
        chargingStops = stops,
        expectedSocProfile = listOf(
            0.0 to 80, 90.0 to 18, 90.0 to 76, 150.0 to 30, 150.0 to 60, 200.0 to 22,
        ),
    )

    @Test
    fun nextChargerMovesOnAfterPassingAStop() {
        fun next(km: Double, charging: Boolean = false) =
            CarDynamicPlanner.progressRoute(stopRoute, km, charging).nextChargerName
        assertEquals("IONITY Pinggau", baseRoute.nextChargerName)
        assertEquals("Stop A", next(0.0))
        assertEquals("Stop A", next(91.0))
        assertEquals("Stop B", next(91.2))
        assertEquals("Stop A", next(91.2, charging = true))
        assertNull(next(151.5))
        assertNull(CarDynamicPlanner.progressRoute(stopRoute, 151.5, false).nextChargerDistanceKm)
    }

    @Test
    fun travelTimeCountsDownWithDistanceAndPassedStops() {
        fun eta(route: EvRouteSummary, km: Double) = CarDynamicPlanner.progressRoute(route, km, false).etaMinutes
        assertEquals(stopRoute.etaMinutes, eta(stopRoute, 0.0))
        assertEquals(0, eta(stopRoute, stopRoute.totalDistanceKm))
        val chargeA = stopRoute.chargingStops.first().chargeMin
        assertTrue(chargeA > 0)
        assertTrue(eta(stopRoute, 89.0) - eta(stopRoute, 92.0) in chargeA..chargeA + 3)
        assertEquals(65, eta(baseRoute, 100.0))
    }

    @Test
    fun oldRouteFormatKeepsItsSingleCharger() {
        val at = CarDynamicPlanner.progressRoute(baseRoute, 120.0, isCharging = false)
        assertEquals("IONITY Pinggau", at.nextChargerName)
        assertEquals(0.0, at.nextChargerDistanceKm!!, 0.0)
        assertEquals(80.0, at.remainingDistanceKm, 0.0)
        assertEquals(49, CarDynamicPlanner.expectedSocAt(baseRoute, 150.0, 40))
    }

    @Test
    fun manualAndAutomaticReplansRequireTheSameFreshMatchedFix() {
        val route = stopRoute.copy(path = outAndBack)
        val tracker = CarRoutePosition()
        fun fix(time: Long, lat: Double = 47.5, lng: Double = 15.0, accuracy: Double = 5.0) =
            CarRoutePosition.Fix(lat, lng, accuracy, time)
        fun manual(now: Long) = tracker.forReplan(route, now)
        fun auto(now: Long) = tracker.forAutoReplan(route, now, 1_000_000L, 0L, 20, true)
        fun assertWaiting(now: Long) {
            assertNull(manual(now))
            assertNull(auto(now))
        }

        assertFalse(tracker.accept(fix(1_000L), route, 40_000L)) // last-known fix has expired
        assertFalse(tracker.accept(fix(40_000L, accuracy = 81.0), route, 40_000L))
        assertWaiting(40_000L)

        val accepted = fix(40_000L)
        assertTrue(tracker.accept(accepted, route, 40_000L))
        assertFalse(tracker.accept(fix(39_999L, lat = 47.6), route, 40_000L))
        assertFalse(tracker.accept(fix(41_000L, lat = 47.6, accuracy = 81.0), route, 41_000L))
        assertEquals(accepted, manual(41_000L)?.fix)
        assertEquals(55.0, manual(41_000L)!!.matchedRouteKm!!, 0.01)
        assertEquals(manual(41_000L) to "soc_low", auto(41_000L))

        assertWaiting(70_001L)
        assertEquals(55.0, tracker.drivenKm(route), 0.01)
        assertTrue(tracker.accept(fix(71_000L, lng = 15.5), route, 71_000L))
        assertWaiting(71_000L)
        assertEquals(55.0, tracker.drivenKm(route), 0.01)

        val recovered = fix(75_000L, lat = 47.501)
        assertTrue(tracker.accept(recovered, route, 75_000L))
        assertEquals(recovered, manual(75_000L)?.fix)
        assertEquals(55.11, manual(75_000L)!!.matchedRouteKm!!, 0.01)
        assertEquals(manual(75_000L) to "soc_low", auto(75_000L))
    }

    @Test
    fun comparesWithArrivalBeforeAndDepartureAfterCharging() {
        fun expected(km: Double, soc: Int) = CarDynamicPlanner.expectedSocAt(stopRoute, km, soc)
        assertEquals(76, CarDynamicPlanner.interpolateExpectedSoc(stopRoute.expectedSocProfile, 90.01))
        assertEquals(19, expected(89.0, 19))
        assertEquals(18, expected(90.0, 18))
        assertEquals(18, expected(90.5, 18)) // arrived, not plugged in yet
        assertEquals(18, expected(91.4, 18))
        assertEquals(76, expected(89.0, 75)) // unplugged, GPS slightly short of the stop
        assertEquals(76, expected(91.4, 75))
        fun replan(km: Double, soc: Int) = CarDynamicPlanner.shouldAutoReplan(
            1_000_000L, 0L, CarDynamicPlanner.progressRoute(stopRoute, km, false), km, soc, true,
        )
        assertNull(replan(89.5, 76))
        assertNull(replan(90.5, 74))
        assertNull(replan(90.5, 18))
        assertEquals("soc_low", replan(90.0, 60))
    }

    @Test
    fun noChargingStateWithoutLiveSoc() {
        assertNull(CarDynamicPlanner.evaluateChargingState(baseRoute.copy(isCharging = true), null))
    }

    private fun positionAt(stop: ChargingStop, km: Double = stop.km) = CarRoutePosition.Position(
        CarRoutePosition.Fix(stop.lat, stop.lng, 5.0, 40_000L), km, km,
    )

    @Test
    fun evaluatesLiveChargingProgressAndReadyToContinue() {
        assertNull(CarDynamicPlanner.evaluateChargingState(stopRoute.copy(isCharging = false), positionAt(stops[0])))

        val charging = CarDynamicPlanner.evaluateChargingState(
            stopRoute.copy(
                isCharging = true,
                socIsLive = true,
                currentSocPct = 42,
                chargingPowerKw = 75.0,
                tripChargingVehicle = TripChargingVehicle(
                    "Test EV", 50.0, 100.0, true,
                    listOf(ChargingCurvePoint(0.0, 100.0), ChargingCurvePoint(100.0, 40.0)),
                ),
            ), positionAt(stops[0]),
        )
        assertNotNull(charging)
        assertEquals("Stop A", charging!!.stationName)
        assertEquals(76, charging.targetSocPct)
        assertFalse(charging.readyToContinue)
        assertTrue(charging.remainingMinutes!! in 10..30)

        val done = CarDynamicPlanner.evaluateChargingState(
            stopRoute.copy(
                isCharging = true,
                socIsLive = true,
                currentSocPct = 76,
                chargingPowerKw = 45.0,
            ), positionAt(stops[0]),
        )
        assertNotNull(done)
        assertTrue(done!!.readyToContinue)
        assertEquals(0, done.remainingMinutes)
    }

    @Test
    fun legacyOrIncompleteDataShowsNoCountdownWithoutASubstituteVehicle() {
        val charging = stopRoute.copy(isCharging = true, socIsLive = true, currentSocPct = 42)
        val legacy = CarDynamicPlanner.evaluateChargingState(charging, positionAt(stops[0]))!!
        assertFalse(legacy.readyToContinue)
        assertNull(legacy.remainingMinutes)
        assertEquals("Ladezeit nicht verfügbar", legacy.remainingTimeLabel())

        val missingTarget = CarDynamicPlanner.evaluateChargingState(
            charging.copy(currentSocPct = 80, chargingStops = listOf(stops[0].copy(departureSocPct = -1))),
            positionAt(stops[0]),
        )!!
        assertFalse(missingTarget.readyToContinue)
        assertNull(missingTarget.targetSocPct)
    }

    @Test
    fun departureReadinessIsUnknownWithoutOneMatchingStop() {
        val stop = stops[1].copy(departureSocPct = 40)
        val charging = baseRoute.copy(isCharging = true, socIsLive = true, currentSocPct = 45)
        val withStop = charging.copy(chargingStops = listOf(stop))
        val nearby = positionAt(stop)
        listOf(
            charging to nearby, // older next-charger fields alone cannot verify a planned stop
            withStop to null,
            withStop to positionAt(stop, km = 20.0),
            withStop to nearby.copy(fix = nearby.fix.copy(lat = nearby.fix.lat + 0.01)),
        ).forEach { (route, position) ->
            val unknown = CarDynamicPlanner.evaluateChargingState(route, position)!!
            assertFalse(unknown.readyToContinue)
            assertNull(unknown.targetSocPct)
            assertNull(unknown.remainingMinutes)
            assertEquals("Weiterfahrt noch unklar", unknown.remainingTimeLabel())
        }
        assertTrue(CarDynamicPlanner.evaluateChargingState(withStop, nearby)!!.readyToContinue)
    }

    @Test
    fun chargingCountdownMatchesSharedWebVectorsWithStationPower() {
        val fixture = listOf("../../tests/fixtures/charging-parity.json", "../tests/fixtures/charging-parity.json")
            .map(::File)
            .first { it.exists() }
        val vectors = JSONObject(fixture.readText())
        val start = vectors.getInt("startSocPct")
        val end = vectors.getInt("endSocPct")
        val stationKw = vectors.getInt("stationKw")
        val cases = vectors.getJSONArray("cases")
        val warmMinutes = mutableListOf<Int>()
        for (i in 0 until cases.length()) {
            val entry = cases.getJSONObject(i)
            val vehicle = parseActiveRouteJson(JSONObject()
                .put("originLabel", "Graz")
                .put("destinationLabel", "Wien")
                .put("totalDistanceKm", 200)
                .put("planningContext", JSONObject().put("vehicle", entry.getJSONObject("vehicle"))))
                ?.tripChargingVehicle!!
            val sessions = entry.getJSONArray("sessions")
            for (j in 0 until sessions.length()) {
                val session = sessions.getJSONObject(j)
                val temp = session.getDouble("batteryTempC")
                val expected = session.getDouble("remainingMinutes")
                val minutes = CarDynamicPlanner.remainingChargeMinutes(
                    vehicle, start.toDouble(), end.toDouble(), stationKw.toDouble(), temp,
                )
                assertEquals(vehicle.name, expected, minutes, 0.000001)
                assertEquals(
                    session.getDouble("energyKwh"),
                    (end - start) / 100.0 * vehicle.batteryUsableKwh,
                    0.000001,
                )
                val stop = stops[0].copy(departureSocPct = end, powerKw = stationKw)
                val estimate = CarDynamicPlanner.evaluateChargingState(stopRoute.copy(
                    isCharging = true,
                    socIsLive = true,
                    currentSocPct = start,
                    chargingStops = listOf(stop),
                    tripChargingVehicle = vehicle,
                    batteryTempC = temp,
                ), positionAt(stop))!!
                assertEquals(Math.round(expected).toInt(), estimate.remainingMinutes)
                assertTrue(estimate.remainingTimeLabel().contains("ohne Live-kW"))
                if (temp == 20.0) warmMinutes.add(estimate.remainingMinutes!!)
            }
        }
        assertEquals(2, warmMinutes.distinct().size)
    }
}
