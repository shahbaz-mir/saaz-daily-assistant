package io.github.shahbazmir.saaz

import com.k2fsa.sherpa.onnx.GeneratedAudio
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig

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

    /** Kokoro-82M multi-language (Hindi voices Tara = hf_beta, Veer = hm_psi). */
    @JvmStatic
    fun createKokoro(model: String, voices: String, tokens: String, dataDir: String, lexicon: String): OfflineTts =
        OfflineTts(
            config = OfflineTtsConfig(
                model = OfflineTtsModelConfig(
                    kokoro = OfflineTtsKokoroModelConfig(model = model, voices = voices, tokens = tokens, dataDir = dataDir, lexicon = lexicon, lang = "hi"),
                    numThreads = 4, debug = false, provider = "cpu",
                ),
            ),
        )

    @JvmStatic
    fun generateSid(tts: OfflineTts, text: String, sid: Int, speed: Float): GeneratedAudio = tts.generate(text = text, sid = sid, speed = speed)

    @JvmStatic
    fun generate(tts: OfflineTts, text: String, speed: Float): GeneratedAudio = tts.generate(text = text, sid = 0, speed = speed)
}
