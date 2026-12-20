import AppKit

let desktopID = "com.t3tools.t3code"

func log(_ message: String) {
    FileHandle.standardError.write(Data((message + "\n").utf8))
}

func fail(_ message: String) -> Never {
    log(message)
    exit(1)
}

if CommandLine.arguments.dropFirst().first == "--verify" {
    guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: desktopID),
          Bundle(url: url)?.bundleIdentifier == desktopID else {
        fail("Install T3 Code with bundle identifier \(desktopID) before setup.")
    }
    print("Verified \(desktopID) at \(url.path)")
    exit(0)
}

let args = Array(CommandLine.arguments.dropFirst())
guard (3...4).contains(args.count) else {
    fail("Usage: whiteboard-helper <node> <server.mjs> <runtime-directory> [test-bundle-id]")
}
let bundleID = args.count == 4 ? args[3] : desktopID
let directory = URL(fileURLWithPath: args[2], isDirectory: true)
let socketPath = directory.appendingPathComponent("server.sock").path
guard socketPath.utf8.count < MemoryLayout.size(ofValue: sockaddr_un().sun_path) else {
    fail("Socket path too long: \(socketPath)")
}

umask(0o077)
do {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
} catch {
    fail("Cannot create runtime directory: \(error.localizedDescription)")
}
var info = stat()
guard lstat(directory.path, &info) == 0, info.st_uid == getuid(),
      info.st_mode & S_IFMT == S_IFDIR, info.st_mode & 0o077 == 0 else {
    fail("Expected a private directory owned by this user at \(directory.path)")
}
let lock = open(directory.appendingPathComponent("server.lock").path, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
guard lock >= 0, flock(lock, LOCK_EX | LOCK_NB) == 0 else {
    fail("Cannot acquire whiteboard lock: \(String(cString: strerror(errno)))")
}

// Only remove a leftover socket under the exclusive lock, with no live child.
func cleanSocket() {
    var file = stat()
    if lstat(socketPath, &file) == 0 {
        guard file.st_mode & S_IFMT == S_IFSOCK, unlink(socketPath) == 0 else {
            fail("Refusing to replace \(socketPath)")
        }
    }
}

final class Child {
    let pid: pid_t
    let control: Int32
    let reader: DispatchSourceRead
    let exitSource: DispatchSourceProcess
    var deadline: DispatchWorkItem?
    var readyAt: TimeInterval?
    var stopping = false

    init() throws {
        (pid, control) = try spawnServer(arguments: [args[0], args[1], socketPath], lock: lock)
        reader = DispatchSource.makeReadSource(fileDescriptor: control, queue: .main)
        exitSource = DispatchSource.makeProcessSource(identifier: pid, eventMask: .exit, queue: .main)
    }

    func watch(onExit: @escaping (Child) -> Void) {
        exitSource.setEventHandler { [self] in
            var status: Int32 = 0
            while waitpid(pid, &status, 0) == -1 && errno == EINTR {}
            exitSource.cancel()
            deadline?.cancel()
            reader.cancel()
            log("Server \(pid) exited (wait status \(status))")
            onExit(self)
        }
        exitSource.resume()

        // Cancellation closes our endpoint, asking Node to drain. Keep it
        // open after the one-byte readiness acknowledgement.
        reader.setCancelHandler { [control] in close(control) }
        reader.setEventHandler { [self] in
            var byte: UInt8 = 0
            if !stopping && read(control, &byte, 1) == 1 && byte == UInt8(ascii: "R") {
                readyAt = ProcessInfo.processInfo.systemUptime
                deadline?.cancel()
                log("Server \(pid) ready at \(socketPath)")
            } else {
                reader.cancel()
            }
        }
        reader.resume()
        setDeadline(after: 5)
    }

    func stop() {
        guard !stopping else { return }
        stopping = true
        reader.cancel()
        setDeadline(after: 5)
    }

    private func setDeadline(after seconds: Double) {
        deadline?.cancel()
        let item = DispatchWorkItem { [pid] in
            log("Server \(pid) timed out, terminating")
            kill(pid, SIGKILL)
        }
        deadline = item
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: item)
    }
}

final class Supervisor {
    var child: Child?
    var retry: DispatchWorkItem?
    var backoff = 0.25
    var exiting = false

    var desktopRunning: Bool {
        NSWorkspace.shared.runningApplications.contains {
            $0.bundleIdentifier == bundleID && !$0.isTerminated
        }
    }

    func reconcile() {
        if exiting || !desktopRunning {
            retry?.cancel()
            retry = nil
            backoff = 0.25
            child?.stop()
            if exiting && child == nil { exit(0) }
            return
        }
        guard child == nil && retry == nil else { return }
        do {
            let server = try Child()
            child = server
            server.watch { [self] server in
                child = nil
                cleanSocket()
                if let ready = server.readyAt, ProcessInfo.processInfo.systemUptime - ready >= 30 {
                    backoff = 0.25
                }
                if server.stopping || exiting || !desktopRunning {
                    reconcile()
                } else {
                    restartLater()
                }
            }
        } catch {
            log("Cannot start Node: \(error)")
            restartLater()
        }
    }

    private func restartLater() {
        log("Retrying in \(backoff)s")
        let item = DispatchWorkItem { [self] in
            retry = nil
            reconcile()
        }
        retry = item
        DispatchQueue.main.asyncAfter(deadline: .now() + backoff, execute: item)
        backoff = min(backoff * 2, 8)
    }
}

cleanSocket()
let supervisor = Supervisor()
let workspace = NSWorkspace.shared
// Observe before the initial snapshot to cover a launch during helper startup.
let applications = workspace.observe(\.runningApplications) { _, _ in
    DispatchQueue.main.async { supervisor.reconcile() }
}
let wake = workspace.notificationCenter.addObserver(
    forName: NSWorkspace.didWakeNotification, object: nil, queue: .main
) { _ in supervisor.reconcile() }
let signals = [SIGINT, SIGTERM].map { number in
    signal(number, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
    source.setEventHandler {
        supervisor.exiting = true
        supervisor.reconcile()
    }
    source.resume()
    return source
}
supervisor.reconcile()
RunLoop.main.run()
