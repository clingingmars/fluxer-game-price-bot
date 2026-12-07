/** Refuse to start as root. The container uses the unprivileged node user. */

export function assertNotRoot(uid = currentUid()) {
  if (uid === 0) {
    const error = new Error('Refusing to run as root. Start the bot as an unprivileged user.');
    error.code = 'EPERM';
    throw error;
  }
}

function currentUid() {
  return typeof process.getuid === 'function' ? process.getuid() : null;
}
