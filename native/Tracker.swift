import AVFoundation
import Foundation
import Vision

private func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

private struct Sample: Encodable {
    let x, y, span, yaw: Double

    // Vision points are normalized inside the face box, origin bottom left.
    init?(_ a: CGPoint, _ b: CGPoint, box: CGRect, ratio: Double, yaw: Double) {
        self.init(x: box.minX + (a.x + b.x) * box.width / 2,
                  y: 1 - box.minY - (a.y + b.y) * box.height / 2,
                  span: hypot((a.x - b.x) * box.width, (a.y - b.y) * box.height * ratio),
                  yaw: yaw)
    }

    init?(x: Double, y: Double, span: Double, yaw: Double) {
        self.x = x
        self.y = y
        self.span = span
        self.yaw = yaw
        guard (0...1).contains(x), (0...1).contains(y), (0.01...1).contains(span),
              yaw.isFinite else { return nil }
    }
}

private func center(_ region: VNFaceLandmarkRegion2D?) -> CGPoint? {
    guard let points = region?.normalizedPoints, !points.isEmpty else { return nil }
    let sum = points.reduce(CGPoint.zero) { CGPoint(x: $0.x + $1.x, y: $0.y + $1.y) }
    return CGPoint(x: sum.x / CGFloat(points.count), y: sum.y / CGFloat(points.count))
}

// Geometric continuity only. Do not retain camera frames, biometric templates or IDs.
private struct Viewer {
    private var last: (box: CGRect, time: Double)?
    private var eyes: (sample: Sample, box: CGRect, time: Double)?

    mutating func select(_ boxes: [CGRect], at time: Double) -> Int? {
        let eligible = boxes.indices.filter { i in
            let b = boxes[i]
            return b.width >= 0.06 && b.height >= 0.06 &&
                (0...1).contains(b.midX) && (0...1).contains(b.midY)
        }
        let index: Int
        if let prior = last, time - prior.time < 1.2 {
            // Gate a short disappearance. A bystander at a different location must
            // not steal control just because they become the largest detection.
            let previous = prior.box
            var best = Double.infinity
            var runnerUp = Double.infinity
            var selected: Int?
            for i in eligible {
                let b = boxes[i]
                let ratio = b.width / previous.width
                let distance = hypot((b.midX - previous.midX) / previous.width,
                                     (b.midY - previous.midY) / previous.height)
                guard (0.65...1.55).contains(ratio), distance <= 0.6 else { continue }
                let score = distance + 0.65 * abs(log(ratio))
                if score < best {
                    runnerUp = best
                    best = score
                    selected = i
                } else { runnerUp = min(runnerUp, score) }
            }
            guard let selected, runnerUp - best > 0.06 else { return nil }
            index = selected
        } else {
            // Never replace an expired viewer by ranking a crowd.
            if last != nil && eligible.count > 1 { return nil }
            eyes = nil
            func score(_ box: CGRect) -> Double {
                box.width / (1 + 2 * hypot(box.midX - 0.5, box.midY - 0.5))
            }
            guard let selected = eligible.max(by: { score(boxes[$0]) < score(boxes[$1]) }) else { return nil }
            index = selected
        }
        last = (boxes[index], time)
        return index
    }

    // Only extrapolate while Vision still reports the selected face. Always
    // transform the last *measured* eyes, never integrate synthetic drift.
    mutating func resolve(_ sample: Sample?, box: CGRect, at time: Double) -> Sample? {
        if let sample, (0.025...0.6).contains(sample.span),
           (0.16...0.85).contains(sample.span / box.width), abs(sample.yaw) <= 0.85 {
            eyes = (sample, box, time)
            return sample
        }
        guard let e = eyes, time - e.time <= 0.55 else { return nil }
        let scale = box.width / e.box.width
        guard (0.75...1.33).contains(scale) else { return nil }
        // Favor translation over noisy box-scale estimates during partial occlusion.
        let gain = 1 + 0.35 * (scale - 1)
        return Sample(x: box.midX + (e.sample.x - e.box.midX) * gain,
                      y: 1 - box.midY + (e.sample.y - (1 - e.box.midY)) * gain,
                      span: e.sample.span * gain, yaw: e.sample.yaw)
    }
}

