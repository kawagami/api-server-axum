// 深淺色：手動選擇存 cookie（切換鈕在 React），沒選就照網站預設（可能是跟隨系統）。
// 放在 <head> 同步載入，畫面不會先閃一下錯的顏色
(function () {
    var root = document.documentElement;
    var system = window.matchMedia("(prefers-color-scheme: dark)");
    function apply() {
        var m = /(?:^|;\s*)theme=(dark|light)(?:;|$)/.exec(document.cookie);
        var mode = m ? m[1] : root.dataset.defaultMode;
        root.classList.toggle("dark", mode === "dark" || (mode === "system" && system.matches));
    }
    apply();
    system.addEventListener("change", apply);
    // 別的分頁改了：切回來時跟上
    document.addEventListener("visibilitychange", function () { if (!document.hidden) apply(); });
    // React 接手前訪客就打了字的欄位，接手後還給他（web/early-input.ts）
    var typed = window.earlyInput = new Set();
    document.addEventListener("input", function (e) { if (e.isTrusted) typed.add(e.target); }, true);
})();
