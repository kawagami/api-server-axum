import { getMessages } from "next-intl/server";
import { segmentMessages, type ScopedSegment } from "@/libs/i18n-scopes";
import MergeMessages from "./merge-messages";

/** 把 segment 專屬的 namespace 補進 client 端 messages（清單與理由見 `libs/i18n-scopes.ts`） */
export default async function ScopedMessages({ segment, children }: { segment: ScopedSegment; children: React.ReactNode }) {
    const messages = segmentMessages(await getMessages(), segment);
    return <MergeMessages messages={messages}>{children}</MergeMessages>;
}
