package com.example.tajweedtest

import ai.quranlab.tajweedformer.TajweedClient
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
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/** Bridge between React Native and the on-device TajweedFormer SDK. */
class TajweedRecognitionModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
  private var activeJob: Job? = null
  private var session: TajweedSession? = null
  private var finishedHeads: TajweedHeads? = null

  /** One Client per process; the SDK rejects a second open Client. */
  private val client: TajweedClient by lazy {
    TajweedClient(reactContext.applicationContext, BuildConfig.QURANLAB_KEY)
  }

  override fun getName(): String = NAME

  @ReactMethod
  fun addListener(eventName: String) {}

  @ReactMethod
  fun removeListeners(count: Int) {}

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
        promise.resolve(null)
        collectTake(model, take, surah, ayah, refInfo)
      } catch (error: Exception) {
        session = null
        reject(error, promise)
      }
    }
  }

  @ReactMethod
  fun stopListening(promise: Promise) {
    scope.launch {
      try {
        finishedHeads = session?.finish()
      } catch (error: Exception) {
        Log.w(TAG, "Stop finish: ${codeOf(error)}")
      } finally {
        activeJob?.cancel()
        activeJob = null
        session = null
        promise.resolve(null)
      }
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
      try {
        val model = client.model()
        finishedHeads = null
        val clip = model.sampleClips.first()
        val take = model.listen(clip, sampleOptions())
        session = take
        promise.resolve(null)
        take.chunks.collect { chunk -> emitChunk(chunk, null, model.tokens.wordBar) }
        val heads = finishedHeads ?: take.finish()
        finishedHeads = null
        emitTake(model, heads, null, null)
        Log.i(TAG, "diagnose: ${client.diagnose().toJson()}")
      } catch (error: Exception) {
        reject(error, promise)
      } finally {
        session = null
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

  private suspend fun collectTake(
    model: TajweedModel,
    take: TajweedSession,
    surah: Int,
    ayah: Int,
    refInfo: ReferenceInfo,
  ) {
    try {
      take.chunks.collect { chunk -> emitChunk(chunk, refInfo, model.tokens.wordBar) }
      val heads = finishedHeads ?: take.finish()
      finishedHeads = null
      take.reportRecited(surah = surah, ayahFrom = ayah, ayahTo = ayah)
      emitTake(model, heads, ayah = surah to ayah, refInfo = refInfo)
    } catch (error: Exception) {
      Log.e(TAG, "Take failed", error)
      emitError(codeOf(error), messageOf(error))
    } finally {
      session = null
      finishedHeads = null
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

  override fun onCatalystInstanceDestroy() {
    session?.cancel()
    session = null
    activeJob?.cancel()
    scope.cancel()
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
