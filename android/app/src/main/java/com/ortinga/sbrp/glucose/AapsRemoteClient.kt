package com.ortinga.sbrp.glucose

import android.content.Context
import android.content.Intent
import com.ortinga.sbrp.model.AppPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import com.ortinga.sbrp.net.Http
import com.ortinga.sbrp.net.NightscoutAuth
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.ConnectException
import java.net.UnknownHostException
import java.time.LocalTime

/** Result of loading the active AAPS profile from Nightscout. */
data class ProfileLoadResult(
    val profile: BolusProfile,
    /** True only when ICR, ISF and target were read from Nightscout (not defaults). */
    val loaded: Boolean,
    val message: String? = null,
)

/** Nightscout answered with an error status. */
class NightscoutHttpException(val code: Int) : Exception("Nightscout HTTP $code")

/**
 * Nightscout integration for the Android Auto carb logger & optional Bolus Wizard:
 * 1. Fetches the active AAPS profile (ICR, ISF, target BG) from Nightscout `/api/v1/profile.json`,
 *    using the schedule entry valid for the current time of day.
 * 2. By default (`directInsulinDeliveryEnabled == false`), logs carbs only (`Carb Correction`).
 * 3. Only when explicitly enabled in phone Settings (`directInsulinDeliveryEnabled == true`),
 *    allows recording a bolus + carbs treatment (`Meal Bolus` / `Correction Bolus`) with strict
 *    max-bolus cap and persisted duplicate guard.
 * 4. Opens AAPS on the phone (parked only).
 */
class AapsRemoteClient(private val prefs: AppPreferences) {

    private val http = Http.withTimeouts(10, 12)

    private fun validatedNightscoutUrl(): String? = Http.secureBaseUrl(prefs.nightscoutUrl)

    suspend fun fetchActiveProfile(): ProfileLoadResult = withContext(Dispatchers.IO) {
        val fallback = BolusProfile(lowGuardMgDl = prefs.lowThresholdMgDl)
        val base = validatedNightscoutUrl()
            ?: return@withContext ProfileLoadResult(
                fallback,
                loaded = false,
                message = if (prefs.nightscoutUrl.isBlank()) "Keine Nightscout-URL" else "Nightscout-URL muss https:// verwenden",
            )

        runCatching {
            NightscoutAuth.execute(http, "$base/api/v1/profile.json?count=1", prefs.nightscoutToken) {
                it.get()
            }.use { res ->
                if (!res.isSuccessful) error("Nightscout HTTP ${res.code}")
                val arr = JSONArray(res.body?.string() ?: error("Leere Antwort"))
                if (arr.length() == 0) error("Kein Profil in Nightscout")
                val doc = arr.getJSONObject(0)
                val activeName = doc.optString("defaultProfile")
                val store = doc.optJSONObject("store")?.optJSONObject(activeName)
                    ?: error("Aktives Profil \"$activeName\" nicht gefunden")

                val secondsOfDay = LocalTime.now().toSecondOfDay()
                val icr = scheduleValueAt(store.optJSONArray("carbratio"), secondsOfDay)
                val rawIsf = scheduleValueAt(store.optJSONArray("sens"), secondsOfDay)
                val rawLow = scheduleValueAt(store.optJSONArray("target_low"), secondsOfDay)
                val rawHigh = scheduleValueAt(store.optJSONArray("target_high"), secondsOfDay) ?: rawLow
                if (icr == null || rawIsf == null || rawLow == null || rawHigh == null) {
                    error("Profil unvollständig (ICR/ISF/Ziel)")
                }

                val isMmol = store.optString("units", doc.optString("units", "mg/dl"))
                    .lowercase().startsWith("mmol")
                val toMgDl = { v: Double -> if (isMmol) v * MGDL_PER_MMOL else v }

                val profile = fallback.copy(
                    icrGramsPerUnit = icr,
                    isfMgDlPerUnit = toMgDl(rawIsf),
                    targetBgMgDl = toMgDl((rawLow + rawHigh) / 2.0),
                )
                if (!BolusCalculator.isPlausibleProfile(profile)) error("Profilwerte unplausibel (ICR/ISF/Ziel)")
                ProfileLoadResult(profile, loaded = true)
            }
        }.getOrElse { ProfileLoadResult(fallback, loaded = false, message = it.message) }
    }