private final class Tracker: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "3d-anything.capture", qos: .userInitiated)
    private let detector = VNDetectFaceRectanglesRequest()
    private let request = VNDetectFaceLandmarksRequest()
    private var viewer = Viewer()
    private let encoder = JSONEncoder()

    func start() {
        queue.async { self.configure() }
    }

    private func configure() {
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input) else { fail("Camera unavailable") }
        session.addInput(input)
        if session.canSetSessionPreset(.vga640x480) { session.sessionPreset = .vga640x480 }
        let output = AVCaptureVideoDataOutput()
        output.alwaysDiscardsLateVideoFrames = true
        output.setSampleBufferDelegate(self, queue: queue)
        guard session.canAddOutput(output) else { fail("Cannot configure camera output") }
        session.addOutput(output)
        if let connection = output.connection(with: .video), connection.isVideoMirroringSupported {
            connection.automaticallyAdjustsVideoMirroring = false
            connection.isVideoMirrored = false
        }
        NotificationCenter.default.addObserver(forName: AVCaptureSession.runtimeErrorNotification,
                                                object: session, queue: nil) { _ in
            fail("Camera session interrupted by a runtime error")
        }
        session.startRunning()
        if !session.isRunning { fail("Camera could not start") }
    }

    private func measure(_ buffer: CMSampleBuffer) -> Sample? {
        guard let pixels = CMSampleBufferGetImageBuffer(buffer) else { return nil }
        let handler = VNImageRequestHandler(cvPixelBuffer: pixels, orientation: .up)
        let time = ProcessInfo.processInfo.systemUptime
        do { try handler.perform([detector]) } catch { return nil }
        guard let faces = detector.results,
              let index = viewer.select(faces.map { $0.boundingBox }, at: time) else { return nil }
        let face = faces[index]
        // Supplying the selected face suppresses Vision's internal detection
        // pass and bounds landmark work to one face, even in a crowded frame.
        request.inputFaceObservations = [face]
        var sample: Sample?
        if (try? handler.perform([request])) != nil,
           let result = request.results?.first,
           let a = center(result.landmarks?.leftEye),
           let b = center(result.landmarks?.rightEye) {
            let ratio = Double(CVPixelBufferGetHeight(pixels)) / Double(CVPixelBufferGetWidth(pixels))
            sample = Sample(a, b, box: result.boundingBox, ratio: ratio,
                            yaw: result.yaw?.doubleValue ?? face.yaw?.doubleValue ?? 0)
        }
        return viewer.resolve(sample, box: face.boundingBox, at: time)
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer,
                       from connection: AVCaptureConnection) {
        autoreleasepool {
            var line = (try? encoder.encode(measure(sampleBuffer))) ?? Data("null".utf8)
            line.append(10)
            FileHandle.standardOutput.write(line)
        }
    }
}

if CommandLine.arguments.dropFirst().first == "--self-test" {
    let sample = Sample(CGPoint(x: 0.3, y: 0.6), CGPoint(x: 0.7, y: 0.8),
                        box: CGRect(x: 0.1, y: 0.2, width: 0.5, height: 0.6), ratio: 0.75, yaw: 0.2)
    guard let s = sample, abs(s.x - 0.35) < 1e-8, abs(s.y - 0.38) < 1e-8,
          abs(s.span - hypot(0.2, 0.09)) < 1e-8, s.yaw == 0.2,
          Sample(.zero, .zero, box: .zero, ratio: 1, yaw: 0) == nil else {
        fail("Eye geometry test failed")
    }
    var viewer = Viewer()
    let main = CGRect(x: 0.38, y: 0.30, width: 0.24, height: 0.36)
    let other = CGRect(x: 0, y: 0.3, width: 0.30, height: 0.40)
    let drift = main.offsetBy(dx: 0.03, dy: 0.01)
    let eyes = Sample(x: 0.5, y: 0.46, span: 0.11, yaw: 0.01)!
    precondition(viewer.select([.zero, other, main], at: 0) == 2)
    precondition(viewer.resolve(nil, box: main, at: 0) == nil)
    precondition(viewer.resolve(eyes, box: main, at: 0) != nil)
    precondition(viewer.select([other, drift], at: 0.04) == 1)
    let fallback = viewer.resolve(nil, box: drift, at: 0.04)!
    precondition(abs(fallback.x - 0.53) < 1e-8 && abs(fallback.y - 0.45) < 1e-8)
    precondition(viewer.select([drift, other], at: 0.08) == 0)
    precondition(viewer.select([other], at: 0.12) == nil)
    precondition(viewer.select([], at: 0.16) == nil)
    precondition(viewer.select([main, main.offsetBy(dx: 0.06, dy: 0)], at: 0.20) == nil)
    precondition(viewer.select([drift], at: 0.24) == 0)
    precondition(viewer.resolve(nil, box: drift, at: 0.24)?.x == fallback.x)
    precondition(viewer.resolve(nil, box: drift, at: 0.57) == nil)
    precondition(viewer.select([other, main], at: 1.46) == nil)
    precondition(viewer.select([main, other], at: 1.48) == nil)
    precondition(viewer.select([other], at: 1.50) == 0)
    precondition(viewer.resolve(nil, box: other, at: 1.50) == nil)
    print("Eye geometry, multi-face continuity, partial visibility, expiry and reacquisition OK")
    exit(0)
}

private let tracker = Tracker()
AVCaptureDevice.requestAccess(for: .video) { granted in
    guard granted else { fail("Camera permission denied. Check System Settings > Privacy & Security > Camera.") }
    tracker.start()
}
dispatchMain()
