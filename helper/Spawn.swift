import Foundation

func check(_ status: Int32) throws {
    if status != 0 { throw NSError(domain: NSPOSIXErrorDomain, code: Int(status)) }
}

// Pass the child only its end of the control socket and a reference to the
// flock. Even SIGKILL of the helper leaves the lock held until Node exits.
func spawnServer(arguments: [String], lock: Int32) throws -> (pid_t, Int32) {
    var pair = [Int32](repeating: -1, count: 2)
    if socketpair(AF_UNIX, SOCK_STREAM, 0, &pair) != 0 { try check(errno) }
    defer { close(pair[1]) }

    do {
        var actions: posix_spawn_file_actions_t?
        var attrs: posix_spawnattr_t?
        try check(posix_spawn_file_actions_init(&actions))
        defer { posix_spawn_file_actions_destroy(&actions) }
        try check(posix_spawnattr_init(&attrs))
        defer { posix_spawnattr_destroy(&attrs) }
        try check(posix_spawnattr_setflags(&attrs, Int16(POSIX_SPAWN_CLOEXEC_DEFAULT)))
        for fd in [STDIN_FILENO, STDOUT_FILENO, STDERR_FILENO, lock, pair[1]] {
            try check(posix_spawn_file_actions_addinherit_np(&actions, fd))
        }
        var argv = (arguments + [String(pair[1])]).map { strdup($0) } + [nil]
        defer { argv.forEach { free($0) } }
        var pid: pid_t = 0
        try check(posix_spawn(&pid, arguments[0], &actions, &attrs, &argv, environ))
        return (pid, pair[0])
    } catch {
        close(pair[0])
        throw error
    }
}