    /**
     * Logs carbs (no insulin) as a `Carb Correction` treatment.
     * A persisted guard rejects an identical second entry within [DUPLICATE_GUARD_MS]
     * (double tap, screen re-open), so carbs are never counted twice by accident.
     */
    suspend fun sendCarbs(
        carbsGrams: Int,
        note: String = "Android Auto KH-Erfassung",
    ): Result<String> = withContext(Dispatchers.IO) {
        if (carbsGrams <= 0) {
            return@withContext Result.failure(IllegalArgumentException("Keine Kohlenhydrate gewählt."))
        }
        val now = System.currentTimeMillis()
        if (now - prefs.lastCarbEntryMs < duplicateWindowMs() && prefs.lastCarbEntryGrams == carbsGrams) {
            return@withContext Result.failure(
                IllegalStateException("Gleicher Eintrag ($carbsGrams g) wurde gerade erst gesendet."),
            )
        }
        val base = validatedNightscoutUrl()
            ?: return@withContext Result.failure(
                IllegalStateException(
                    if (prefs.nightscoutUrl.isBlank()) "Keine Nightscout-URL hinterlegt." else "Nightscout-URL muss https:// verwenden.",
                ),
            )

        postTreatment(base, "Carb Correction", 0.0, carbsGrams, note, now)
            .map { "$carbsGrams g KH eingetragen (kein Bolus)" }
    }

    /**
     * Records a bolus (and optional carbs) in Nightscout. This never commands a pump.
     * Strictly gated by [AppPreferences.directInsulinDeliveryEnabled], [AppPreferences.maxCarBolusUnits],
     * and the persisted duplicate guard so accidental double-taps cannot double-dose.
     */
    suspend fun sendBolusAndCarbs(
        insulinUnits: Double,
        carbsGrams: Int,
        note: String = "Android Auto Bolus-Wizard",
    ): Result<String> = withContext(Dispatchers.IO) {
        if (!prefs.directInsulinDeliveryEnabled) {
            return@withContext Result.failure(
                IllegalStateException("Bolus-Einträge sind in den Einstellungen deaktiviert."),
            )
        }
        if (!insulinUnits.isFinite() || insulinUnits < 0.0) {
            return@withContext Result.failure(IllegalArgumentException("Ungültige Insulinmenge."))
        }
        if (insulinUnits > prefs.maxCarBolusUnits + 1e-6) {
            return@withContext Result.failure(
                IllegalArgumentException(
                    "Bolus überschreitet das Auto-Limit von ${String.format("%.1f", prefs.maxCarBolusUnits)} U.",
                ),
            )
        }
        if (insulinUnits <= 0.0 && carbsGrams <= 0) {
            return@withContext Result.failure(IllegalArgumentException("Weder Insulin noch KH gewählt."))
        }

        val now = System.currentTimeMillis()
        // Any insulin entry blocks further insulin for a while, not only identical amounts:
        // a retry after a timeout or a changed dose must not stack on top of the first one.
        val sinceLastMs = now - prefs.lastBolusAttemptMs
        if (insulinUnits > 0.0 && sinceLastMs in 0 until BOLUS_LOCKOUT_MS) {
            return@withContext Result.failure(
                IllegalStateException(
                    "Letzter Bolus vor ${sinceLastMs / 60_000} Min. Erneuter Bolus erst nach " +
                        "${BOLUS_LOCKOUT_MS / 60_000} Min. oder direkt in AAPS.",
                ),
            )
        }
        val sameBolus = kotlin.math.abs(prefs.lastBolusUnits - insulinUnits) < 0.01
        if (now - prefs.lastCarbEntryMs < duplicateWindowMs() &&
            prefs.lastCarbEntryGrams == carbsGrams &&
            (sameBolus || prefs.lastEntryUnconfirmed)
        ) {
            return@withContext Result.failure(
                IllegalStateException(
                    "Identischer Eintrag (${String.format("%.2f", insulinUnits)} U / $carbsGrams g) wurde gerade erst gesendet.",
                ),
            )
        }

        val base = validatedNightscoutUrl()
            ?: return@withContext Result.failure(
                IllegalStateException(
                    if (prefs.nightscoutUrl.isBlank()) "Keine Nightscout-URL hinterlegt." else "Nightscout-URL muss https:// verwenden.",
                ),
            )

        val eventType = when {
            insulinUnits > 0.0 && carbsGrams > 0 -> "Meal Bolus"
            insulinUnits > 0.0 -> "Correction Bolus"
            else -> "Carb Correction"
        }
        postTreatment(base, eventType, insulinUnits, carbsGrams, note, now).map {
            if (insulinUnits > 0.0) {
                "In Nightscout eingetragen: ${String.format("%.2f", insulinUnits)} U + $carbsGrams g KH"
            } else {
                "$carbsGrams g KH eingetragen (kein Bolus)"
            }
        }
    }

