package com.ortinga.sbrp.route

import com.ortinga.sbrp.model.EvRouteSummary

/** Pairs the current coordinates with the route progress calculated from the same fix. */
internal class CarRoutePosition {
    data class Fix(val lat: Double, val lng: Double, val accuracyM: Double, val elapsedMs: Long) {
        fun isFresh(nowMs: Long): Boolean = elapsedMs > 0L && nowMs - elapsedMs in 0L..30_000L
    }

    data class Position(val fix: Fix, val drivenKm: Double, val matchedRouteKm: Double?)

    private var fix: Fix? = null
    private var track: CarDynamicPlanner.Track? = null

    fun accept(next: Fix, route: EvRouteSummary?, nowMs: Long): Boolean {
        if (!next.isFresh(nowMs) || next.accuracyM !in 0.0..80.0 ||
            next.lat !in -90.0..90.0 || next.lng !in -180.0..180.0 ||
            next.elapsedMs <= (fix?.elapsedMs ?: -1L)
        ) return false

        fix = next
        if (route != null) advance(next, route)
        return true
    }

    fun resetRoute(route: EvRouteSummary, nowMs: Long) {
        track = null
        freshFix(nowMs)?.let { advance(it, route) }
    }

    fun freshFix(nowMs: Long): Fix? = fix?.takeIf { it.isFresh(nowMs) }

    private fun advance(fix: Fix, route: EvRouteSummary) {
        track = CarDynamicPlanner.advanceTrack(route.path, fix.lat, fix.lng, fix.accuracyM, fix.elapsedMs, track)
    }

    // Keep the last known progress on screen while the GPS is unavailable.
    fun drivenKm(route: EvRouteSummary): Double = if (route.path.isNotEmpty()) {
        track?.km ?: 0.0
    } else {
        fix?.let { CarDynamicPlanner.estimateDrivenKm(it.lat, it.lng, route) } ?: 0.0
    }

    fun forReplan(route: EvRouteSummary, nowMs: Long): Position? {
        val current = freshFix(nowMs) ?: return null
        if (route.path.isEmpty()) return Position(current, drivenKm(route), null)
        val matched = track?.takeIf { it.timeMs == current.elapsedMs && it.misses == 0 } ?: return null
        return Position(current, matched.km, matched.km)
    }

    fun forAutoReplan(
        route: EvRouteSummary,
        elapsedMs: Long,
        nowMs: Long,
        lastReplanMs: Long,
        actualSocPct: Int,
        autoEnabled: Boolean,
    ): Pair<Position, String>? {
        val position = forReplan(route, elapsedMs) ?: return null
        val reason = CarDynamicPlanner.shouldAutoReplan(
            nowMs, lastReplanMs, route, position.drivenKm, actualSocPct, autoEnabled,
        ) ?: return null
        return position to reason
    }
}
