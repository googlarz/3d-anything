import AppKit
import AVFoundation
import WebKit

private struct Measurement: Codable {
    let x, y, span, yaw: Double
}

private func validSample(_ data: Data) -> String? {
    guard let value = try? JSONDecoder().decode(Measurement.self, from: data),
          let json = try? JSONEncoder().encode(value) else {
        return data == Data("null".utf8) ? "null" : nil
    }
    return String(decoding: json, as: UTF8.self)
}

// A single pending line per tracker. Keep one WebKit call in flight and
// overwrite its successor rather than queueing callbacks during a redraw stall.
private final class LatestSample: @unchecked Sendable {
    private let lock = NSLock()
    private var next: (sample: String, time: Double)?
    private var scheduled = false

    func offer(_ sample: String, at time: Double) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        next = (sample, time)
        if scheduled { return false }
        scheduled = true
        return true
    }

    func take(at time: Double) -> String? {
        lock.lock()
        defer { lock.unlock() }
        let value = next
        next = nil
        guard let value, time - value.time < 0.16 else {
            scheduled = false
            return nil
        }
        // Remain scheduled until the WebKit completion calls take() again.
        return value.sample
    }
}

private struct Lines {
    private var bytes = Data()

    mutating func latest(_ chunk: Data) -> String? {
        bytes.append(chunk)
        guard let end = bytes.lastIndex(of: 10) else { return nil }
        let start = bytes[..<end].lastIndex(of: 10).map { $0 + 1 } ?? bytes.startIndex
        defer { bytes.removeSubrange(...end) }
        return validSample(bytes[start..<end])
    }
}

@MainActor
private final class WindowController: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    private let bin = URL(fileURLWithPath: CommandLine.arguments[0]).standardizedFileURL.deletingLastPathComponent()
    private lazy var page = bin.deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("3D-Anything.html")
    private var window: NSWindow!
    private var view: WKWebView!
    private var tracker: Process?
    private var loading = true
    private var pending: UUID?

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard FileManager.default.fileExists(atPath: page.path) else {
            fputs("Missing 3D-Anything.html in project root\n", stderr)
            exit(1)
        }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "vision")
        view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1140, height: 740),
                          styleMask: [.titled, .closable, .resizable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.title = "3D Anything"
        window.isReleasedWhenClosed = false
        window.contentView = view
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        view.loadFileURL(page, allowingReadAccessTo: page)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard loading, action.targetFrame?.isMainFrame == true,
              action.request.url?.standardizedFileURL == page else {
            decisionHandler(.cancel)
            return
        }
        loading = false
        decisionHandler(.allow)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.webView === view,
              view.url?.standardizedFileURL == page else { return }
        switch message.body as? String {
        case "start":
            let id = UUID()
            pending = id
            AVCaptureDevice.requestAccess(for: .video) { granted in
                DispatchQueue.main.async {
                    guard self.pending == id else { return }
                    self.pending = nil
                    if granted { self.start() }
                    else { self.view.evaluateJavaScript("window.visionEnded?.()") }
                }
            }
        case "stop": stop()
        case "fullscreen": window.toggleFullScreen(nil)
        default: break
        }
    }

    private func start() {
        guard tracker == nil else { return }
        let process = Process()
        let pipe = Pipe()
        process.executableURL = bin.appendingPathComponent("tracker")
        process.standardOutput = pipe
        process.standardInput = FileHandle.nullDevice
        do { try process.run() } catch {
            view.evaluateJavaScript("window.visionEnded()")
            return
        }
        tracker = process
        let input = pipe.fileHandleForReading
        let mailbox = LatestSample()
        DispatchQueue.global(qos: .userInitiated).async {
            var lines = Lines()
            while true {
                let chunk = input.availableData
                if chunk.isEmpty { break }
                if let sample = lines.latest(chunk),
                   mailbox.offer(sample, at: ProcessInfo.processInfo.systemUptime) {
                    DispatchQueue.main.async { self.deliver(mailbox, from: process) }
                }
            }
            DispatchQueue.main.async {
                guard self.tracker === process else { return }
                self.stop()
                self.view.evaluateJavaScript("window.visionEnded()")
            }
        }
    }

    private func deliver(_ mailbox: LatestSample, from process: Process) {
        guard tracker === process,
              let sample = mailbox.take(at: ProcessInfo.processInfo.systemUptime) else { return }
        view.evaluateJavaScript("window.receiveVision?.(\(sample))") { [weak self] _, _ in
            self?.deliver(mailbox, from: process)
        }
    }

    private func stop() {
        pending = nil
        if let current = tracker, current.isRunning { current.terminate() }
        tracker = nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { stop() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        stop()
        view.configuration.userContentController.removeScriptMessageHandler(forName: "vision")
    }
}

if CommandLine.arguments.contains("--self-test") {
    precondition(validSample(Data("null".utf8)) == "null")
    precondition(validSample(Data("alert()".utf8)) == nil)
    precondition(validSample(Data(#"{"x":0.5,"y":0.6,"span":0.1,"yaw":0}"#.utf8)) != nil)
    var lines = Lines()
    precondition(lines.latest(Data("null\nnu".utf8)) == "null")
    precondition(lines.latest(Data("ll\n".utf8)) == "null")
    precondition(lines.latest(Data("null\nalert()\n".utf8)) == nil)
    let mailbox = LatestSample()
    precondition(mailbox.offer("first", at: 0))
    precondition(mailbox.take(at: 0.005) == "first")
    for i in 1...100 { precondition(!mailbox.offer(String(i), at: 0.01 * Double(i))) }
    precondition(mailbox.take(at: 1.01) == "100")
    precondition(mailbox.take(at: 1.02) == nil)
    precondition(mailbox.offer("stale", at: 2))
    precondition(mailbox.take(at: 2.50) == nil)
    precondition(mailbox.offer("fresh", at: 2.51))
    precondition(mailbox.take(at: 2.52) == "fresh")
    print("Bridge sample validation, fragmented lines, coalescing and expiry OK")
    exit(0)
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let controller = WindowController()
    app.delegate = controller
    app.setActivationPolicy(.regular)
    withExtendedLifetime(controller) { app.run() }
}
