"use client";

import * as React from "react";

import { cn } from "@workspace/ui/lib/utils";
import { ScrollArea } from "@workspace/ui/components/scroll-area";

function ChatMessageList({ className, children, ...props }: React.ComponentProps<"div">) {
  const bottomRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [children]);

  return (
    <ScrollArea className={cn(className)} data-slot="chat-message-list">
      <div className="flex flex-col gap-3 p-3" {...props}>
        {children}
        <div ref={bottomRef} />
      </div>
    </ScrollArea>
  );
}

export { ChatMessageList };
