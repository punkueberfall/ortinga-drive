package com.ortinga.sbrp.route

import com.ortinga.sbrp.model.ChargingCurvePoint
import com.ortinga.sbrp.model.ChargingStop
import com.ortinga.sbrp.model.EvRouteSummary
import com.ortinga.sbrp.model.PathPoint
import com.ortinga.sbrp.model.TripChargingVehicle
import java.time.Instant
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

data class CarChargingState(
    val stationName: String,
    val currentSocPct: Int,
    val targetSocPct: Int?,
    val livePowerKw: Double?,
    val remainingMinutes: Int?,
    val readyToContinue: Boolean,
) {
    fun remainingTimeLabel(): String = when {
        targetSocPct == null -> "Weiterfahrt noch unklar"
        remainingMinutes == null -> "Ladezeit nicht verfügbar"
        livePowerKw == null -> "~$remainingMinutes Min (ohne Live-kW)"
        else -> "~$remainingMinutes Min"
    }
}

/**
 * Pure Kotlin decision & charging-countdown engine for Android Auto (`SbrpNavigationScreen`).
 * Keeps all dynamic thresholds, cooldowns, and charging-curve math testable without Android mocks.
 */
object CarDynamicPlanner {

    const val SOC_LOW_COOLDOWN_MS = 4 * 60_000L
    const val SOC_SURPLUS_COOLDOWN_MS = 5 * 60_000L
    private const val EARTH_RADIUS_KM = 6371.0
    private const val STOP_PASSED_KM = 1.0
    /** How far from a stop's route km the car still counts as standing at it. */
    private const val AT_STOP_KM = 1.5

    /** Progress along the route line; [sinceMs] is when the car left the line. */
    data class Track(val km: Double, val timeMs: Long, val misses: Int = 0, val sinceMs: Long = timeMs)

    /** Same window as freshReading in shared/tracking.ts: the server keeps readings for days. */
    fun isFresh(timestampMs: Long, nowMs: Long): Boolean = nowMs - timestampMs in -30_000L..180_000L

    /** Time of a server reading if it is still usable, null if stale, from the future or unparsable. */
    fun freshReadingTimeMs(updatedAt: String, nowMs: Long): Long? =
        runCatching { Instant.parse(updatedAt).toEpochMilli() }.getOrNull()?.takeIf { isFresh(it, nowMs) }

    fun haversineKm(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
        val dLat = Math.toRadians(lat2 - lat1)
        val dLng = Math.toRadians(lng2 - lng1)
        val a = sin(dLat / 2) * sin(dLat / 2) +
            cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
            sin(dLng / 2) * sin(dLng / 2)
        return 2 * EARTH_RADIUS_KM * atan2(sqrt(a), sqrt(1 - a))
    }

    /**
     * Estimates driven distance (km) along [route] from the vehicle's current GPS position
     * using straight-line distance to destination scaled by a typical 1.18 road factor.
     */
    fun estimateDrivenKm(currentLat: Double, currentLng: Double, route: EvRouteSummary): Double {
        val dLat = route.destinationLat ?: return 0.0
        val dLng = route.destinationLng ?: return 0.0
        val estRemaining = (haversineKm(currentLat, currentLng, dLat, dLng) * 1.18)
            .coerceIn(0.0, route.totalDistanceKm)
        return (route.totalDistanceKm - estRemaining).coerceIn(0.0, route.totalDistanceKm)
    }

