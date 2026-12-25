// 網路慢時，訪客會在 React 接手前就開始打字。接手是整塊換掉（不是 hydrate），不處理的話打的字會消失。
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const { earlyInput } = window as unknown as { earlyInput: Set<EventTarget> }; // src/theme.js 記的

const fieldsOf = (root: ParentNode) => [...root.querySelectorAll<Field>("input, textarea, select")];
const kindOf = (f: Field) => `${f.type}|${f.getAttribute("placeholder")}`;

/** 走原生 setter 再發事件，React 才知道值變了 */
function setValue(field: Field, old: Field) {
    if (old instanceof HTMLInputElement && (old.type === "checkbox" || old.type === "radio")) {
        if ((field as HTMLInputElement).checked !== old.checked) field.click();
        return;
    }
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, old.value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

/** 接手前呼叫。回傳的函式在新畫面放上去時呼叫，把打過的字、游標位置還給同一個欄位 */
export function keepEarlyInput(root: HTMLElement): () => void {
    const before = fieldsOf(root);
    let focused = document.activeElement;
    const onFocus = () => { focused = document.activeElement; };
    root.addEventListener("focusin", onFocus);
    return () => {
        root.removeEventListener("focusin", onFocus);
        // 部落格的互動塊在這一輪結束前才補上，排到它後面
        queueMicrotask(() => {
            const after = fieldsOf(root);
            for (const old of before) {
                if (!earlyInput.has(old) && old !== focused) continue;
                const same = (list: Field[]) => list.filter((f) => kindOf(f) === kindOf(old));
                const field = same(after)[same(before).indexOf(old)];
                if (!field) continue;
                if (earlyInput.has(old)) setValue(field, old);
                if (old !== focused) continue;
                field.focus({ preventScroll: true });
                // 有些類型（數字、信箱）沒有游標位置
                if (!(old instanceof HTMLSelectElement) && old.selectionStart !== null) {
                    (field as HTMLInputElement).setSelectionRange(old.selectionStart, old.selectionEnd);
                }
            }
            earlyInput.clear();
        });
    };
}
