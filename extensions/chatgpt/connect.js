// Only the temporary loopback landing page runs this script. Remove the
// single-use ticket before navigating away, never pass it to ChatGPT.
const ticket = location.hash.slice(1);
if (/^[0-9a-f]{32}$/.test(ticket) && window === window.top) {
  history.replaceState(null, "", location.pathname);
  chrome.runtime.sendMessage({ ticket }).catch(() => {});
}
