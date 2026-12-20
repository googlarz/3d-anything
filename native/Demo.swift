import AVFoundation
import Cocoa
import SceneKit
import QuartzCore

private let scenes = ["Portal", "Afterglow", "Facet", "Moonrise", "Orbit"]
private typealias Pose = SIMD3<Double>
private let center = Pose(0, 0, 0.60)
private func clamp(_ n: Double, _ lo: Double, _ hi: Double) -> Double { min(hi, max(lo, n)) }

private struct Reading: Decodable {
    let x, y, span, yaw: Double

    // Vision delivers unmirrored points and span / frame width. The helper
    // requests VGA. Distances assume a 63 mm eye span and a 60 cm neutral pose.
    var corrected: Pose? {
        guard (0...1).contains(x), (0...1).contains(y), (0.025...0.6).contains(span),
              abs(yaw) <= 0.85 else { return nil }
        let width = span / cos(yaw)
        let scale = 0.063 / width
        return Pose((0.5 - x) * scale, (0.5 - y) * scale * 0.75, width)
    }
}

private struct HeadMotion {
    private var reference: Pose?
    private var candidates = [Pose]()
    private var started = 0.0
    private var current = center
    private var pending: Pose?
    private(set) var seen = -Double.infinity
    var ready: Bool { reference != nil }

    mutating func receive(_ input: Reading?, at time: Double) {
        guard time > seen else { return }
        guard let input, let p = input.corrected, ready || abs(input.yaw) < 0.25 else {
            candidates.removeAll()
            pending = nil
            return
        }
        guard let reference else {
            let first = candidates.first ?? p
            if candidates.isEmpty || time - seen > 0.25 ||
               hypot(p.x - first.x, p.y - first.y) > 0.025 || abs(p.z / first.z - 1) > 0.10 {
                candidates.removeAll()
                started = time
            }
            candidates.append(p)
            seen = time
            if time - started >= 0.45 && candidates.count >= 6 {
                func median(_ i: Int) -> Double {
                    candidates.map { $0[i] }.sorted()[candidates.count / 2]
                }
                self.reference = Pose(median(0), median(1), median(2))
                candidates.removeAll()
            }
            return
        }

        let goal = Pose(clamp(p.x - reference.x, -0.2, 0.2),
                        clamp(p.y - reference.y, -0.14, 0.14),
                        clamp(center.z * reference.z / p.z, 0.34, 0.90))
        let previous = target(at: time)
        // Require a second consistent sample before accepting a large discontinuity.
        if simd_distance(previous, goal) > 0.085 && simd_distance(pending ?? previous, goal) > 0.055 {
            pending = goal
            return
        }
        pending = nil
        let dt = min(time - seen, 0.060)
        for i in 0..<3 {
            let delta = goal[i] - previous[i]
            let tau = 0.085 - 0.065 * min(1, abs(delta) / 0.035)
            let limit = dt * (time - seen > 0.16 ? 0.42 : (i == 2 ? 0.90 : 1.20))
            current[i] = previous[i] + clamp(delta * -expm1(-dt / tau), -limit, limit)
        }
        seen = time
    }

    func target(at time: Double) -> Pose {
        // Stay still across a brief dropout, then ease back even if the helper stalls.
        let t = clamp((time - seen - 0.70) / 1.05, 0, 1)
        return current + (center - current) * (t * t * (3 - 2 * t))
    }
}

private struct DisplayMotion {
    private(set) var pose = center
    private var velocity = Pose.zero
    private var previousTime = -Double.infinity

    mutating func step(_ goal: Pose, at time: Double, smoothing: Double = 1) {
        let dt = clamp(time - previousTime, 0, 0.04)
        previousTime = time
        // Exact solution of a critically damped spring for a held input.
        for i in 0..<3 {
            let rate = (i == 2 ? 32.0 : 48.0) / smoothing
            let offset = pose[i] - goal[i]
            let c = velocity[i] + rate * offset
            let decay = exp(-rate * dt)
            pose[i] = goal[i] + (offset + c * dt) * decay
            velocity[i] = (velocity[i] - rate * c * dt) * decay
        }
    }
}

