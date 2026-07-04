import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@workspace/ui/lib/utils";
import { Avatar, AvatarFallback } from "@workspace/ui/components/avatar";

const chatMessageVariants = cva("flex max-w-[80%] flex-col gap-1", {
  variants: {
    align: {
      own: "items-end self-end",
      other: "items-start self-start",
    },
  },
  defaultVariants: { align: "other" },
});

const bubbleVariants = cva(
  "rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words",
  {
    variants: {
      align: {
        own: "bg-primary text-primary-foreground rounded-ee-sm",
        other: "bg-muted text-foreground rounded-ss-sm",
      },
    },
    defaultVariants: { align: "other" },
  },
);

export interface ChatMessageProps extends VariantProps<typeof chatMessageVariants> {
  body: string;
  timestamp?: string;
  senderLabel?: string;
  senderInitial?: string;
  className?: string;
}

function ChatMessage({
  body,
  timestamp,
  senderLabel,
  senderInitial,
  align,
  className,
}: ChatMessageProps) {
  return (
    <div
      data-slot="chat-message"
      className={cn("flex flex-row gap-2", align === "own" && "flex-row-reverse", className)}
    >
      {align === "other" && senderInitial ? (
        <Avatar className="size-7">
          <AvatarFallback>{senderInitial}</AvatarFallback>
        </Avatar>
      ) : null}
      <div className={chatMessageVariants({ align })}>
        <div className={bubbleVariants({ align })}>{body}</div>
        {senderLabel || timestamp ? (
          <span className="px-1 text-xs text-muted-foreground">
            {senderLabel}
            {senderLabel && timestamp ? " · " : ""}
            {timestamp}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export { ChatMessage, chatMessageVariants };