    /**
     * Projects a GPS fix onto the route line, like advanceTrack in shared/tracking.ts. Progress only
     * moves forward and the earliest matching pass wins, because a round trip uses a road twice.
     * Returns [last] for unusable fixes, and null until the first fix on the line.
     */
    fun advanceTrack(
        path: List<PathPoint>,
        lat: Double,
        lng: Double,
        accuracyM: Double,
        timeMs: Long,
        last: Track?,
    ): Track? {
        if (accuracyM !in 0.0..80.0 || !(lat + lng).isFinite() || (last != null && last.timeMs >= timeMs)) {
            return last
        }
        val start = last?.km ?: 0.0
        val limit = if (last == null) {
            Double.POSITIVE_INFINITY
        } else {
            // 1 km slack (web: 0.25): km along a chord of the thinned line can run ahead of the car.
            start + 1.0 + (timeMs - if (last.misses > 0) last.sinceMs else last.timeMs) / 1000.0 * 0.065
        }
        val scale = cos(Math.toRadians(lat))
        var bestM = Double.POSITIVE_INFINITY
        var km = start
        for (i in 1 until path.size) {
            val a = path[i - 1]
            val b = path[i]
            if (b.km < start - 0.1 || a.km > limit) continue
            val dx = (b.lng - a.lng) * scale
            val dy = b.lat - a.lat
            val x = (lng - a.lng) * scale
            val y = lat - a.lat
            val lengthSq = dx * dx + dy * dy
            val t = ((x * dx + y * dy) / (if (lengthSq > 0.0) lengthSq else 1.0)).coerceIn(0.0, 1.0)
            val at = a.km + (b.km - a.km) * t
            if (at < start - 0.1 || at > limit) continue
            val distanceM = hypot(x - dx * t, y - dy * t) * 111_195
            // The road bulges away from the chord between two thinned points: longer chord, more room.
            val toleranceM = maxOf(300.0, accuracyM * 2, (b.km - a.km) * 250)
            if (distanceM <= toleranceM) {
                if (distanceM < bestM) {
                    bestM = distanceM
                    km = max(start, at)
                }
            } else if (bestM.isFinite()) {
                break // end of the earliest pass
            }
        }
        if (bestM.isFinite()) return Track(km, timeMs)
        if (last == null) return null
        return Track(start, timeMs, last.misses + 1, if (last.misses > 0) last.sinceMs else timeMs)
    }

    /**
     * The route as seen at [drivenKm]. Always call it with the route as received: distances are
     * derived from its original values, so repeated updates do not add up.
     */
    fun progressRoute(route: EvRouteSummary, drivenKm: Double, isCharging: Boolean, nowMs: Long = System.currentTimeMillis()): EvRouteSummary {
        val remaining = max(0.0, route.totalDistanceKm - drivenKm)
        val passedAfterKm = if (isCharging) AT_STOP_KM else STOP_PASSED_KM
        val ahead = route.chargingStops.filter { drivenKm - it.km <= passedAfterKm }
        // etaMinutes is the whole trip: driving shrinks with the distance, charging with each stop.
        val nights = route.waypoints.sumOf { it.overnightMinutes }
        val remainingNights = route.waypoints.sumOf { stop ->
            when {
                drivenKm > stop.km + 1.0 -> 0
                drivenKm < stop.km - 1.0 || stop.resumeAtMs <= 0L -> stop.overnightMinutes
                else -> ((stop.resumeAtMs - nowMs) / 60000.0).roundToInt().coerceIn(0, stop.overnightMinutes)
            }
        }
        val drivingMin = max(0, route.etaMinutes - nights - route.chargingStops.sumOf { it.chargeMin })
        val driveShare = if (route.totalDistanceKm > 0) (remaining / route.totalDistanceKm).coerceAtMost(1.0) else 0.0
        val eta = remainingNights + (drivingMin * driveShare).roundToInt() + ahead.sumOf { it.chargeMin }
        if (route.chargingStops.isEmpty()) {
            return route.copy(
                remainingDistanceKm = remaining,
                etaMinutes = eta,
                nextChargerDistanceKm = route.nextChargerDistanceKm?.let { max(0.0, it - drivenKm) },
            )
        }
        val next = ahead.firstOrNull()
        return route.copy(
            remainingDistanceKm = remaining,
            etaMinutes = eta,
            nextChargerName = next?.name,
            nextChargerPowerKw = next?.powerKw,
            nextChargerDistanceKm = next?.let { max(0.0, it.km - drivenKm) },
            nextChargerArrivalSocPct = next?.arrivalSocPct,
            nextChargerDepartureSocPct = next?.departureSocPct,
            nextChargerChargeMin = next?.chargeMin,
            nextChargerLat = next?.lat,
            nextChargerLng = next?.lng,
        )
    }