private final class Stage: SCNView {
    var moved: ((NSPoint) -> Void)?
    var zoomed: ((CGFloat) -> Void)?
    override func mouseDragged(with event: NSEvent) { moved?(convert(event.locationInWindow, from: nil)) }
    override func mouseDown(with event: NSEvent) { mouseDragged(with: event) }
    override func scrollWheel(with event: NSEvent) {
        zoomed?(event.scrollingDeltaY * (event.hasPreciseScrollingDeltas ? 1 : 12))
    }
}

private final class App: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private enum Mode { case auto, drag, camera }
    private var window: NSWindow!
    private let view = Stage(frame: .zero)
    private let eye = SCNNode()
    private var timer: Timer?
    private var keys: Any?
    private var tracker: Process?
    private var mode: Mode = .auto
    private var head = HeadMotion()
    private var display = DisplayMotion()
    private var pointer = center
    private var start = CACurrentMediaTime()
    private var lastLabel = 0.0
    private var message = ""
    private var requestID = 0
    private var smoothing = 1.0
    private let scenePicker = NSSegmentedControl(labels: scenes, trackingMode: .selectOne, target: nil, action: nil)
    private let motionPicker = NSSegmentedControl(labels: ["Auto", "Drag"], trackingMode: .selectOne, target: nil, action: nil)
    private let camera = NSButton(title: "Start camera", target: nil, action: nil)
    private let slider = NSSlider(value: 1, minValue: 0, maxValue: 1.5, target: nil, action: nil)
    private let percentage = NSTextField(labelWithString: "100%")
    private let status = NSTextField(labelWithString: "")
    private let position = NSTextField(labelWithString: "")

    func applicationDidFinishLaunching(_ note: Notification) {
        window = NSWindow(contentRect: NSMakeRect(0, 0, 1100, 748),
                          styleMask: [.titled, .closable, .resizable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.title = "3D Anything"
        window.minSize = NSMakeSize(890, 530)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(calibratedRed: 0.037, green: 0.059, blue: 0.091, alpha: 1)
        let root = window.contentView!
        view.backgroundColor = window.backgroundColor!
        view.antialiasingMode = .multisampling4X
        view.scene = SCNScene()
        eye.camera = SCNCamera()
        eye.camera!.zNear = 0.01
        eye.camera!.zFar = 20
        view.scene!.rootNode.addChildNode(eye)
        view.pointOfView = eye
        root.addSubview(view)
        view.moved = { [weak self] point in
            guard let self, self.mode != .camera else { return }
            if self.mode == .auto { self.choose(.drag) }
            self.pointer.x = clamp(point.x / self.view.bounds.width - 0.5, -0.5, 0.5) * 0.34
            self.pointer.y = clamp(point.y / self.view.bounds.height - 0.5, -0.5, 0.5) * 0.22
        }
        view.zoomed = { [weak self] delta in
            guard let self, self.mode != .camera else { return }
            if self.mode == .auto { self.choose(.drag) }
            self.pointer.z = clamp(self.pointer.z - delta * 0.0007, 0.34, 0.9)
        }
        configureMenu()
        controls(in: root)
        load(0)
        choose(.auto)
        tick()
        let refresh = Timer(timeInterval: 1 / 60, repeats: true) { [weak self] _ in self?.tick() }
        RunLoop.main.add(refresh, forMode: .common)
        timer = refresh
        keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, event.window === self.window,
                  event.modifierFlags.intersection([.command, .control, .option]).isEmpty else { return event }
            let key = event.charactersIgnoringModifiers?.lowercased() ?? ""
            let index = self.scenePicker.selectedSegment
            if let number = Int(key), (1...scenes.count).contains(number) { self.load(number - 1) }
            else if event.keyCode == 123 { self.load((index + scenes.count - 1) % scenes.count) }
            else if event.keyCode == 124 { self.load((index + 1) % scenes.count) }
            else if key == " " { if !event.isARepeat { self.choose(self.mode == .auto ? .drag : .auto) } }
            else if key == "r" { self.recenter() }
            else { return event }
            return nil
        }
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func configureMenu() {
        let bar = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let item = bar.addItem(withTitle: title, action: nil, keyEquivalent: "")
            let child = NSMenu(title: title)
            item.submenu = child
            return child
        }
        let app = menu("3D Anything")
        app.addItem(withTitle: "Hide 3D Anything", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Quit 3D Anything", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let motion = menu("Motion")
        for (index, label) in ["Responsive", "Balanced", "Smooth"].enumerated() {
            let item = motion.addItem(withTitle: label, action: #selector(response(_:)), keyEquivalent: "")
            item.tag = index
            item.target = self
            item.state = index == 1 ? .on : .off
        }
        let windows = menu("Window")
        windows.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windows.addItem(withTitle: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)),
                        keyEquivalent: "f").keyEquivalentModifierMask = [.control, .command]
        NSApp.mainMenu = bar
    }

    @objc private func response(_ sender: NSMenuItem) {
        smoothing = [0.65, 1, 1.6][sender.tag]
        sender.menu?.items.forEach { $0.state = $0 === sender ? .on : .off }
    }

    private func controls(in root: NSView) {
        scenePicker.target = self
        scenePicker.action = #selector(selectScene)
        scenePicker.toolTip = "Select a scene with 1–5 or the arrow keys"
        scenePicker.setAccessibilityLabel("Scene")
        motionPicker.target = self
        motionPicker.action = #selector(selectMotion)
        motionPicker.toolTip = "Space switches between automatic motion and manual control"
        motionPicker.setAccessibilityLabel("Motion source")
        camera.target = self
        camera.action = #selector(toggleCamera)
        camera.imagePosition = .imageLeading
        camera.image = NSImage(systemSymbolName: "video", accessibilityDescription: nil)
        camera.toolTip = "Apple Vision processes camera frames locally. No recording or microphone."
        let recenter = NSButton(title: "Recenter", target: self, action: #selector(self.recenter))
        recenter.toolTip = "Return to center or recalibrate camera tracking (R)"
        let parallax = NSTextField(labelWithString: "Parallax")
        slider.setAccessibilityLabel("Parallax intensity")
        slider.target = self
        slider.action = #selector(changeIntensity)
        slider.isContinuous = true
        slider.toolTip = "Set to 0% to see a fixed perspective"
        status.font = .systemFont(ofSize: 12, weight: .medium)
        status.lineBreakMode = .byTruncatingTail
        status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        for label in [position, percentage] {
            label.font = .monospacedSystemFont(ofSize: 11, weight: .medium)
            label.textColor = .secondaryLabelColor
        }
        let left = NSStackView(views: [scenePicker, recenter])
        let right = NSStackView(views: [motionPicker, camera])
        let gain = NSStackView(views: [parallax, slider, percentage])
        for row in [left, right, gain] { row.spacing = 10 }
        for item in [view, left, right, status, position, gain] {
            if item !== view { root.addSubview(item) }
            item.translatesAutoresizingMaskIntoConstraints = false
        }
        NSLayoutConstraint.activate([
            view.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            view.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            view.topAnchor.constraint(equalTo: root.topAnchor),
            view.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -91),
            left.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 20),
            left.topAnchor.constraint(equalTo: view.bottomAnchor, constant: 14),
            right.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -20),
            right.centerYAnchor.constraint(equalTo: left.centerYAnchor),
            left.trailingAnchor.constraint(lessThanOrEqualTo: right.leadingAnchor, constant: -10),
            gain.trailingAnchor.constraint(equalTo: right.trailingAnchor),
            gain.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -12),
            slider.widthAnchor.constraint(equalToConstant: 110),
            percentage.widthAnchor.constraint(equalToConstant: 34),
            position.trailingAnchor.constraint(equalTo: gain.leadingAnchor, constant: -24),
            position.centerYAnchor.constraint(equalTo: gain.centerYAnchor),
            status.leadingAnchor.constraint(equalTo: left.leadingAnchor),
            status.trailingAnchor.constraint(lessThanOrEqualTo: position.leadingAnchor, constant: -15),
            status.centerYAnchor.constraint(equalTo: gain.centerYAnchor)
        ])
    }

    @objc private func changeIntensity() { percentage.stringValue = "\(Int(round(slider.doubleValue * 100)))%" }
    @objc private func selectScene() { load(scenePicker.selectedSegment) }
    @objc private func selectMotion() { choose(motionPicker.selectedSegment == 0 ? .auto : .drag) }
    @objc private func recenter() {
        if mode == .camera { head = HeadMotion() } else { choose(.drag) }
    }

    private func load(_ index: Int) {
        guard scenes.indices.contains(index),
              let url = Bundle.main.url(forResource: "mesh\(index)", withExtension: "bin"),
              let data = try? Data(contentsOf: url), !data.isEmpty, data.count % 72 == 0 else {
            message = "Scene unavailable. Rebuild the app."
            return
        }
        let count = data.count / 24
        func source(_ semantic: SCNGeometrySource.Semantic, _ offset: Int) -> SCNGeometrySource {
            SCNGeometrySource(data: data, semantic: semantic, vectorCount: count, usesFloatComponents: true,
                              componentsPerVector: 3, bytesPerComponent: 4, dataOffset: offset, dataStride: 24)
        }
        let triangles = SCNGeometryElement(indices: Array(UInt32(0)..<UInt32(count)), primitiveType: .triangles)
        let geo = SCNGeometry(sources: [source(.vertex, 0), source(.color, 12)], elements: [triangles])
        let mat = SCNMaterial()
        mat.isDoubleSided = true
        mat.lightingModel = .constant
        geo.materials = [mat]
        let root = view.scene!.rootNode
        root.childNode(withName: "mesh", recursively: false)?.removeFromParentNode()
        let node = SCNNode(geometry: geo)
        node.name = "mesh"
        root.addChildNode(node)
        scenePicker.selectedSegment = index
        window.subtitle = scenes[index]
    }

    private func tick() {
        let now = CACurrentMediaTime()
        let target: Pose
        switch mode {
        case .auto:
            let t = now - start
            target = Pose(0.116 * sin(t * 0.88), 0.046 * sin(t * 1.76), 0.60 + 0.07 * sin(t * 0.44))
        case .camera:
            target = head.target(at: now)
        case .drag:
            target = pointer
        }
        var goal = center + (target - center) * slider.doubleValue
        goal.z = clamp(goal.z, 0.30, 0.98)
        display.step(goal, at: now, smoothing: smoothing)
        let p = display.pose
        let aspect = max(1, view.bounds.width) / max(1, view.bounds.height)
        let w = min(0.52, 0.32 * aspect), h = w / aspect
        var m = SCNMatrix4Identity
        m.m11 = 2 * p.z / w
        m.m22 = 2 * p.z / h
        m.m31 = -2 * p.x / w
        m.m32 = -2 * p.y / h
        m.m33 = -20.01 / 19.99
        m.m34 = -1
        m.m43 = -0.4 / 19.99
        m.m44 = 0
        SCNTransaction.begin()
        SCNTransaction.animationDuration = 0
        eye.position = SCNVector3(p.x, p.y, p.z)
        eye.camera!.projectionTransform = m
        SCNTransaction.commit()
        guard now - lastLabel > 0.1 else { return }
        lastLabel = now
        position.stringValue = String(format: "X %+.1f   Y %+.1f   Z %.1f cm", p.x * 100, p.y * 100, p.z * 100)
        status.textColor = .systemTeal
        if !message.isEmpty {
            status.stringValue = message
            status.textColor = .systemOrange
        } else if mode == .auto {
            status.stringValue = "Auto  ·  Drag to explore, scroll for depth. Camera off."
        } else if mode == .drag {
            status.stringValue = "Drag  ·  Scroll for depth. Press R to center. Camera off."
        } else if tracker == nil {
            status.stringValue = "Allow camera access to track locally on this Mac."
        } else if !head.ready {
            status.stringValue = "Calibrating  ·  Face the camera and hold still for a moment."
        } else if now - head.seen > 0.3 {
            status.stringValue = "Tracking paused  ·  Keep one face in view to resume."
            status.textColor = .systemOrange
        } else {
            status.stringValue = "Camera on  ·  Tracking locally. Press R to recalibrate."
        }
        status.toolTip = status.stringValue
    }

    private func choose(_ next: Mode, feedback: String = "") {
        requestID += 1
        if let tracker, tracker.isRunning { tracker.terminate() }
        tracker = nil
        mode = next
        head = HeadMotion()
        pointer = center
        start = CACurrentMediaTime()
        message = feedback
        motionPicker.selectedSegment = next == .camera ? -1 : (next == .auto ? 0 : 1)
        camera.title = next == .camera ? "Stop camera" : "Start camera"
        camera.image = NSImage(systemSymbolName: next == .camera ? "stop.fill" : "video", accessibilityDescription: nil)
        camera.bezelColor = next == .camera ? .systemRed : .systemTeal
    }

    @objc private func toggleCamera() {
        if mode == .camera { choose(.drag); return }
        choose(.camera)
        let token = requestID
        AVCaptureDevice.requestAccess(for: .video) { granted in
            DispatchQueue.main.async {
                guard self.requestID == token else { return }
                if granted { self.launchTracker() }
                else { self.choose(.drag, feedback: "Enable access in System Settings → Privacy & Security → Camera.") }
            }
        }
    }

    private func launchTracker() {
        let process = Process(), pipe = Pipe()
        process.executableURL = Bundle.main.executableURL!.deletingLastPathComponent().appendingPathComponent("tracker")
        process.standardOutput = pipe
        process.standardInput = FileHandle.nullDevice
        do { try process.run() } catch {
            choose(.drag, feedback: "Camera helper unavailable. Drag to explore.")
            return
        }
        tracker = process
        let input = pipe.fileHandleForReading
        DispatchQueue.global(qos: .userInitiated).async {
            var bytes = Data()
            while true {
                let chunk = input.availableData
                if chunk.isEmpty { break }
                bytes.append(chunk)
                guard let last = bytes.lastIndex(of: 10) else { continue }
                // During redraw stalls retain only the last complete line in this chunk.
                let start = bytes[..<last].lastIndex(of: 10).map { $0 + 1 } ?? bytes.startIndex
                let sample = try? JSONDecoder().decode(Reading.self, from: bytes[start..<last])
                bytes.removeSubrange(...last)
                let time = CACurrentMediaTime()
                DispatchQueue.main.async {
                    guard self.tracker === process, CACurrentMediaTime() - time < 0.16 else { return }
                    self.head.receive(sample, at: time)
                }
            }
            DispatchQueue.main.async {
                guard self.tracker === process else { return }
                self.choose(.drag, feedback: "Camera stopped. Check camera availability and access.")
            }
        }
    }

    func windowWillMiniaturize(_ notification: Notification) {
        if mode == .camera { choose(.drag, feedback: "Camera stopped while minimized. Select Start camera to resume.") }
    }
    func applicationDidHide(_ notification: Notification) {
        if mode == .camera { choose(.drag, feedback: "Camera stopped while hidden. Select Start camera to resume.") }
    }
    func applicationWillTerminate(_ note: Notification) {
        if let keys { NSEvent.removeMonitor(keys) }
        timer?.invalidate()
        choose(.drag)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

private func testMotion() {
    var motion = HeadMotion()
    let neutral = Reading(x: 0.5, y: 0.5, span: 0.1, yaw: 0)
    for i in 0...16 { motion.receive(neutral, at: Double(i) / 30) }
    precondition(motion.ready)
    let moved = Reading(x: 0.3, y: 0.45, span: 0.12, yaw: 0)
    motion.receive(moved, at: 0.57)
    precondition(motion.target(at: 0.57) == center)
    for i in 18...38 { motion.receive(moved, at: Double(i) / 30) }
    let pose = motion.target(at: 1.27)
    precondition(pose.x > 0.1 && pose.y > 0 && pose.z < 0.51)
    motion.receive(nil, at: 1.3)
    precondition(motion.target(at: 1.93) == pose)
    precondition(motion.target(at: 2.4).x > 0 && motion.target(at: 2.4).x < pose.x)
    precondition(simd_distance(motion.target(at: 3.03), center) < 1e-8)
    motion.receive(moved, at: 3.05)
    motion.receive(moved, at: 3.09)
    precondition((0.00001...0.026).contains(motion.target(at: 3.09).x))
    var display = DisplayMotion()
    for i in 0..<60 { display.step(pose, at: Double(i) / 60) }
    precondition(simd_distance(display.pose, pose) < 1e-6)
    print("Native calibration, spike rejection, movement, dropout, recovery and display smoothing OK")
}

if CommandLine.arguments.contains("--self-test") { testMotion(); exit(0) }
private let app = NSApplication.shared
private let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
