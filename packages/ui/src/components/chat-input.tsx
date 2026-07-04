"use client";

import { SendHorizontal } from "lucide-react";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@workspace/ui/components/input-group";

export interface ChatInputProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  placeholder?: string;
  disabled?: boolean;
  sendLabel?: string;
}

function ChatInput({ value, onChange, onSend, placeholder, disabled, sendLabel }: ChatInputProps) {
  return (
    <InputGroup data-slot="chat-input">
      <InputGroupTextarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        rows={1}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            if (value.trim()) onSend();
          }
        }}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          type="button"
          disabled={disabled || !value.trim()}
          onClick={onSend}
          aria-label={sendLabel}
        >
          <SendHorizontal className="rtl:rotate-180" />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}

export { ChatInput };
