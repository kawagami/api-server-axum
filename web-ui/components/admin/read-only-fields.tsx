/** 只有檢視權限時：說明原因，並停用裡面全部的欄位與按鈕（不然按了才被後端擋） */
export default function ReadOnlyFields({ readOnly, children }: { readOnly: boolean; children: React.ReactNode }) {
    return (
        <>
            {readOnly && <p role="note" className="text-sm text-neutral-500 dark:text-neutral-400">你只有檢視權限，不能修改這裡的設定。</p>}
            <fieldset disabled={readOnly} className="contents">{children}</fieldset>
        </>
    );
}
