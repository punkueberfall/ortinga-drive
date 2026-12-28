package com.ortinga.sbrp.route

import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.SocketTimeoutException

class ActiveRouteParserTest {

    private val oldFormat = """{"originLabel":"Graz","destinationLabel":"Wien","totalDistanceKm":200,
        "nextChargerName":"IONITY","nextChargerDistanceKm":90}"""

    @Test
    fun parsesOldRouteWithoutNewFields() {
        val route = parseActiveRouteJson(JSONObject(oldFormat))!!
        assertEquals(90.0, route.nextChargerDistanceKm!!, 0.0)
        assertEquals(null, route.tripChargingVehicle)
        assertTrue(route.chargingStops.isEmpty() && route.waypoints.isEmpty() && route.path.isEmpty())
    }

    @Test
    fun parsesStopsWaypointsAndPath() {
        val json = JSONObject(oldFormat)
            .put("sentAt", "2026-12-25T10:00:00.000Z")
            .put(
                "chargingStops",
                org.json.JSONArray(
                    """[{"id":"a","name":"IONITY","powerKw":350,"km":90.5,"lat":47.4,"lng":16.0,
                        "arrivalSocPct":18,"departureSocPct":76,"chargeMin":21,"preconditionAtKm":null}]""",
                ),
            )
            .put("waypoints", org.json.JSONArray("""[{"label":"Wien","lat":48.2,"lng":16.3,"km":100}]"""))
            .put("path", org.json.JSONArray("""[[47.0,15.4,0],[48.2,16.3,200]]"""))
        val route = parseActiveRouteJson(json)!!
        assertEquals(76, route.chargingStops.single().departureSocPct)
        assertEquals(null, route.chargingStops.single().preconditionAtKm)
        assertEquals(100.0, route.waypoints.single().km, 0.0)
        assertEquals(200.0, route.path.last().km, 0.0)
        assertEquals("2026-12-25T10:00:00.000Z", route.sentAt)
    }

    private fun replan(
        status: String?,
        ok: Boolean = true,
        httpCode: Int = 200,
        arrival: Int = 20,
        persisted: Boolean = true,
    ) = requestReplan {
        val body = JSONObject()
            .put("ok", ok)
            .put("status", status)
            .put("kvEnabled", true)
            .put("persistedToKv", persisted)
            .put("route", JSONObject(oldFormat).put("arrivalSocPct", arrival))
        Response.Builder()
            .request(Request.Builder().url("https://example.org/api/active-route/replan").build())
            .protocol(Protocol.HTTP_1_1)
            .code(httpCode)
            .message("test")
            .body(body.toString().toResponseBody())
            .build()
    }

    @Test
    fun onlySuccessfulReadyReplansProvideAReplacementRoute() {
        for (status in listOf("incomplete", "unreachable", "unknown", null)) {
            assertEquals(ReplanResult.Failed, replan(status))
        }
        assertEquals(ReplanResult.Failed, replan("ready", ok = false))
        assertEquals(ReplanResult.Failed, replan("ready", httpCode = 503))
        assertEquals(ReplanResult.Failed, replan("ready", arrival = -55))
        assertEquals(ReplanResult.Failed, replan("ready", persisted = false))
        val ready = replan("ready") as ReplanResult.Ready
        assertEquals("Wien", ready.route.destinationLabel)
    }

    @Test
    fun reserveIsAWarningEvenOnAnOlderSuccessfulResponse() {
        assertEquals(ReplanResult.BelowReserve, replan("reserve"))
        assertEquals(ReplanResult.BelowReserve, replan("reserve", ok = false, httpCode = 422))
    }

    @Test
    fun explainsAnUnavailableTripVehicleWithoutReplacingTheRoute() {
        assertEquals(ReplanResult.VehicleUnavailable, replan("vehicle_unavailable", ok = false, httpCode = 409))
        assertEquals(ReplanResult.RouteUnavailable, replan("route_unavailable", ok = false, httpCode = 503))
        assertEquals(ReplanResult.RouteChanged, replan("route_changed", ok = false, httpCode = 409))
    }

    @Test
    fun timedOutReplanProvidesNoReplacementRoute() {
        assertEquals(ReplanResult.Failed, requestReplan { throw SocketTimeoutException() })
    }
}
