// Only the current poll may publish its result. Superseded requests are ignored.
function roomSyncButton(retry) {
  const button = document.getElementById("room-sync");
  let slow;
  function show(mode, text) {
    clearTimeout(slow);
    if (!navigator.onLine) {
      mode = "error";
      text = "已离线";
    }
    button.dataset.mode = mode;
    if (button.textContent !== text) button.textContent = text;
  }
  button.onclick = retry;
  window.addEventListener("offline", () => show("error", "已离线"));
  return {
    reading(force) {
      if (force || !navigator.onLine) show("wait", "同步中…");
      clearTimeout(slow);
      slow = setTimeout(() => show("wait", "网络较慢…"), 1600);
    },
    ready() { show("ok", "已同步"); },
    failed() { show("error", "同步失败 · 重试"); },
    reset() { show("wait", "同步中…"); }
  };
}
