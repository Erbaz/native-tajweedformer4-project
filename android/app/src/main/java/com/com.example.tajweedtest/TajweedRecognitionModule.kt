package com.example.tajweedtest

import ai.quranlab.tajweedformer.TajweedChunk
import ai.quranlab.tajweedformer.TajweedError
import ai.quranlab.tajweedformer.TajweedHeads
import ai.quranlab.tajweedformer.TajweedModel
import ai.quranlab.tajweedformer.TajweedSession
import ai.quranlab.tajweedformer.TajweedSessionOptions
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Base64
import java.util.concurrent.atomic.AtomicBoolean
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** Bridge between React Native and the on-device TajweedFormer SDK. */
class TajweedRecognitionModule(
    private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /**
     * Never cancelled: the SDK's `cancel()` can block on a wedged session, so every
     * fire-and-forget cancel runs here — it must never hang the stop ladder, a
     * Metro reload, or instance teardown.
     */
    private val ejectScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var activeJob: Job? = null
    private var session: TajweedSession? = null
    private var finishedHeads: TajweedHeads? = null

    /** One in-flight take: its session, a one-shot stop latch and its completion signal. */
    private class TakeState(val session: TajweedSession) {
        val stopRequested = AtomicBoolean(false)

        /** Completed with `true` once JS has been told the outcome (take event or error). */
        val done = CompletableDeferred<Boolean>()
    }

    /** The take currently in flight; null while idle. */
    @Volatile
    private var activeTake: TakeState? = null

    /** Shared for the Android process; RN/native-module reloads must reuse this Client. */
    private val client by lazy { TajweedClientHolder.get(reactContext.applicationContext) }

    override fun getName(): String = NAME

    @ReactMethod
    fun addListener(eventName: String) {
    }

    @ReactMethod
    fun removeListeners(count: Int) {
    }

    @ReactMethod
    fun prefetch(promise: Promise) {
        if (!hasKey(promise)) return
        scope.launch {
            try {
                client.prefetch()
                promise.resolve(null)
            } catch (error: Exception) {
                reject(error, promise)
            }
        }
    }

    @ReactMethod
    fun startListening(surah: Int, ayah: Int, promise: Promise) {
        if (!hasKey(promise)) return
        if (activeJob?.isActive == true) {
            promise.reject(ERROR_SESSION_OPEN, "A take is already running.")
            return
        }
        activeJob = scope.launch {
            try {
                val model = client.model()
                finishedHeads = null
                val refInfo = prepareReference(model, surah, ayah)
                val take = model.listen(takeOptions())
                session = take
                val state = TakeState(take)
                activeTake = state
                promise.resolve(null)
                collectTake(model, take, state, surah, ayah, refInfo)
            } catch (error: Exception) {
                session = null
                activeTake = null
                reject(error, promise)
            }
        }
    }

    /**
     * Stops the running take. The collector coroutine is never cancelled on the normal
     * path, so `reportRecited` and the `TajweedTake` event (which the scoring report
     * waits for) still happen. If `finish()` hangs, the session is cancelled as a
     * safety ejection and JS is told that this take has no report.
     */
    @ReactMethod
    fun stopListening(promise: Promise) {
        val state = activeTake
        if (state == null || activeJob?.isActive != true) {
            promise.resolve(null)
            return
        }
        if (!state.stopRequested.compareAndSet(false, true)) {
            // A stop is already in flight for this take; it resolves the UI.
            promise.resolve(null)
            return
        }
        scope.launch {
            try {
                val heads = withTimeoutOrNull(STOP_FINISH_TIMEOUT_MS) { state.session.finish() }
                if (heads != null) {
                    finishedHeads = heads
                } else {
                    // Safety ejection: `finish()` did not return; hard-cancel the session.
                    Log.w(
                        TAG,
                        "finish() did not end the take within ${STOP_FINISH_TIMEOUT_MS} ms; cancelling it",
                    )
                    cancelSession(state.session)
                }
            } catch (error: Exception) {
                // The take may have ended by itself between the stop press and here.
                Log.w(TAG, "Stop finish: ${codeOf(error)}")
            }
            val toldJs = withTimeoutOrNull(STOP_EMIT_TIMEOUT_MS) { state.done.await() } ?: false
            if (!toldJs) {
                // Safety ejection: the collector never finished; force it out and say so.
                cancelSession(state.session)
                activeJob?.cancel()
                if (activeTake === state) activeTake = null
                val diagnose = try {
                    client.diagnose().toJson()
                } catch (error: Exception) {
                    "unavailable"
                }
                Log.i(TAG, "diagnose after ejection: $diagnose")
                emitError(
                    ERROR_STOP_TIMEOUT,
                    "The take did not end on its own and was cancelled, so this take has no scoring report.",
                )
            }
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun playSampleClip(promise: Promise) {
        if (!hasKey(promise)) return
        if (activeJob?.isActive == true) {
            promise.reject(ERROR_SESSION_OPEN, "A take is already running.")
            return
        }
        activeJob = scope.launch {
            var state: TakeState? = null
            try {
                val model = client.model()
                finishedHeads = null
                val clip = model.sampleClips.first()
                val take = model.listen(clip, sampleOptions())
                session = take
                val takeState = TakeState(take)
                state = takeState
                activeTake = takeState
                promise.resolve(null)
                take.chunks.collect { chunk -> emitChunk(chunk, null, model.tokens.wordBar) }
                val heads = headsFor(take)
                finishedHeads = null
                emitTake(model, heads, null, null)
                takeState.done.complete(true)
                Log.i(TAG, "diagnose: ${client.diagnose().toJson()}")
            } catch (error: Exception) {
                if (error is CancellationException) {
                    Log.w(TAG, "Sample take cancelled")
                    state?.done?.complete(false)
                } else {
                    reject(error, promise)
                    state?.done?.complete(true)
                }
            } finally {
                session = null
                if (state != null && activeTake === state) activeTake = null
                state?.done?.complete(false)
            }
        }
    }

    @ReactMethod
    fun diagnose(promise: Promise) {
        if (!hasKey(promise)) return
        scope.launch {
            try {
                promise.resolve(client.diagnose().toJson())
            } catch (error: Exception) {
                reject(error, promise)
            }
        }
    }

    private class ReferenceInfo(
        val units: IntArray?,
        val wordEnds: IntArray?,
        val words: List<ai.quranlab.tajweedformer.TajweedReferenceWord>?,
    )

    private suspend fun prepareReference(
        model: TajweedModel,
        surah: Int,
        ayah: Int,
    ): ReferenceInfo {
        val reference = model.reference ?: return ReferenceInfo(null, null, null)
        try {
            if (!reference.isDownloaded) reference.fetch()
        } catch (error: Exception) {
            Log.w(TAG, "Reference fetch: ${codeOf(error)}")
        }
        val units = try {
            reference.units(surah, ayah)
        } catch (error: Exception) {
            Log.w(TAG, "Reference units: ${codeOf(error)}")
            null
        }
        val wordEnds = units?.let { u ->
            val ends = mutableListOf<Int>()
            var count = 0
            for (id in u) {
                if (id == model.tokens.wordBar) ends.add(count) else count++
            }
            ends.add(count)
            ends.toIntArray()
        }
        val words = try {
            reference.words(surah, ayah)
        } catch (error: Exception) {
            // Model 4.0 builds may have units without the 4.1 reference pack.
            Log.w(TAG, "Reference words unavailable: ${codeOf(error)}")
            null
        }
        return ReferenceInfo(units, wordEnds, words)
    }

    private fun activeWordIndexFor(heardUnits: Int, wordEnds: IntArray?): Int {
        if (wordEnds == null || wordEnds.isEmpty()) return -1
        for (i in wordEnds.indices) if (heardUnits < wordEnds[i]) return i
        return wordEnds.lastIndex
    }

    /**
     * `session.finish()` after stopListening already finished the session may throw,
     * but its result is stored in `finishedHeads` right after; wait briefly for it.
     */
    private suspend fun headsFor(take: TajweedSession): TajweedHeads {
        try {
            return finishedHeads ?: take.finish()
        } catch (error: Exception) {
            var stored = finishedHeads
            var waitedMs = 0L
            while (stored == null && waitedMs < STORED_HEADS_WAIT_MS) {
                delay(50)
                stored = finishedHeads
                waitedMs += 50
            }
            if (stored != null) return stored
            throw error
        }
    }

    private suspend fun collectTake(
        model: TajweedModel,
        take: TajweedSession,
        state: TakeState,
        surah: Int,
        ayah: Int,
        refInfo: ReferenceInfo,
    ) {
        try {
            take.chunks.collect { chunk -> emitChunk(chunk, refInfo, model.tokens.wordBar) }
            // The session's silence handling ends the flow by itself; stopListening's
            // `finish()` may have ended it first, so fall back to its stored heads.
            val heads = headsFor(take)
            finishedHeads = null
            take.reportRecited(surah = surah, ayahFrom = ayah, ayahTo = ayah)
            emitTake(model, heads, ayah = surah to ayah, refInfo = refInfo)
            state.done.complete(true)
        } catch (error: Exception) {
            if (error is CancellationException) {
                // Cancelled as a safety ejection; the ejector tells JS what happened.
                Log.w(TAG, "Take cancelled")
            } else {
                Log.e(TAG, "Take failed", error)
                emitError(codeOf(error), messageOf(error))
                state.done.complete(true)
            }
        } finally {
            if (activeTake === state) activeTake = null
            if (session === take) session = null
            finishedHeads = null
            state.done.complete(false)
        }
    }

    private fun takeOptions(): TajweedSessionOptions =
        TajweedSessionOptions(heads = SCORING_HEADS, endOnSilenceMs = 1500)

    private fun sampleOptions(): TajweedSessionOptions =
        TajweedSessionOptions(heads = SCORING_HEADS)

    private suspend fun emitTake(
        model: TajweedModel,
        heads: TajweedHeads,
        ayah: Pair<Int, Int>?,
        refInfo: ReferenceInfo?,
    ) {
        val payload = Arguments.createMap().apply {
            putString("context", client.diagnose().context ?: model.defaultContext)
            putInt("wordBar", model.tokens.wordBar)
            val names = Arguments.createArray()
            model.tokens.names.forEach { names.pushString(it) }
            putArray("tokenNames", names)
            val calibration = model.calibration
            if (calibration != null) {
                putMap("calibration", Arguments.createMap().apply {
                    putString("json", calibration.json)
                    putString("sha256", calibration.sha256)
                })
            } else {
                putNull("calibration")
            }
            putArray("heads", headsArray(heads))
            if (ayah == null) {
                putNull("units")
                putNull("words")
            } else {
                if (refInfo?.units != null) {
                    putArray("units", intArray(refInfo.units.toList()))
                } else {
                    putNull("units")
                }
                if (refInfo?.words != null) {
                    putArray("words", referenceWords(refInfo.words))
                } else {
                    putNull("words")
                }
            }
        }
        emit(EVENT_TAKE, payload)
    }

    private fun headsArray(heads: TajweedHeads) =
        Arguments.createArray().apply {
            SCORING_HEADS.forEach { name ->
                val head = heads[name] ?: return@forEach
                pushMap(
                    Arguments.createMap().apply {
                        putString("name", name)
                        putInt("frameMs", head.frameMs)
                        putInt("frames", head.frames)
                        putInt("classes", head.classes)
                        putString("valuesBase64", encodeFloats(head.values))
                    },
                )
            }
        }

    private fun encodeFloats(values: FloatArray): String {
        val bytes = ByteBuffer.allocate(values.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        values.forEach { bytes.putFloat(it) }
        return Base64.getEncoder().encodeToString(bytes.array())
    }

    private fun referenceWords(words: List<ai.quranlab.tajweedformer.TajweedReferenceWord>) =
        Arguments.createArray().apply {
            words.forEach { word ->
                pushMap(
                    Arguments.createMap().apply {
                        putInt("index", word.index)
                        putInt("offset", word.offset)
                        putArray("units", intArray(word.units.toList()))
                        val flags = Arguments.createArray()
                        word.flags.forEach { flag ->
                            flags.pushMap(
                                Arguments.createMap().apply {
                                    putBoolean("geminate", flag.geminate)
                                    putBoolean("qalqalahSite", flag.qalqalahSite)
                                    putInt("qalqalah", flag.qalqalah)
                                    putInt("ghunna", flag.ghunna)
                                    putInt("tafkheem", flag.tafkheem)
                                },
                            )
                        }
                        putArray("flags", flags)
                        val madd = Arguments.createArray()
                        word.madd.forEach { entry ->
                            madd.pushMap(
                                Arguments.createMap().apply {
                                    putInt("unit", entry.unit)
                                    putString("maddClass", entry.maddClass.name.lowercase())
                                    putString("kind", entry.kind.name.lowercase())
                                    putArray("allowed", intArray(entry.allowed.toList()))
                                    putArray("accepted", intArray(entry.accepted.toList()))
                                    putInt("canonical", entry.canonical)
                                    putBoolean("maddLetter", entry.maddLetter)
                                },
                            )
                        }
                        putArray("madd", madd)
                    },
                )
            }
        }

    private fun intArray(values: List<Int>) =
        Arguments.createArray().apply { values.forEach { pushInt(it) } }

    private fun emitChunk(chunk: TajweedChunk, refInfo: ReferenceInfo?, wordBar: Int) {
        val decoded = chunk.decoded
        val tokens = Arguments.createArray()
        decoded.tokens.forEach { token ->
            tokens.pushMap(
                Arguments.createMap().apply {
                    putInt("id", token.id)
                    putString("name", token.name)
                    putDouble("firstMs", token.firstMs.toDouble())
                    putDouble("peakMs", token.peakMs.toDouble())
                    putDouble("lastMs", token.lastMs.toDouble())
                    putDouble("confidence", token.confidence.toDouble())
                },
            )
        }
        emit(
            EVENT_CHUNK,
            Arguments.createMap().apply {
                putString("text", decoded.text)
                putInt("settled", decoded.settled)
                putBoolean("isFinal", decoded.isFinal)
                val settledCount = decoded.settled.coerceIn(0, decoded.tokens.size)
                val settledTokens = decoded.tokens.take(settledCount).joinToString(prefix = "[", postfix = "]") { token ->
                    "{id=${token.id}, name=${token.name}, " +
                            "firstMs=${token.firstMs}, peakMs=${token.peakMs}, " +
                            "lastMs=${token.lastMs}, confidence=${token.confidence}}"
                }
                val wordSummary = decoded.words.joinToString(prefix = "[", postfix = "]") { word ->
                    "{index=${word.index}, text=${word.text}, " +
                            "firstMs=${word.firstMs}, lastMs=${word.lastMs}, " +
                            "confidence=${word.confidence}, " +
                            "ids=${word.tokens.joinToString(prefix = "[", postfix = "]") { it.id.toString() }}}"
                }
                val wordUnits = decoded.words.joinToString(separator = " | ") { word ->
                    "word${word.index}=${word.tokens.joinToString(prefix = "[", postfix = "]") { it.id.toString() }}"
                }
                val settledUnitIds = decoded.tokens
                    .take(settledCount)
                    .joinToString(prefix = "[", postfix = "]") { it.id.toString() }

                Log.w(TAG, "decoded words: $wordSummary")
                Log.w(TAG, "decoded settled count: $settledCount")
                Log.w(TAG, "decoded settled tokens: $settledTokens")
                Log.w(TAG, "compare units - decoded.words: $wordUnits")
                Log.w(TAG, "compare units - decoded.settled prefix: $settledUnitIds")
                putInt("wordCount", decoded.words.size)
                putInt(
                    "activeWordIndex",
                    activeWordIndexFor(decoded.tokens.count { it.id != wordBar }, refInfo?.wordEnds),
                )
                putArray("tokens", tokens)
            },
        )
    }

    private fun emit(name: String, payload: WritableMap) {
        reactContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(name, payload)
    }

    private fun emitError(code: String, message: String) {
        emit(
            EVENT_ERROR,
            Arguments.createMap().apply {
                putString("code", code)
                putString("message", message)
            },
        )
    }

    private fun hasKey(promise: Promise): Boolean {
        if (BuildConfig.QURANLAB_KEY.isBlank()) {
            promise.reject(
                ERROR_MISSING_KEY,
                "QURANLAB_KEY is missing. Add it to android/local.properties (git-ignored).",
            )
            return false
        }
        return true
    }

    private fun reject(error: Exception, promise: Promise) {
        Log.e(TAG, "TajweedFormer error", error)
        val code = codeOf(error)
        val message = messageOf(error)
        promise.reject(code, message)
        emitError(code, message)
    }

    private fun codeOf(error: Exception): String =
        (error as? TajweedError)?.code ?: "recognition_error"

    private fun messageOf(error: Exception): String {
        val sdkError = error as? TajweedError
        return if (sdkError != null) {
            "${sdkError.message}: ${sdkError.fix}"
        } else {
            error.message ?: "Recognition failed."
        }
    }

    /**
     * `session.cancel()` on a wedged session can block; it always runs off the
     * lifecycle scopes so no caller (stop ladder, reload, teardown) waits on it.
     */
    private fun cancelSession(session: TajweedSession) {
        ejectScope.launch {
            try {
                session.cancel()
            } catch (error: Exception) {
                Log.w(TAG, "Cancel session: ${codeOf(error)}")
            }
        }
    }

    private fun discardNativeResources() {
        val stuckSession = session
        session = null
        activeTake = null
        activeJob?.cancel()
        scope.cancel()
        if (stuckSession != null) cancelSession(stuckSession)
    }

    override fun invalidate() {
        Log.i(TAG, "TajweedRecognition invalidate")
        discardNativeResources()
        super.invalidate()
    }

    override fun onCatalystInstanceDestroy() {
        discardNativeResources()
        super.onCatalystInstanceDestroy()
    }

    companion object {
        const val NAME = "TajweedRecognition"
        private const val TAG = "QuranLab"
        private const val EVENT_CHUNK = "TajweedChunk"
        private const val EVENT_TAKE = "TajweedTake"
        private const val EVENT_ERROR = "TajweedError"
        private const val ERROR_MISSING_KEY = "missing_key"
        private const val ERROR_SESSION_OPEN = "session_open"
        private const val ERROR_STOP_TIMEOUT = "stop_timeout"

        /** How long `session.finish()` may take when stopping, before the session is cancelled. */
        private const val STOP_FINISH_TIMEOUT_MS = 5_000L

        /** How long the collector may take after a stop before it is forced out. */
        private const val STOP_EMIT_TIMEOUT_MS = 10_000L

        /** How long to wait for stopListening's stored heads when `finish()` raced it. */
        private const val STORED_HEADS_WAIT_MS = 2_000L
        private val SCORING_HEADS = listOf(
            "log_probs",
            "inter1_log_probs",
            "timing_log_probs",
            "gem",
            "attr_qalqalah",
            "conf",
        )
    }
}
