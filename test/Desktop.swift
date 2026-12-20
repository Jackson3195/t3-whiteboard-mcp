import AppKit

// A disposable app that exercises real workspace events without quitting T3.
final class Delegate: NSObject, NSApplicationDelegate {
    var cancel = false

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        cancel ? .terminateCancel : .terminateNow
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        FileHandle.standardInput.readabilityHandler = { input in
            let command = input.availableData.first
            DispatchQueue.main.async {
                if command == 1 {
                    let window = NSWindow(
                        contentRect: NSRect(x: -100, y: -100, width: 5, height: 5),
                        styleMask: .borderless, backing: .buffered, defer: false)
                    window.isReleasedWhenClosed = false
                    window.orderBack(nil)
                    window.close()
                    self.cancel = true
                    NSApp.terminate(nil)
                    self.cancel = false
                    FileHandle.standardOutput.write(Data([1]))
                } else {
                    NSApp.terminate(nil)
                }
            }
        }
        FileHandle.standardOutput.write(Data([0]))
    }
}

let app = NSApplication.shared
let delegate = Delegate()
app.delegate = delegate
app.run()
