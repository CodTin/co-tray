import AppKit

if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--icon" {
    let symbol = NSImage(systemSymbolName: "cpu", accessibilityDescription: "Co-Tray")!
    let image = symbol.withSymbolConfiguration(.init(pointSize: 32, weight: .medium))!
    let bitmap = NSBitmapImageRep(data: image.tiffRepresentation!)!
    try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
    exit(0)
}

// Only print the prototype panel geometry. No screen pixels or window titles.
if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--position",
   let pid = Int(CommandLine.arguments[2]) {
    let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
    for window in windows where window[kCGWindowOwnerPID as String] as? Int == pid {
        if let frame = window[kCGWindowBounds as String] { print("panel", frame) }
    }
    exit(0)
}

// Exercise the same callbacks without putting the Mac to sleep.
let simulate = CommandLine.arguments.contains("--simulate")
let center = simulate ? NotificationCenter() : NSWorkspace.shared.notificationCenter
for (name, event) in [(NSWorkspace.willSleepNotification, "sleep"),
                      (NSWorkspace.didWakeNotification, "wake")] {
    _ = center.addObserver(forName: name, object: nil, queue: .main) { _ in
        FileHandle.standardOutput.write(Data("\(event)\n".utf8))
    }
    if simulate { center.post(name: name, object: nil) }
}
if !simulate {
    FileHandle.standardInput.readabilityHandler = { handle in
        if handle.availableData.isEmpty { exit(0) }
    }
    RunLoop.main.run()
}