    /** An entry with unknown outcome may already be stored, so its repeat is blocked for longer. */
    private fun duplicateWindowMs(): Long =
        if (prefs.lastEntryUnconfirmed) BOLUS_LOCKOUT_MS else DUPLICATE_GUARD_MS

    /**
     * Stores one treatment. The guards are persisted before the request and only released when
     * Nightscout certainly stored nothing; after a timeout or a proxy error they stay.
     */
    private fun postTreatment(
        base: String,
        eventType: String,
        insulinUnits: Double,
        carbsGrams: Int,
        note: String,
        now: Long,
    ): Result<Unit> {
        val previousMs = prefs.lastCarbEntryMs
        val previousGrams = prefs.lastCarbEntryGrams
        val previousUnits = prefs.lastBolusUnits
        val previousUnconfirmed = prefs.lastEntryUnconfirmed
        val previousAttemptMs = prefs.lastBolusAttemptMs
        prefs.lastCarbEntryMs = now
        prefs.lastCarbEntryGrams = carbsGrams
        prefs.lastBolusUnits = insulinUnits
        prefs.lastEntryUnconfirmed = true
        if (insulinUnits > 0.0) prefs.lastBolusAttemptMs = now

        return runCatching {
            val payload = JSONObject().apply {
                put("eventType", eventType)
                if (insulinUnits > 0.0) put("insulin", insulinUnits)
                if (carbsGrams > 0) put("carbs", carbsGrams)
                put("notes", note)
                put("enteredBy", "OrtingaDrive")
                put("created_at", java.time.Instant.ofEpochMilli(now).toString())
            }
            val body = payload.toString().toRequestBody("application/json".toMediaType())
            NightscoutAuth.execute(http, "$base/api/v1/treatments", prefs.nightscoutToken) {
                it.post(body)
            }.use { res -> if (!res.isSuccessful) throw NightscoutHttpException(res.code) }
            prefs.lastEntryUnconfirmed = false
        }.recoverCatching { cause ->
            if (!certainlyNotStored(cause)) {
                error("Ergebnis unbekannt (${cause.message}). Bitte zuerst in Nightscout/AAPS prüfen.")
            }
            prefs.lastCarbEntryMs = previousMs
            prefs.lastCarbEntryGrams = previousGrams
            prefs.lastBolusUnits = previousUnits
            prefs.lastEntryUnconfirmed = previousUnconfirmed
            prefs.lastBolusAttemptMs = previousAttemptMs
            throw cause
        }
    }

    /**
     * Opens AAPS directly on the phone display (only allowed while parked in Android Auto).
     */
    fun openAapsOnPhone(context: Context): Boolean {
        val packages = listOf(
            "info.nightscout.androidaps",
            "info.nightscout.aaps",
        )
        for (pkg in packages) {
            val launch = context.packageManager.getLaunchIntentForPackage(pkg)
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(launch)
                return true
            }
        }
        return false
    }

    companion object {
        const val MGDL_PER_MMOL = 18.0182
        const val DUPLICATE_GUARD_MS = 2 * 60_000L

        /** No second insulin entry from the car within this window. */
        const val BOLUS_LOCKOUT_MS = 15 * 60_000L

        /**
         * True only when Nightscout cannot have stored the entry: it refused the request (4xx) or
         * was never reached. 408, 5xx and timeouts can also happen after the entry was saved.
         */
        fun certainlyNotStored(error: Throwable): Boolean = when (error) {
            is NightscoutHttpException -> error.code in 400..499 && error.code != 408
            is UnknownHostException, is ConnectException -> true
            else -> false
        }

        /**
         * Picks the value of a Nightscout profile schedule (`[{time, timeAsSeconds, value}]`)
         * that is valid at [secondsOfDay]: the last entry starting at or before that time.
         */
        fun scheduleValueAt(schedule: JSONArray?, secondsOfDay: Int): Double? {
            if (schedule == null || schedule.length() == 0) return null
            var best: Double? = null
            var bestStart = -1
            for (i in 0 until schedule.length()) {
                val entry = schedule.optJSONObject(i) ?: continue
                val value = entry.optDouble("value", Double.NaN)
                if (!value.isFinite()) continue
                val start = entry.optInt("timeAsSeconds", parseHhMm(entry.optString("time")))
                if (start in (bestStart + 1)..secondsOfDay) {
                    best = value
                    bestStart = start
                }
            }
            return best
        }

        private fun parseHhMm(raw: String): Int {
            val parts = raw.split(":")
            val h = parts.getOrNull(0)?.toIntOrNull() ?: return 0
            val m = parts.getOrNull(1)?.toIntOrNull() ?: 0
            return h * 3600 + m * 60
        }
    }
}
