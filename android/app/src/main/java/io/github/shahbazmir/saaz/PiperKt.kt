package io.github.shahbazmir.saaz

import com.k2fsa.sherpa.onnx.GeneratedAudio
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig

/** Small bridge so the Java code can use the sherpa-onnx Kotlin API (named arguments with defaults). */
object PiperKt {
    @JvmStatic
    fun create(model: String, tokens: String, dataDir: String): OfflineTts =
        OfflineTts(
            config = OfflineTtsConfig(
                model = OfflineTtsModelConfig(
                    vits = OfflineTtsVitsModelConfig(model = model, tokens = tokens, dataDir = dataDir),
                    numThreads = 2, debug = false, provider = "cpu",
                ),
            ),
        )

    @JvmStatic
    fun generate(tts: OfflineTts, text: String, speed: Float): GeneratedAudio = tts.generate(text = text, sid = 0, speed = speed)
}