    /** The stop the car stands at and has charged at: its SoC is closer to departure than arrival. */
    private fun chargedStopAt(route: EvRouteSummary, drivenKm: Double, actualSocPct: Int): ChargingStop? =
        route.chargingStops.firstOrNull {
            abs(it.km - drivenKm) <= AT_STOP_KM && actualSocPct > (it.arrivalSocPct + it.departureSocPct) / 2.0
        }

    /** Planned SoC to compare [actualSocPct] with, taking the side of a charging stop into account. */
    fun expectedSocAt(route: EvRouteSummary, drivenKm: Double, actualSocPct: Int): Int? {
        chargedStopAt(route, drivenKm, actualSocPct)?.let { return it.departureSocPct }
        // Just arrived and not plugged in yet: GPS noise must not flip to the departure side.
        route.chargingStops.firstOrNull { drivenKm - it.km in 0.0..AT_STOP_KM }
            ?.let { return it.arrivalSocPct }
        return interpolateExpectedSoc(route.expectedSocProfile, drivenKm)
    }

    /**
     * Linearly interpolates expected SoC (%) at [drivenKm] from the compact checkpoint table.
     */
    fun interpolateExpectedSoc(profile: List<Pair<Double, Int>>, drivenKm: Double): Int? {
        if (profile.isEmpty()) return null
        if (drivenKm <= profile.first().first) return profile.first().second
        if (drivenKm >= profile.last().first) return profile.last().second
        for (i in 0 until profile.size - 1) {
            val (kmA, socA) = profile[i]
            val (kmB, socB) = profile[i + 1]
            if (drivenKm >= kmA && drivenKm <= kmB && kmB > kmA) {
                val t = (drivenKm - kmA) / (kmB - kmA)
                return (socA + t * (socB - socA)).roundToInt()
            }
        }
        return profile.last().second
    }

    /**
     * Decides whether Android Auto should automatically trigger `POST /api/active-route/replan`.
     * Returns `"soc_low"`, `"soc_surplus"`, or `null` (no replan needed / in cooldown).
     */
    fun shouldAutoReplan(
        nowMs: Long,
        lastReplanMs: Long,
        route: EvRouteSummary,
        drivenKm: Double,
        actualSocPct: Int,
        autoEnabled: Boolean,
    ): String? {
        if (!autoEnabled || route.isCharging) return null
        if (route.destinationLat == null || route.destinationLng == null) return null
        val remainingKm = max(0.0, route.totalDistanceKm - drivenKm)
        if (remainingKm < 3.0) return null

        val expectedSoc = expectedSocAt(route, drivenKm, actualSocPct) ?: return null
        val delta = actualSocPct - expectedSoc
        val sinceLast = if (lastReplanMs > 0L) nowMs - lastReplanMs else Long.MAX_VALUE

        // After charging, the reserve that matters is the one at the following stop.
        val charged = chargedStopAt(route, drivenKm, actualSocPct)
        val following = charged?.let { route.chargingStops.getOrNull(route.chargingStops.indexOf(it) + 1) }
        val nextName = if (charged != null) following?.name else route.nextChargerName
        val nextArrivalSoc = if (charged != null) following?.arrivalSocPct else route.nextChargerArrivalSocPct
        val projectedNextStop = nextArrivalSoc?.let { it + delta }
        val reserveBreached = projectedNextStop != null && projectedNextStop < route.minChargerArrivalSocPct - 2

        if ((delta <= -5 || reserveBreached) && sinceLast >= SOC_LOW_COOLDOWN_MS) {
            return "soc_low"
        }

        if (delta >= 7 && nextName != null && remainingKm >= 25.0 && sinceLast >= SOC_SURPLUS_COOLDOWN_MS) {
            return "soc_surplus"
        }

        return null
    }

