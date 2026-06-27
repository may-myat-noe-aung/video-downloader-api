// utility to kill child process after timeout
function withTimeout(childProcess, timeout, onTimeout = () => {}) {
  const timer = setTimeout(() => {
    try {
      childProcess.kill('SIGKILL');
    } catch (e) {}
    onTimeout();
  }, timeout);

  const clear = () => clearTimeout(timer);
  return { clear };
}

module.exports = { withTimeout };