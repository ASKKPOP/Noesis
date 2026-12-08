import AVFoundation
import Foundation

/// The microphone, for voice input (D-APP-14): records from this Mac's input device, converts to 16 kHz mono
/// 16-bit PCM as it goes and hands back a WAV (`WAV.encode`). Stops itself after `limit` seconds. One recording
/// at a time; the pure rules of when a recording starts and stops are `ChatVoice`.
final class VoiceRecorder {
    /// The longest recording, so a forgotten microphone does not run forever (and stays under the Brain's 25 MiB).
    static let limit: TimeInterval = 300

    private var engine: AVAudioEngine?
    private var converter: AVAudioConverter?
    private var samples: [Int16] = []
    private let lock = NSLock()
    private var stopTimer: Timer?

    struct Problem: Error {
        let why: String
    }

    /// Ask this Mac for the microphone (the first time macOS asks the owner), then start recording.
    /// `onLimit` runs on the main actor when the recording stops by itself.
    @MainActor
    func start(onLimit: @escaping () -> Void) async throws {
        guard await Self.microphoneAllowed() else {
            throw Problem(why: "Nous may not use the microphone. Allow it under System Settings → Privacy & Security → Microphone.")
        }
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let from = input.outputFormat(forBus: 0)
        guard from.sampleRate > 0, from.channelCount > 0 else {
            throw Problem(why: "This Mac has no microphone to record from.")
        }
        guard let to = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Double(WAV.sampleRate), channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: from, to: to) else {
            throw Problem(why: "The microphone's audio cannot be converted for transcription.")
        }
        lock.lock(); samples = []; lock.unlock()
        input.installTap(onBus: 0, bufferSize: 4096, format: from) { [weak self] buffer, _ in
            self?.take(buffer, with: converter, to: to)
        }
        do {
            try engine.start()
        } catch {
            input.removeTap(onBus: 0)
            throw Problem(why: "The microphone could not be started: \(error.localizedDescription)")
        }
        self.engine = engine
        self.converter = converter
        stopTimer = Timer.scheduledTimer(withTimeInterval: Self.limit, repeats: false) { _ in onLimit() }
    }

    /// Stop and hand back everything heard as a WAV (empty data chunk when nothing was heard).
    func stop() -> Data {
        stopTimer?.invalidate()
        stopTimer = nil
        if let engine {
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
        }
        engine = nil
        converter = nil
        lock.lock()
        let heard = samples
        samples = []
        lock.unlock()
        return WAV.encode(samples: heard)
    }

    private func take(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter, to format: AVAudioFormat) {
        let ratio = format.sampleRate / buffer.format.sampleRate
        let frames = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 32
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return }
        var given = false
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            if given {
                status.pointee = .noDataNow
                return nil
            }
            given = true
            status.pointee = .haveData
            return buffer
        }
        guard error == nil, let data = out.int16ChannelData, out.frameLength > 0 else { return }
        let chunk = Array(UnsafeBufferPointer(start: data[0], count: Int(out.frameLength)))
        lock.lock()
        samples.append(contentsOf: chunk)
        lock.unlock()
    }

    private static func microphoneAllowed() async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: return true
        case .notDetermined: return await AVCaptureDevice.requestAccess(for: .audio)
        default: return false
        }
    }
}
