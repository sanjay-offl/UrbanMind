export interface ToolCall {
  name: string;
  input: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: ToolCall[];
  provider?: 'google' | 'rules-based';
  model?: string;
  scope?: string;
  note?: string | null;
}