    /** Remaining plug-in time; the session has already passed handshake and ramp-up. */
    internal fun evaluateChargingState(route: EvRouteSummary, position: CarRoutePosition.Position?): CarChargingState? {
        // Without live SoC there is no progress to show or safe departure cue.
        if (!route.isCharging || !route.socIsLive) return null
        val currentSoc = route.currentSocPct.coerceIn(0, 100)
        val stop = position?.matchedRouteKm?.let { km ->
            route.chargingStops.singleOrNull {
                abs(it.km - km) <= AT_STOP_KM &&
                    haversineKm(position.fix.lat, position.fix.lng, it.lat, it.lng) <= 0.5
            }
        }
        val targetSoc = stop?.departureSocPct?.takeIf { it in 0..100 }
        val ready = targetSoc != null && currentSoc >= targetSoc
        val liveKw = route.chargingPowerKw?.takeIf { it.isFinite() && it > 0.0 }
        val stationKw = stop?.powerKw?.takeIf { it > 0 }?.toDouble()
        val vehicle = route.tripChargingVehicle
        val availableKw = when {
            stationKw != null && liveKw != null -> minOf(stationKw, liveKw)
            else -> liveKw ?: stationKw
        }
        val remainingMin = when {
            ready -> 0
            targetSoc == null || vehicle == null || availableKw == null -> null
            else -> max(1, remainingChargeMinutes(
                vehicle,
                currentSoc.toDouble(),
                targetSoc.toDouble(),
                availableKw,
                route.batteryTempC,
            ).roundToInt())
        }

        return CarChargingState(
            stationName = stop?.name ?: "Aktiver Ladestopp",
            currentSocPct = currentSoc,
            targetSocPct = targetSoc,
            livePowerKw = liveKw,
            remainingMinutes = remainingMin,
            readyToContinue = ready,
        )
    }

    /** Same midpoint integration as simulateChargingSession. A measured pack temperature reflects
     * warming already achieved, so only the cold derating at that temperature is applied. */
    internal fun remainingChargeMinutes(
        vehicle: TripChargingVehicle,
        currentSoc: Double,
        targetSoc: Double,
        availableKw: Double,
        batteryTempC: Double?,
    ): Double {
        val span = targetSoc - currentSoc
        if (span <= 0.05) return 0.0
        val steps = max(10, ceil(span * 2).toInt())
        val stepSoc = span / steps
        val stepKwh = stepSoc / 100 * vehicle.batteryUsableKwh
        val coldThreshold = if (vehicle.isLfp) 8.0 else 5.0
        val coldGap = batteryTempC?.let { (coldThreshold - it).coerceIn(0.0, 22.0) } ?: 0.0
        val derating = max(0.52, 1 - coldGap * if (vehicle.isLfp) 0.024 else 0.016)
        val curve = vehicle.chargingCurve.sortedBy { it.soc }
        val limit = minOf(availableKw, vehicle.maxDcPowerKw)
        return (0 until steps).sumOf { i ->
            val power = curvePower(curve, currentSoc + (i + 0.5) * stepSoc) * derating
            // Respect a measured station cap below 5 kW even though the route model floors power.
            stepKwh / minOf(availableKw, max(5.0, minOf(limit, power)))
        } * 60
    }

    private fun curvePower(curve: List<ChargingCurvePoint>, soc: Double): Double {
        if (soc <= curve.first().soc) return curve.first().powerKw
        for (i in 1 until curve.size) {
            val (rightSoc, rightPower) = curve[i]
            if (soc <= rightSoc) {
                val (leftSoc, leftPower) = curve[i - 1]
                val fraction = (soc - leftSoc) / max(0.0001, rightSoc - leftSoc)
                return leftPower + fraction * (rightPower - leftPower)
            }
        }
        return curve.last().powerKw
    }
}
